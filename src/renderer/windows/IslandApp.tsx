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
} from '../../shared/types';
import { formatDuration } from '../../shared/utils';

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

export const IslandApp: React.FC = () => {
  const [cmd, setCmd] = useState<CommandBarState>(INITIAL_CMD_STATE);
  const [status, setStatus] = useState<IslandStatus>(INITIAL_ISLAND_STATUS);
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<PendingImage[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const inputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startScreenX: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    void window.llai.getSnapshot().then((snap) => {
      setCmd(snap.commandBar);
      setStatus(snap.islandStatus);
    });

    const unsub = window.llai.onEvent((event) => {
      if (event.type === 'command_bar_updated') {
        setCmd(event.state);
      } else if (event.type === 'island_status_updated') {
        setStatus(event.status);
      } else if (event.type === 'conversations_updated') {
        setStatus(event.islandStatus);
      }
    });

    return unsub;
  }, []);

  useEffect(() => {
    if (status.expanded && cmd.phase === 'idle') {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [status.expanded, cmd.phase]);

  const needTall = status.expanded && ((cmd.phase === 'idle' && attachments.length > 0) || Boolean(toast));

  useEffect(() => {
    if (status.expanded) {
      window.llai.setIslandTall(needTall);
    }
  }, [status.expanded, needTall]);

  useEffect(() => {
    if (cmd.phase !== 'running' && status.runningCount === 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [cmd.phase, status.runningCount]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && status.expanded) {
        void window.llai.collapseIsland();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status.expanded]);

  const showPlaceholderToast = (label: string) => {
    setToast(`${label}暂未接入`);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 1800);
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
            <span className="island-idle-bar" />
          )}
        </div>
      </div>
    );
  }

  // ===== Expanded Top-Center Bar =====
  return (
    <div
      className="cmd-canvas"
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('input')) return;
        e.preventDefault();
        window.llai.showIslandMenu();
      }}
    >
      <div className={`cmd-shell ${cmd.phase}`}>
        {cmd.phase === 'idle' && (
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
                className="cmd-tool-btn placeholder"
                title="语音输入（占位）"
                data-action-id="voice_input"
                onClick={() => showPlaceholderToast('语音输入')}
              >
                <Mic size={15} />
              </button>
              <button
                type="button"
                className="cmd-tool-btn placeholder"
                title="扩选截屏（占位）"
                data-action-id="expand_screenshot"
                onClick={() => showPlaceholderToast('扩选截屏')}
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

        {cmd.phase === 'running' && (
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

        {(cmd.phase === 'done' || cmd.phase === 'error' || cmd.phase === 'aborted') && (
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

      {cmd.phase === 'idle' && attachments.length > 0 && (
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
