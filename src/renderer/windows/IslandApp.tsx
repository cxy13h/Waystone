import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Loader2,
  Mic,
  Minimize2,
  PanelTopOpen,
  RotateCcw,
  Scan,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type {
  CommandBarState,
  ImageAttachmentInput,
  IslandStatus,
  VoicePreferences,
  VoiceState,
} from '../../shared/types';
import { formatDuration } from '../../shared/utils';
import { VoiceCaptureController } from '../utils/voiceCapture';

interface PendingImage extends ImageAttachmentInput {
  id: string;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_ATTACHMENTS = 8;

function readImageFile(file: File): Promise<PendingImage | null> {
  if (!file.type.startsWith('image/') || file.size > MAX_IMAGE_BYTES) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          dataUrl: reader.result,
          mimeType: file.type,
          name: file.name || undefined,
        });
      } else {
        resolve(null);
      }
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

const INITIAL_CMD_STATE: CommandBarState = {
  phase: 'idle',
  conversationId: null,
  prompt: '',
  stageText: '',
  startedAt: null,
  endedAt: null,
  cardCount: 0,
};

const INITIAL_ISLAND_STATUS: IslandStatus = {
  runningCount: 0,
  unreadCount: 0,
  hasError: false,
  expanded: false,
};

const INITIAL_VOICE_STATE: VoiceState = {
  phase: 'disabled',
  enabled: false,
  modelReady: false,
  partialText: '',
  finalText: '',
  confirmEndsAt: null,
  confirmDurationMs: 1500,
  wakeWordLabel: '你好卢门',
};

const INITIAL_VOICE_PREFS: VoicePreferences = {
  enabled: true,
  wakeWords: '你好卢门',
  keywordsThreshold: 0.35,
  keywordsScore: 1.5,
  silenceDurationMs: 1100,
  confirmDelayMs: 1500,
  hotwordsEnabled: true,
  hotwordsScore: 1.5,
  deviceId: '',
};

const BAR_WEIGHTS = [0.55, 1.0, 0.78, 0.45];

export const IslandApp: React.FC = () => {
  const [cmd, setCmd] = useState<CommandBarState>(INITIAL_CMD_STATE);
  const [status, setStatus] = useState<IslandStatus>(INITIAL_ISLAND_STATUS);
  const [voice, setVoice] = useState<VoiceState>(INITIAL_VOICE_STATE);
  const [voicePrefs, setVoicePrefs] = useState<VoicePreferences>(INITIAL_VOICE_PREFS);
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<PendingImage[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const inputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const captureRef = useRef<VoiceCaptureController | null>(null);
  const smoothLevelRef = useRef(0);
  const dragRef = useRef<{
    pointerId: number;
    startScreenX: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    void window.llai.getSnapshot().then((snap) => {
      setCmd(snap.commandBar);
      setStatus(snap.islandStatus);
      setVoice(snap.voice);
      setVoicePrefs(snap.settings.voice);
    });

    const unsub = window.llai.onEvent((event) => {
      if (event.type === 'command_bar_updated') {
        setCmd(event.state);
      } else if (event.type === 'island_status_updated') {
        setStatus(event.status);
      } else if (event.type === 'conversations_updated') {
        setStatus(event.islandStatus);
      } else if (event.type === 'voice_updated') {
        setVoice(event.state);
      } else if (event.type === 'settings_updated') {
        setVoicePrefs(event.settings.voice);
      }
    });

    return unsub;
  }, []);

  useEffect(() => {
    const controller = new VoiceCaptureController({
      onAudio: (samples) => {
        window.llai.sendVoiceAudio(samples);
      },
      onLevel: (rms) => {
        const target = Math.min(1, rms * 9.5);
        smoothLevelRef.current = smoothLevelRef.current * 0.55 + target * 0.45;
        const lv = smoothLevelRef.current;
        for (let i = 0; i < BAR_WEIGHTS.length; i++) {
          const el = barRefs.current[i];
          if (!el) continue;
          const h = Math.round(4 + lv * 14 * BAR_WEIGHTS[i]);
          el.style.height = `${h}px`;
        }
      },
      onError: (message) => {
        window.llai.reportVoiceMicError(message);
      },
    });
    captureRef.current = controller;
    return () => {
      controller.stop();
      captureRef.current = null;
    };
  }, []);

  const shouldCaptureMic = voicePrefs.enabled && voice.modelReady;
  useEffect(() => {
    const controller = captureRef.current;
    if (!controller) return;
    if (shouldCaptureMic) {
      void controller.start(voicePrefs.deviceId);
    } else {
      controller.stop();
    }
  }, [shouldCaptureMic, voicePrefs.deviceId]);

  const isVoiceListening = voice.phase === 'listening';
  const isVoiceConfirming = voice.phase === 'confirming';
  const isVoiceOverlay = isVoiceListening || isVoiceConfirming;

  useEffect(() => {
    if (status.expanded && cmd.phase === 'idle' && !isVoiceOverlay) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [status.expanded, cmd.phase, isVoiceOverlay]);

  const voiceTextLen = isVoiceConfirming ? voice.finalText.length : voice.partialText.length;
  const needTall =
    status.expanded &&
    ((isVoiceOverlay && voiceTextLen > 24) ||
      (!isVoiceOverlay && cmd.phase === 'idle' && attachments.length > 0) ||
      Boolean(toast));

  useEffect(() => {
    if (status.expanded) {
      window.llai.setIslandTall(needTall);
    }
  }, [status.expanded, needTall]);

  useEffect(() => {
    if (cmd.phase !== 'running' && status.runningCount === 0 && !isVoiceConfirming) return;
    const intervalMs = isVoiceConfirming ? 60 : 200;
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [cmd.phase, status.runningCount, isVoiceConfirming]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && status.expanded) {
        if (isVoiceOverlay) {
          void window.llai.cancelVoice();
        } else {
          void window.llai.collapseIsland();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status.expanded, isVoiceOverlay]);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2200);
  };

  const handleVoiceButtonClick = () => {
    if (!voicePrefs.enabled) {
      showToast('请先在设置 → 语音中开启语音唤醒');
      return;
    }
    if (voice.phase === 'error' && voice.errorMessage) {
      showToast(voice.errorMessage);
      void window.llai.startVoiceListening();
      return;
    }
    if (voice.phase === 'initializing') {
      showToast('语音模型加载中…');
      return;
    }
    void window.llai.startVoiceListening();
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length === 0) return;
    e.preventDefault();
    void Promise.all(files.map(readImageFile)).then((loaded) => {
      const valid = loaded.filter((item): item is PendingImage => item !== null);
      if (valid.length > 0) {
        setAttachments((prev) => [...prev, ...valid].slice(0, MAX_ATTACHMENTS));
      }
    });
  };

  const canSubmit = prompt.trim().length > 0 || attachments.length > 0;

  const handleSubmit = async () => {
    const text = prompt.trim();
    const images = attachments.map(({ dataUrl, mimeType, name }) => ({
      dataUrl,
      mimeType,
      name,
    }));
    if ((!text && images.length === 0) || cmd.phase === 'running') return;
    setPrompt('');
    setAttachments([]);
    await window.llai.submitCommandBar(text, images);
  };

  const elapsedMs =
    cmd.startedAt !== null
      ? (cmd.phase === 'running' ? now : (cmd.endedAt ?? now)) - cmd.startedAt
      : 0;

  const handlePillPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startScreenX: e.screenX,
      moved: false,
    };
  };

  const handlePillPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dx = e.screenX - state.startScreenX;
    if (!state.moved && Math.abs(dx) > 4) {
      state.moved = true;
      window.llai.dragIslandStart();
    }
    if (state.moved) {
      window.llai.dragIslandMove(dx);
    }
  };

  const handlePillPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (state.moved) {
      window.llai.dragIslandEnd();
    } else {
      void window.llai.expandIsland();
    }
  };

  // ===== Collapsed Top-Center Dynamic Island Pill =====
  if (!status.expanded) {
    const isRunning = cmd.phase === 'running' || status.runningCount > 0;
    const isError = !isRunning && (cmd.phase === 'error' || status.hasError);
    const isDone = !isRunning && !isError && (cmd.phase === 'done' || status.unreadCount > 0);
    const isVoiceStandby = voice.phase === 'standby';
    const isVoiceErr = voice.phase === 'error' && voicePrefs.enabled;
    const pillState = isRunning ? 'running' : isError ? 'error' : isDone ? 'done' : 'idle';

    return (
      <div
        className="island-collapsed-stage"
        onContextMenu={(e) => {
          e.preventDefault();
          window.llai.showIslandMenu();
        }}
      >
        <div
          className={`island-pill ${pillState}`}
          title={
            isRunning
              ? '运行中 · 点击展开'
              : isError
                ? '运行异常 · 点击查看'
                : isDone
                  ? '有新回复 · 点击查看'
                  : isVoiceErr
                    ? `语音异常：${voice.errorMessage || '未就绪'}`
                    : isVoiceStandby
                      ? `Lumen · 语音待机（说「${voice.wakeWordLabel}」唤醒）`
                      : 'Lumen（点击展开 / 拖动调整位置）'
          }
          onPointerDown={handlePillPointerDown}
          onPointerMove={handlePillPointerMove}
          onPointerUp={handlePillPointerUp}
          onPointerCancel={handlePillPointerUp}
        >
          {isRunning ? (
            <>
              <Loader2 size={12} className="spin-slow" style={{ color: 'var(--accent)' }} />
              <span className="island-pill-text">
                {cmd.phase === 'running' ? formatDuration(elapsedMs) : `${status.runningCount} 运行中`}
              </span>
            </>
          ) : isError ? (
            <>
              <span className="island-dot error" />
              <span className="island-pill-text">异常</span>
            </>
          ) : isDone ? (
            <>
              <span className="island-dot done" />
              <span className="island-pill-text">
                {cmd.phase === 'done' ? '已完成' : `${status.unreadCount} 未读`}
              </span>
            </>
          ) : (
            <span className="island-idle-wrap">
              {isVoiceStandby && <span className="island-dot voice" />}
              {isVoiceErr && <span className="island-dot voice-warn" />}
              <span className="island-idle-bar" />
            </span>
          )}
        </div>
      </div>
    );
  }

  // ===== Expanded Top-Center Bar =====
  const confirmRemainMs =
    isVoiceConfirming && voice.confirmEndsAt !== null
      ? Math.max(0, voice.confirmEndsAt - now)
      : 0;
  const confirmRatio =
    isVoiceConfirming && voice.confirmDurationMs > 0
      ? Math.min(1, confirmRemainMs / voice.confirmDurationMs)
      : 0;

  return (
    <div
      className="cmd-canvas"
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('input')) return;
        e.preventDefault();
        window.llai.showIslandMenu();
      }}
    >
      <div
        className={`cmd-shell ${
          isVoiceOverlay ? voice.phase : cmd.phase
        } ${needTall && isVoiceOverlay ? 'tall' : ''}`}
      >
        {isVoiceListening && (
          <>
            <span className="cmd-leading voice">
              <Mic size={14} />
            </span>

            <div className="voice-text-body">
              <div className="voice-meta-line">
                <span className="voice-wave" aria-hidden="true">
                  {BAR_WEIGHTS.map((_, i) => (
                    <span
                      key={i}
                      ref={(el) => {
                        barRefs.current[i] = el;
                      }}
                      className="voice-wave-bar"
                    />
                  ))}
                </span>
                <span className="voice-status-tag">
                  {voice.partialText ? '正在识别…' : '正在聆听…'}
                </span>
              </div>
              <div className={`voice-transcript ${voice.partialText ? '' : 'placeholder'}`}>
                {voice.partialText || '请直接说出问题，说完停顿自动识别'}
              </div>
            </div>

            <div className="cmd-tools">
              <button
                type="button"
                className="cmd-action-chip"
                onClick={() => void window.llai.cancelVoice()}
                title="取消语音"
              >
                <X size={13} />
                取消
              </button>
            </div>
          </>
        )}

        {isVoiceConfirming && (
          <>
            <span className="cmd-leading confirming">
              <CheckCircle2 size={15} />
            </span>

            <div className="voice-text-body">
              <div className="voice-meta-line">
                <span className="voice-status-tag confirming">
                  {(confirmRemainMs / 1000).toFixed(1)}s 后自动发送
                </span>
              </div>
              <div className="voice-transcript">{voice.finalText}</div>
            </div>

            <div className="cmd-tools">
              <button
                type="button"
                className="cmd-action-chip"
                onClick={() => void window.llai.cancelVoice()}
                title="取消发送"
              >
                取消
              </button>
              <button
                type="button"
                className="cmd-action-chip primary"
                onClick={() => void window.llai.confirmVoiceNow()}
                title="立即发送给 Agent"
              >
                <Send size={12} />
                发送
              </button>
            </div>

            <div className="voice-confirm-track">
              <div
                className="voice-confirm-fill"
                style={{ width: `${(confirmRatio * 100).toFixed(1)}%` }}
              />
            </div>
          </>
        )}

        {!isVoiceOverlay && cmd.phase === 'idle' && (
          <>
            <span className="cmd-leading">
              <Sparkles size={14} />
            </span>

            <input
              ref={inputRef}
              className="cmd-input"
              placeholder="输入问题…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSubmit();
                } else if (e.key === 'Backspace' && !prompt && attachments.length > 0) {
                  setAttachments((prev) => prev.slice(0, -1));
                }
              }}
            />

            <div className="cmd-tools">
              <button
                type="button"
                className={`cmd-tool-btn ${voice.phase === 'standby' ? 'voice-ready' : voice.phase === 'error' ? 'placeholder' : ''}`}
                title={
                  voice.phase === 'standby'
                    ? `点击开始说话（或直接说「${voice.wakeWordLabel}」）`
                    : voice.phase === 'initializing'
                      ? '语音模型加载中…'
                      : voice.phase === 'error'
                        ? voice.errorMessage || '语音未就绪'
                        : '语音唤醒已关闭（点击前往设置开启）'
                }
                data-action-id="voice_input"
                onClick={handleVoiceButtonClick}
              >
                <Mic size={15} />
              </button>
              <button
                type="button"
                className="cmd-tool-btn placeholder"
                title="扩选截屏（占位）"
                data-action-id="expand_screenshot"
                onClick={() => showToast('扩选截屏暂未接入')}
              >
                <Scan size={15} />
              </button>
              <span className="cmd-divider" />
              <button
                type="button"
                className="cmd-tool-btn"
                title="打开主窗口"
                onClick={() => void window.llai.openMainWithConversation(null)}
              >
                <PanelTopOpen size={15} />
              </button>
              <button
                type="button"
                className="cmd-submit-btn"
                disabled={!canSubmit}
                onClick={() => void handleSubmit()}
                title="提交"
              >
                <Send size={14} />
              </button>
            </div>
          </>
        )}

        {!isVoiceOverlay && cmd.phase === 'running' && (
          <>
            <span className="cmd-leading">
              <Loader2 size={14} className="spin-slow" />
            </span>

            <div className="cmd-status-body">
              <div className="cmd-status-title">
                <span>{cmd.stageText || '运行中…'}</span>
                <span className="cmd-status-timer">{formatDuration(elapsedMs)}</span>
              </div>
              <div className="cmd-status-sub">
                {cmd.prompt}
                {cmd.cardCount > 0 ? ` · 已就绪 ${cmd.cardCount} 张卡片` : ''}
              </div>
            </div>

            <div className="cmd-tools">
              <button
                type="button"
                className="cmd-action-chip stop"
                onClick={() => void window.llai.abortCommandBar()}
                title="终止"
              >
                <Square size={10} fill="currentColor" />
                终止
              </button>
              <button
                type="button"
                className="cmd-action-chip"
                onClick={() => void window.llai.openMainWithConversation(cmd.conversationId)}
                title="在主窗口查看"
              >
                <ArrowUpRight size={13} />
                查看
              </button>
              <button
                type="button"
                className="cmd-tool-btn"
                onClick={() => void window.llai.collapseIsland()}
                title="收起（后台继续运行）"
              >
                <Minimize2 size={14} />
              </button>
            </div>

            <div className="cmd-progress-track">
              <div className="cmd-progress-beam" />
            </div>
          </>
        )}

        {!isVoiceOverlay && (cmd.phase === 'done' || cmd.phase === 'error' || cmd.phase === 'aborted') && (
          <>
            <span className={`cmd-leading ${cmd.phase}`}>
              {cmd.phase === 'done' && <CheckCircle2 size={15} />}
              {cmd.phase === 'error' && <AlertCircle size={15} />}
              {cmd.phase === 'aborted' && <Ban size={14} />}
            </span>

            <div className="cmd-status-body">
              <div className="cmd-status-title">
                <span>
                  {cmd.phase === 'done' && '已完成'}
                  {cmd.phase === 'error' && (cmd.errorMessage || '运行失败')}
                  {cmd.phase === 'aborted' && '已终止'}
                </span>
                {elapsedMs > 0 && (
                  <span className="cmd-status-timer">{formatDuration(elapsedMs)}</span>
                )}
              </div>
              <div className="cmd-status-sub">
                {cmd.cardCount > 0 ? `已生成 ${cmd.cardCount} 张卡片 · ` : ''}
                {cmd.prompt}
              </div>
            </div>

            <div className="cmd-tools">
              <button
                type="button"
                className="cmd-action-chip primary"
                onClick={() => void window.llai.openMainWithConversation(cmd.conversationId)}
              >
                <ArrowUpRight size={13} />
                查看回复
              </button>
              <button
                type="button"
                className="cmd-tool-btn"
                title="新提问"
                onClick={() => void window.llai.resetCommandBar()}
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                className="cmd-tool-btn"
                title="收起"
                onClick={() => void window.llai.collapseIsland()}
              >
                <X size={14} />
              </button>
            </div>
          </>
        )}
      </div>

      {!isVoiceOverlay && cmd.phase === 'idle' && attachments.length > 0 && (
        <div className="cmd-attach-tray">
          {attachments.map((img) => (
            <div key={img.id} className="cmd-attach-item">
              <img src={img.dataUrl} alt={img.name || 'image'} />
              <button
                type="button"
                className="cmd-attach-remove"
                title="移除"
                onClick={() => {
                  setAttachments((prev) => prev.filter((item) => item.id !== img.id));
                  inputRef.current?.focus();
                }}
              >
                <X size={10} />
              </button>
            </div>
          ))}
        </div>
      )}

      {toast && <div className="cmd-toast">{toast}</div>}
    </div>
  );
};
