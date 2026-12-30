import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { isStepCount, streamText, tool, type ModelMessage } from 'ai';
import {
  CARD_TYPE_LABELS,
  RenderCardToolInputSchema,
  normalizeRenderCardInput,
  summarizeCardForContext,
} from '../shared/card-schemas';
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
import { resolveEffectiveConfig } from './config';
import type { AppStore } from './store';
import type { WindowManager } from './windows';

const AGENT_INSTRUCTIONS = `你是一个低打扰、重质感的桌面端 AI Agent 助手（Lumen）。

输出与卡片规范：
1. 自然语言说明保持清晰、克制、有条理，默认使用与用户相同的语言（通常为简体中文）。
2. 当回复适合以结构化卡片呈现时（如：游戏物品列表/属性、方案或参数对比、待办清单/排查步骤、关键指标概览），**必须调用独立的 \`render_card\` 工具**来渲染卡片，不要在正文中输出原始 JSON 或用代码块/大段 Markdown 表格伪造卡片。
3. 调用 \`render_card\` 时请严格按其 Schema 填写对应的 \`cardType\` 和子对象字段（例如 \`gameItemGrid\`、\`comparisonTable\`、\`actionChecklist\`、\`metricSummary\`）。不确定图片 URL 是否真实可访问时，请留空 \`imageUrl\`，界面会自动使用高质感图标占位。
4. 工具返回后，用简明自然语言补充结论、分析、建议或搭配思路，不要机械复述卡片中的每一个字段。`;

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

    const parts: string[] = [];
    for (const blk of msg.blocks) {
      if (blk.type === 'text' && blk.text.trim()) {
        parts.push(blk.text.trim());
      } else if (blk.type === 'card') {
        parts.push(summarizeCardForContext(blk.card));
      }
    }
    const merged = parts.join('\n\n').trim();
    if (merged) {
      result.push({ role: 'assistant', content: merged });
    }
  }
  return result;
}

function formatErrorMessage(err: unknown): { message: string; detail?: string } {
  if (err instanceof Error) {
    const raw = err.message || '未知错误';
    if (/401|unauthorized|invalid api key/i.test(raw)) {
      return { message: 'API 鉴权失败（401）', detail: '请检查 API_KEY 是否正确。' };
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

export class AgentEngine {
  private controllers: Map<string, AbortController> = new Map();

  constructor(
    private readonly store: AppStore,
    private readonly windows: WindowManager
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
    const cleanTitle = prompt.replace(/\s+/g, ' ').trim().slice(0, 26) || (images.length > 0 ? '图片对话' : '新对话');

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

      const renderCardTool = tool({
        description:
          '向用户界面渲染一张结构化的预定义卡片（与自然语言文本流分离，就绪后整块淡入呈现）。支持的 cardType：game_item_grid（游戏物品网格）、comparison_table（参数/方案对比表）、action_checklist（行动清单）、metric_summary（关键指标概览）。',
        inputSchema: RenderCardToolInputSchema,
        execute: async (input, options) => {
          const { card, summary, usedFallback } = normalizeRenderCardInput(input);
          const cardBlock: CardBlock = {
            id: uid('card'),
            type: 'card',
            toolCallId: options.toolCallId,
            card,
            createdAt: Date.now(),
          };
          pendingCardsByCallId.set(options.toolCallId, cardBlock);
          return {
            ok: true,
            cardType: card.cardType,
            usedFallback,
            summary,
          };
        },
      });

      const result = streamText({
        model: provider.chatModel(cfg.model),
        instructions: AGENT_INSTRUCTIONS,
        messages,
        stopWhen: isStepCount(5),
        abortSignal: controller.signal,
        tools: {
          render_card: renderCardTool,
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
              updateCmdStage('Agent 正在思考…');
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
              updateCmdStage(cardCount > 0 ? '正在整理说明文字…' : 'Agent 正在生成回复…');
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
            // Create a single collapsed status pill silently — never expose raw streaming JSON args
            if (!toolBlockByCallId.has(chunk.id)) {
              const blk: ToolCallBlock = {
                id: uid('tool'),
                type: 'tool_call',
                toolCallId: chunk.id,
                toolName: chunk.toolName,
                status: 'running',
                label: chunk.toolName === 'render_card' ? '正在构建卡片…' : `正在调用 ${chunk.toolName}…`,
                startedAt: Date.now(),
              };
              toolBlockByCallId.set(chunk.id, blk);
              assistantMsg.blocks.push(blk);
              updateCmdStage(
                chunk.toolName === 'render_card' ? '正在构建卡片…' : `正在调用 ${chunk.toolName}…`
              );
              flushNow();
            }
            break;
          }

          case 'tool-call': {
            closeActiveReasoning();
            closeActiveText();
            let blk = toolBlockByCallId.get(chunk.toolCallId);
            if (!blk) {
              blk = {
                id: uid('tool'),
                type: 'tool_call',
                toolCallId: chunk.toolCallId,
                toolName: chunk.toolName,
                status: 'running',
                label: chunk.toolName === 'render_card' ? '正在校验卡片数据…' : `正在执行 ${chunk.toolName}…`,
                startedAt: Date.now(),
              };
              assistantMsg.blocks.push(blk);
              toolBlockByCallId.set(chunk.toolCallId, blk);
            }
            blk.toolName = chunk.toolName;
            blk.input = chunk.input;
            updateCmdStage(
              chunk.toolName === 'render_card' ? '正在调用 render_card…' : `正在执行 ${chunk.toolName}…`
            );
            flushNow();
            break;
          }

          case 'tool-result': {
            const blk = toolBlockByCallId.get(chunk.toolCallId);
            const cardBlock = pendingCardsByCallId.get(chunk.toolCallId);
            pendingCardsByCallId.delete(chunk.toolCallId);

            if (blk) {
              blk.status = 'success';
              blk.endedAt = Date.now();
              blk.output = chunk.output;
              if (cardBlock) {
                blk.label = `已展示卡片 · ${CARD_TYPE_LABELS[cardBlock.card.cardType]}`;
              } else {
                blk.label = `已完成 ${chunk.toolName}`;
              }
            }

            if (cardBlock) {
              // Mount card atomically in one single emission (zero streaming jitter)
              assistantMsg.blocks.push(cardBlock);
              cardCount += 1;
              if (isCmdTracked()) {
                this.store.setCommandBarState({
                  cardCount,
                  stageText: '卡片已就绪，正在整理说明…',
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
              blk.label = `调用失败 · ${chunk.toolName}`;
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
          message: '已手动终止本次生成',
        });
        if (isCmdTracked()) {
          this.store.setCommandBarState({
            phase: 'aborted',
            stageText: '已手动终止',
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
            stageText: '后台任务已完成',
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
          blk.label = controller.signal.aborted ? '已终止' : '工具调用未完成';
        }
      }

      if (controller.signal.aborted) {
        assistantMsg.status = 'aborted';
        assistantMsg.completedAt = Date.now();
        assistantMsg.blocks.push({
          id: uid('cnl'),
          type: 'cancelled',
          message: '已手动终止本次生成',
        });
        if (isCmdTracked()) {
          this.store.setCommandBarState({
            phase: 'aborted',
            stageText: '已手动终止',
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
