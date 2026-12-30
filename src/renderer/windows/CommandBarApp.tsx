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
import type { CommandBarState } from '../../shared/types';
import { formatDuration } from '../../shared/utils';

const INITIAL_STATE: CommandBarState = {
  phase: 'idle',
  conversationId: null,
  prompt: '',
  stageText: '',
  startedAt: null,
  endedAt: null,
  cardCount: 0,
};

export const CommandBarApp: React.FC = () => {
  const [state, setState] = useState<CommandBarState>(INITIAL_STATE);
  const [prompt, setPrompt] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const inputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    void window.llai.getSnapshot().then((snap) => {
      setState(snap.commandBar);
      if (snap.commandBar.phase === 'idle') {
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    });

    const unsub = window.llai.onEvent((event) => {
      if (event.type === 'command_bar_updated') {
        setState(event.state);
        if (event.state.phase === 'idle') {
          requestAnimationFrame(() => inputRef.current?.focus());
        }
      }
    });

    return unsub;
  }, []);

  useEffect(() => {
    if (state.phase !== 'running') return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [state.phase]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void window.llai.hideCommandBar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const showPlaceholderToast = (label: string) => {
    setToast(`${label}暂未接入`);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 1800);
  };

  const handleSubmit = async () => {
    const text = prompt.trim();
    if (!text || state.phase === 'running') return;
    setPrompt('');
    await window.llai.submitCommandBar(text);
  };

  const elapsedMs =
    state.startedAt !== null
      ? (state.phase === 'running' ? now : (state.endedAt ?? now)) - state.startedAt
      : 0;

  return (
    <div className="cmd-canvas">
      <div className={`cmd-shell ${state.phase}`}>
        {state.phase === 'idle' && (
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
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSubmit();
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
                disabled={!prompt.trim()}
                onClick={() => void handleSubmit()}
                title="提交"
              >
                <Send size={14} />
              </button>
            </div>
          </>
        )}

        {state.phase === 'running' && (
          <>
            <span className="cmd-leading">
              <Loader2 size={14} className="spin-slow" />
            </span>

            <div className="cmd-status-body">
              <div className="cmd-status-title">
                <span>{state.stageText || '运行中…'}</span>
                <span className="cmd-status-timer">{formatDuration(elapsedMs)}</span>
              </div>
              <div className="cmd-status-sub">
                {state.prompt}
                {state.cardCount > 0 ? ` · 已就绪 ${state.cardCount} 张卡片` : ''}
              </div>
            </div>

            <div className="cmd-tools">
              <button
                type="button"
                className="cmd-action-chip stop"
                onClick={() => void window.llai.abortCommandBar()}
                title="终止后台任务"
              >
                <Square size={10} fill="currentColor" />
                终止
              </button>
              <button
                type="button"
                className="cmd-action-chip"
                onClick={() => void window.llai.openMainWithConversation(state.conversationId)}
                title="在主窗口查看实时回复"
              >
                <ArrowUpRight size={13} />
                查看
              </button>
              <button
                type="button"
                className="cmd-tool-btn"
                onClick={() => void window.llai.hideCommandBar()}
                title="收起到侧边悬浮窗（后台继续运行）"
              >
                <Minimize2 size={14} />
              </button>
            </div>

            <div className="cmd-progress-track">
              <div className="cmd-progress-beam" />
            </div>
          </>
        )}

        {(state.phase === 'done' || state.phase === 'error' || state.phase === 'aborted') && (
          <>
            <span className={`cmd-leading ${state.phase}`}>
              {state.phase === 'done' && <CheckCircle2 size={15} />}
              {state.phase === 'error' && <AlertCircle size={15} />}
              {state.phase === 'aborted' && <Ban size={14} />}
            </span>

            <div className="cmd-status-body">
              <div className="cmd-status-title">
                <span>
                  {state.phase === 'done' && '已完成'}
                  {state.phase === 'error' && (state.errorMessage || '运行失败')}
                  {state.phase === 'aborted' && '已终止'}
                </span>
                {elapsedMs > 0 && (
                  <span className="cmd-status-timer">{formatDuration(elapsedMs)}</span>
                )}
              </div>
              <div className="cmd-status-sub">
                {state.cardCount > 0 ? `已生成 ${state.cardCount} 张卡片 · ` : ''}
                {state.prompt}
              </div>
            </div>

            <div className="cmd-tools">
              <button
                type="button"
                className="cmd-action-chip primary"
                onClick={() => void window.llai.openMainWithConversation(state.conversationId)}
              >
                <ArrowUpRight size={13} />
                查看回复
              </button>
              <button
                type="button"
                className="cmd-tool-btn"
                title="发起新提问"
                onClick={() => void window.llai.resetCommandBar()}
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                className="cmd-tool-btn"
                title="收起"
                onClick={() => void window.llai.hideCommandBar()}
              >
                <X size={14} />
              </button>
            </div>
          </>
        )}
      </div>

      {toast && <div className="cmd-toast">{toast}</div>}
    </div>
  );
};
