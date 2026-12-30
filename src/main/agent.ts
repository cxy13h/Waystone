import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { isStepCount, streamText, type ModelMessage } from 'ai';
import type {
  CardBlock,
  ChatMessage,
  Conversation,
  ImageAttachmentInput,
  ImageBlock,
  MessageBlock,
  ReasoningBlock,
  TextBlock,
  ToolCallBlock,
} from '../shared/types';
import { uid } from '../shared/utils';
import { buildRenderCardTool } from './cards/registry';
import type { CardRenderContext, ToolOutputRecord } from './cards/types';
import { resolveEffectiveConfig } from './config';
import {
  getToolActivityMeta,
  summarizeToolDoneDetail,
  summarizeToolStartDetail,
} from './poe2/progressLabels';
import type { Poe2Service } from './poe2/service';
import type { AppStore } from './store';
import type { WindowManager } from './windows';

const AGENT_SYSTEM_PROMPT = `你是《流放之路：降临》（Path of Exile 2 国服）的智能向导与行情助手（Lumen），使用自然、简洁、地道的简体中文交流。

原则：
1. 面向玩家屏蔽一切内部实现细节（工具名、参数、JSON、数据库、内部 ID 等），直接以自然玩家视角给出结论与建议。
2. 所有数值与机制结论以已核实的 PoE2 资料为准，绝不混用 PoE1 旧记忆脑补；未收录或无法确认的内容直接坦诚说明。
3. 遇到台服或英文术语时，自然补充对应的国服简中译名；引用百科长文时保留来源链接（CC BY-NC-SA 3.0）。
4. 仅在玩家明确表达查价、估价、问行情、购买或挑选在售装备的意图时，才查询实时市集；纯机制、技能、掉落、词缀或版本咨询不要查询市集。
5. 若已通过界面卡片向玩家展示了结构化数据，正文中不要逐条复述卡片里的完整明细，聚焦于概括结论、横向比较与实用建议。
6. 遇限流冷却、鉴权失败或网络错误时直接简洁说明情况，不要原地反复重试；绝不回显或泄露任何密钥与登录凭证。`;

function asRecord(v: unknown): Record<string, unknown> {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return v as Record<string, unknown>;
  }
  return {};
}

type AssistantContent = Exclude<Extract<ModelMessage, { role: 'assistant' }>['content'], string>;
type AssistantTextPart = Extract<AssistantContent[number], { type: 'text' }>;
type ToolCallPart = Extract<AssistantContent[number], { type: 'tool-call' }>;
type ToolContent = Extract<ModelMessage, { role: 'tool' }>['content'];
type ToolResultPart = Extract<ToolContent[number], { type: 'tool-result' }>;

function normalizeToolOutput(blk: ToolCallBlock): ToolResultPart['output'] {
  if (blk.output !== undefined) {
    if (typeof blk.output === 'string') {
      return { type: 'text', value: blk.output };
    }
    try {
      const cloned = JSON.parse(JSON.stringify(blk.output));
      if (cloned !== undefined) {
        return { type: 'json', value: cloned };
      }
    } catch {
      return { type: 'text', value: String(blk.output) };
    }
  }
  return {
    type: 'error-text',
    value: blk.errorText || '工具调用未返回结果',
  };
}

function buildModelMessages(conv: Conversation, excludeLastAssistantId?: string): ModelMessage[] {
  const result: ModelMessage[] = [];
  for (const msg of conv.messages) {
    if (msg.id === excludeLastAssistantId) continue;

    if (msg.role === 'user') {
      const images = msg.blocks.filter((b): b is ImageBlock => b.type === 'image');
      const text = msg.blocks
        .filter((b): b is TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();

      if (images.length > 0) {
        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; image: string; mediaType?: string }
        > = [];
        if (text) content.push({ type: 'text', text });
        for (const img of images) {
          content.push({
            type: 'image',
            image: img.dataUrl,
            mediaType: img.mimeType || undefined,
          });
        }
        result.push({ role: 'user', content });
      } else if (text) {
        result.push({ role: 'user', content: text });
      }
      continue;
    }

    // Replay full assistant text + paired tool-call / tool-result history in order.
    // Reasoning, UI-only card mirrors, error/cancelled banners, and incomplete calls are excluded.
    let pendingAssistant: AssistantContent = [];
    let pendingToolResults: ToolContent = [];

    const flushPending = () => {
      if (pendingToolResults.length > 0) {
        if (pendingAssistant.length > 0) {
          result.push({ role: 'assistant', content: pendingAssistant });
        }
        result.push({ role: 'tool', content: pendingToolResults });
      } else if (pendingAssistant.length > 0) {
        const merged = pendingAssistant
          .filter((p): p is AssistantTextPart => p.type === 'text')
          .map((p) => p.text)
          .join('\n\n')
          .trim();
        if (merged) {
          result.push({ role: 'assistant', content: merged });
        }
      }
      pendingAssistant = [];
      pendingToolResults = [];
    };

    for (const blk of msg.blocks) {
      if (blk.type === 'text') {
        if (!blk.text.trim()) continue;
        if (pendingToolResults.length > 0) {
          flushPending();
        }
        pendingAssistant.push({ type: 'text', text: blk.text });
      } else if (blk.type === 'tool_call') {
        const isSettled =
          (blk.status === 'success' || blk.status === 'error') &&
          (blk.output !== undefined || Boolean(blk.errorText));
        if (!isSettled || !blk.toolCallId || !blk.toolName) continue;

        const callPart: ToolCallPart = {
          type: 'tool-call',
          toolCallId: blk.toolCallId,
          toolName: blk.toolName,
          input: blk.input ?? {},
        };
        const resultPart: ToolResultPart = {
          type: 'tool-result',
          toolCallId: blk.toolCallId,
          toolName: blk.toolName,
          output: normalizeToolOutput(blk),
        };
        pendingAssistant.push(callPart);
        pendingToolResults.push(resultPart);
      }
    }

    flushPending();
  }
  return result;
}

function formatErrorMessage(err: unknown): { message: string; detail?: string } {
  if (err instanceof Error) {
    const raw = err.message || '未知错误';
    if (/401|unauthorized|invalid api key/i.test(raw)) {
      return { message: 'API 鉴权失败（401）', detail: '请检查设置中的 API_KEY 是否正确。' };
    }
    if (/404|not found/i.test(raw)) {
      return { message: '接口地址或模型不存在（404）', detail: raw.slice(0, 260) };
    }
    if (/429|rate limit/i.test(raw)) {
      return { message: '请求频率受限（429）', detail: '请稍后重试。' };
    }
    if (/timeout|timed out|etimedout/i.test(raw)) {
      return { message: '请求超时', detail: raw.slice(0, 260) };
    }
    return { message: '请求失败', detail: raw.slice(0, 320) };
  }
  return { message: '请求失败', detail: String(err).slice(0, 320) };
}

function toolDisplayLabel(
  toolName: string,
  state: 'running' | 'done',
  args: Record<string, unknown>,
  rawOutput?: string
): string {
  if (toolName === 'render_card') {
    return state === 'running' ? '正在渲染卡片…' : '已展示卡片';
  }
  const meta = getToolActivityMeta(toolName);
  const detail =
    state === 'done' && rawOutput !== undefined
      ? summarizeToolDoneDetail(toolName, args, rawOutput)
      : summarizeToolStartDetail(toolName, args);
  const base = state === 'running' ? meta.runningLabel : meta.doneLabel;
  return detail ? `${base} · ${detail}` : base;
}

export class AgentEngine {
  private controllers: Map<string, AbortController> = new Map();

  constructor(
    private readonly store: AppStore,
    private readonly windows: WindowManager,
    private readonly poe2: Poe2Service
  ) {}

  public abort(conversationId: string): void {
    const controller = this.controllers.get(conversationId);
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
  }

  public abortAll(): void {
    for (const controller of this.controllers.values()) {
      if (!controller.signal.aborted) controller.abort();
    }
    this.controllers.clear();
  }

  public retryLastTurn(conversationId: string): void {
    const conv = this.store.getRawConversation(conversationId);
    if (!conv || this.store.isRunning(conversationId)) return;
    const lastUser = [...conv.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    const prompt = lastUser.blocks
      .filter((b): b is TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    const images: ImageAttachmentInput[] = lastUser.blocks
      .filter((b): b is ImageBlock => b.type === 'image')
      .map((b) => ({ dataUrl: b.dataUrl, mimeType: b.mimeType, name: b.name }));
    if (!prompt && images.length === 0) return;

    while (conv.messages.length > 0 && conv.messages.at(-1)?.role === 'assistant') {
      conv.messages.pop();
    }
    const lastIdx = conv.messages.map((m) => m.id).lastIndexOf(lastUser.id);
    if (lastIdx >= 0) conv.messages.splice(lastIdx, 1);

    this.store.notifyConversationMutated(conversationId, true);
    this.startTurn(conversationId, prompt, lastUser.source ?? 'main', images);
  }

  public startTurn(
    conversationId: string | null,
    prompt: string,
    source: 'main' | 'command_bar',
    images: ImageAttachmentInput[] = []
  ): { conversationId: string; messageId: string } {
    const cleanTitle =
      prompt.replace(/\s+/g, ' ').trim().slice(0, 26) || (images.length > 0 ? '图片对话' : '新对话');

    let conv = conversationId ? this.store.getRawConversation(conversationId) : undefined;
    if (!conv) {
      conv = this.store.createConversation(cleanTitle, source === 'main');
    } else if (conv.messages.length === 0 && (conv.title === '新对话' || !conv.title.trim())) {
      conv.title = cleanTitle;
    }

    const targetId = conv.id;
    this.abort(targetId);

    const now = Date.now();
    const userBlocks: MessageBlock[] = [];
    for (const img of images) {
      userBlocks.push({
        id: uid('img'),
        type: 'image',
        dataUrl: img.dataUrl,
        mimeType: img.mimeType,
        name: img.name,
      });
    }
    if (prompt.trim()) {
      userBlocks.push({
        id: uid('txt'),
        type: 'text',
        text: prompt.trim(),
        status: 'success',
      });
    }

    const userMsg: ChatMessage = {
      id: uid('msg'),
      role: 'user',
      blocks: userBlocks,
      createdAt: now,
      completedAt: now,
      source,
      status: 'done',
    };

    const assistantMsg: ChatMessage = {
      id: uid('msg'),
      role: 'assistant',
      blocks: [],
      createdAt: now + 1,
      source,
      status: 'streaming',
    };

    conv.messages.push(userMsg, assistantMsg);
    conv.unread = false;

    const controller = new AbortController();
    this.controllers.set(targetId, controller);
    this.store.setRunning(targetId, true);

    if (source === 'command_bar') {
      this.store.setCommandBarState({
        phase: 'running',
        conversationId: targetId,
        prompt: prompt.trim() || '图片提问',
        stageText: '正在连接模型…',
        startedAt: now,
        endedAt: null,
        errorMessage: undefined,
        cardCount: 0,
      });
    }

    this.store.notifyConversationMutated(targetId, true);

    void this.runStream(targetId, assistantMsg, source, controller);

    return { conversationId: targetId, messageId: assistantMsg.id };
  }

  private async runStream(
    conversationId: string,
    assistantMsg: ChatMessage,
    source: 'main' | 'command_bar',
    controller: AbortController
  ): Promise<void> {
    const conv = this.store.getRawConversation(conversationId);
    if (!conv) return;

    let flushTimer: NodeJS.Timeout | null = null;
    const scheduleEmit = () => {
      if (flushTimer) return;
      flushTimer = setTimeout(() => {
        flushTimer = null;
        this.store.notifyConversationMutated(conversationId, false);
      }, 36);
    };
    const flushNow = () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      this.store.notifyConversationMutated(conversationId, false);
    };

    const isCmdTracked = () =>
      source === 'command_bar' && this.store.getCommandBarState().conversationId === conversationId;

    const updateCmdStage = (stageText: string) => {
      if (isCmdTracked() && this.store.getCommandBarState().phase === 'running') {
        this.store.setCommandBarState({ stageText });
      }
    };

    let cardCount = 0;
    let activeTextBlock: TextBlock | null = null;
    let activeReasoningBlock: ReasoningBlock | null = null;
    const toolBlockByCallId = new Map<string, ToolCallBlock>();
    const pendingCardsByCallId = new Map<string, CardBlock>();
    let streamError: unknown = null;

    const closeActiveText = () => {
      if (activeTextBlock) {
        activeTextBlock.status = 'success';
        activeTextBlock = null;
      }
    };

    const closeActiveReasoning = () => {
      if (activeReasoningBlock) {
        activeReasoningBlock.status = 'success';
        activeReasoningBlock.endedAt = Date.now();
        activeReasoningBlock = null;
      }
    };

    try {
      const cfg = resolveEffectiveConfig(this.store.getSettings());
      if (!cfg.baseUrl || !cfg.model || !cfg.apiKey) {
        throw new Error('请先在设置中配置 BASE_URL、MODEL 与 API_KEY');
      }

      const provider = createOpenAICompatible({
        name: 'openai-compatible',
        baseURL: cfg.baseUrl,
        apiKey: cfg.apiKey,
      });

      const messages = buildModelMessages(conv, assistantMsg.id);

      const poe2Tools = this.poe2.createTools({
        defaultLeague: cfg.defaultLeague,
      });

      const cardCtx: CardRenderContext = {
        getToolOutputs: (toolNames) => {
          const allowed = toolNames ? new Set(toolNames) : null;
          const records: ToolOutputRecord[] = [];
          for (let mi = conv.messages.length - 1; mi >= 0; mi--) {
            const msg = conv.messages[mi];
            if (msg.role !== 'assistant') continue;
            for (let bi = msg.blocks.length - 1; bi >= 0; bi--) {
              const blk = msg.blocks[bi];
              if (blk.type !== 'tool_call') continue;
              if (blk.status !== 'success' || blk.output === undefined) continue;
              if (allowed && !allowed.has(blk.toolName)) continue;
              records.push({
                toolCallId: blk.toolCallId,
                toolName: blk.toolName,
                status: blk.status,
                output: blk.output,
                createdAt: blk.endedAt ?? blk.startedAt,
              });
            }
          }
          return records;
        },
      };

      const renderCardTool = buildRenderCardTool(cardCtx, (toolCallId, block) => {
        pendingCardsByCallId.set(toolCallId, block);
      });

      const result = streamText({
        model: provider.chatModel(cfg.model),
        instructions: AGENT_SYSTEM_PROMPT,
        messages,
        stopWhen: isStepCount(25),
        abortSignal: controller.signal,
        tools: {
          render_card: renderCardTool,
          ...poe2Tools,
        },
      });

      for await (const chunk of result.fullStream) {
        if (controller.signal.aborted) break;

        switch (chunk.type) {
          case 'reasoning-start':
          case 'reasoning-delta': {
            const deltaText = chunk.type === 'reasoning-delta' ? chunk.text : '';
            if (!activeReasoningBlock) {
              activeReasoningBlock = {
                id: uid('rsn'),
                type: 'reasoning',
                text: deltaText,
                status: 'streaming',
                startedAt: Date.now(),
              };
              assistantMsg.blocks.push(activeReasoningBlock);
              updateCmdStage('正在思考…');
              flushNow();
            } else if (deltaText) {
              activeReasoningBlock.text += deltaText;
              scheduleEmit();
            }
            break;
          }

          case 'reasoning-end': {
            closeActiveReasoning();
            flushNow();
            break;
          }

          case 'text-start':
          case 'text-delta': {
            closeActiveReasoning();
            const deltaText = chunk.type === 'text-delta' ? chunk.text : '';
            if (!activeTextBlock) {
              if (chunk.type === 'text-delta' && !deltaText) break;
              activeTextBlock = {
                id: uid('txt'),
                type: 'text',
                text: deltaText,
                status: 'streaming',
              };
              assistantMsg.blocks.push(activeTextBlock);
              updateCmdStage(cardCount > 0 ? '正在整理说明…' : '正在生成回复…');
              flushNow();
            } else if (deltaText) {
              activeTextBlock.text += deltaText;
              scheduleEmit();
            }
            break;
          }

          case 'text-end': {
            closeActiveText();
            flushNow();
            break;
          }

          case 'tool-input-start': {
            closeActiveReasoning();
            closeActiveText();
            if (!toolBlockByCallId.has(chunk.id)) {
              const label = toolDisplayLabel(chunk.toolName, 'running', {});
              const blk: ToolCallBlock = {
                id: uid('tool'),
                type: 'tool_call',
                toolCallId: chunk.id,
                toolName: chunk.toolName,
                status: 'running',
                label,
                startedAt: Date.now(),
              };
              toolBlockByCallId.set(chunk.id, blk);
              assistantMsg.blocks.push(blk);
              updateCmdStage(`${label}…`);
              flushNow();
            }
            break;
          }

          case 'tool-call': {
            closeActiveReasoning();
            closeActiveText();
            const args = asRecord(chunk.input);
            const label = toolDisplayLabel(chunk.toolName, 'running', args);
            let blk = toolBlockByCallId.get(chunk.toolCallId);
            if (!blk) {
              blk = {
                id: uid('tool'),
                type: 'tool_call',
                toolCallId: chunk.toolCallId,
                toolName: chunk.toolName,
                status: 'running',
                label,
                startedAt: Date.now(),
              };
              assistantMsg.blocks.push(blk);
              toolBlockByCallId.set(chunk.toolCallId, blk);
            } else {
              blk.label = label;
            }
            blk.toolName = chunk.toolName;
            blk.input = chunk.input;
            updateCmdStage(`${label}…`);
            flushNow();
            break;
          }

          case 'tool-result': {
            const blk = toolBlockByCallId.get(chunk.toolCallId);
            const cardBlock = pendingCardsByCallId.get(chunk.toolCallId);
            pendingCardsByCallId.delete(chunk.toolCallId);

            if (blk) {
              const rawOut = (() => {
                try {
                  return JSON.stringify(chunk.output);
                } catch {
                  return '';
                }
              })();
              const okFlag =
                chunk.output &&
                typeof chunk.output === 'object' &&
                'ok' in (chunk.output as Record<string, unknown>)
                  ? Boolean((chunk.output as Record<string, unknown>).ok)
                  : true;
              blk.status = okFlag ? 'success' : 'error';
              blk.endedAt = Date.now();
              blk.output = chunk.output;
              if (chunk.toolName === 'render_card' && cardBlock) {
                blk.label = `已展示卡片 · ${cardBlock.card.title || cardBlock.card.cardType}`;
              } else {
                blk.label = toolDisplayLabel(
                  chunk.toolName,
                  'done',
                  asRecord(blk.input),
                  rawOut
                );
              }
            }

            if (cardBlock) {
              assistantMsg.blocks.push(cardBlock);
              cardCount += 1;
              if (isCmdTracked()) {
                this.store.setCommandBarState({
                  cardCount,
                  stageText: '市集结果已就绪…',
                });
              }
            }
            flushNow();
            break;
          }

          case 'tool-error': {
            const blk = toolBlockByCallId.get(chunk.toolCallId);
            if (blk) {
              blk.status = 'error';
              blk.endedAt = Date.now();
              blk.label = `调用失败 · ${getToolActivityMeta(chunk.toolName).doneLabel}`;
              blk.errorText =
                chunk.error instanceof Error ? chunk.error.message : String(chunk.error);
            }
            pendingCardsByCallId.delete(chunk.toolCallId);
            flushNow();
            break;
          }

          case 'error': {
            streamError = chunk.error;
            break;
          }

          default:
            break;
        }
      }

      closeActiveReasoning();
      closeActiveText();

      if (controller.signal.aborted) {
        for (const blk of assistantMsg.blocks) {
          if (blk.type === 'tool_call' && blk.status === 'running') {
            blk.status = 'cancelled';
            blk.endedAt = Date.now();
            blk.label = '已终止';
          }
        }
        assistantMsg.status = 'aborted';
        assistantMsg.completedAt = Date.now();
        assistantMsg.blocks.push({
          id: uid('cnl'),
          type: 'cancelled',
          message: '已手动终止',
        });
        if (isCmdTracked()) {
          this.store.setCommandBarState({
            phase: 'aborted',
            stageText: '已终止',
            endedAt: Date.now(),
            cardCount,
          });
        }
      } else if (streamError) {
        const formatted = formatErrorMessage(streamError);
        assistantMsg.status = 'error';
        assistantMsg.completedAt = Date.now();
        assistantMsg.blocks.push({
          id: uid('err'),
          type: 'error',
          message: formatted.message,
          detail: formatted.detail,
        });
        if (isCmdTracked()) {
          this.store.setCommandBarState({
            phase: 'error',
            stageText: formatted.message,
            errorMessage: formatted.message,
            endedAt: Date.now(),
            cardCount,
          });
        }
      } else {
        assistantMsg.status = 'done';
        assistantMsg.completedAt = Date.now();
        if (isCmdTracked()) {
          this.store.setCommandBarState({
            phase: 'done',
            stageText: '已完成',
            endedAt: Date.now(),
            cardCount,
          });
        }
      }
    } catch (err) {
      closeActiveReasoning();
      closeActiveText();
      for (const blk of assistantMsg.blocks) {
        if (blk.type === 'tool_call' && blk.status === 'running') {
          blk.status = controller.signal.aborted ? 'cancelled' : 'error';
          blk.endedAt = Date.now();
          blk.label = controller.signal.aborted ? '已终止' : '未完成';
        }
      }

      if (controller.signal.aborted) {
        assistantMsg.status = 'aborted';
        assistantMsg.completedAt = Date.now();
        assistantMsg.blocks.push({
          id: uid('cnl'),
          type: 'cancelled',
          message: '已手动终止',
        });
        if (isCmdTracked()) {
          this.store.setCommandBarState({
            phase: 'aborted',
            stageText: '已终止',
            endedAt: Date.now(),
            cardCount,
          });
        }
      } else {
        const formatted = formatErrorMessage(err);
        assistantMsg.status = 'error';
        assistantMsg.completedAt = Date.now();
        assistantMsg.blocks.push({
          id: uid('err'),
          type: 'error',
          message: formatted.message,
          detail: formatted.detail,
        });
        if (isCmdTracked()) {
          this.store.setCommandBarState({
            phase: 'error',
            stageText: formatted.message,
            errorMessage: formatted.message,
            endedAt: Date.now(),
            cardCount,
          });
        }
      }
    } finally {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (this.controllers.get(conversationId) === controller) {
        this.controllers.delete(conversationId);
      }
      this.store.setRunning(conversationId, false);

      const viewingNow =
        this.windows.isMainFocused() && this.store.getActiveConversationId() === conversationId;
      if (!viewingNow) {
        conv.unread = true;
      }
      this.store.notifyConversationMutated(conversationId, true);
    }
  }
}
