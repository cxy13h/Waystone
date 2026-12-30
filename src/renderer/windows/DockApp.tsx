import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Sparkles } from 'lucide-react';
import type { DockStatus } from '../../shared/types';

export const DockApp: React.FC = () => {
  const [status, setStatus] = useState<DockStatus>({
    runningCount: 0,
    unreadCount: 0,
    hasError: false,
    side: 'right',
    commandBarOpen: false,
  });
  const [hovered, setHovered] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startScreenX: number;
    startScreenY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    void window.llai.getSnapshot().then((snap) => {
      setStatus(snap.dockStatus);
    });
    const unsub = window.llai.onEvent((event) => {
      if (event.type === 'dock_status_updated') {
        setStatus(event.status);
      } else if (event.type === 'conversations_updated') {
        setStatus(event.dockStatus);
      }
    });
    return unsub;
  }, []);

  const badgeClass =
    status.runningCount > 0
      ? 'running'
      : status.hasError
        ? 'error'
        : status.unreadCount > 0
          ? 'unread'
          : '';

  const tooltip =
    status.runningCount > 0
      ? `${status.runningCount} 个任务运行中`
      : status.hasError
        ? '运行异常'
        : status.unreadCount > 0
          ? `${status.unreadCount} 条未读`
          : 'Lumen';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dx = e.screenX - state.startScreenX;
    const dy = e.screenY - state.startScreenY;
    if (!state.moved && Math.hypot(dx, dy) > 4) {
      state.moved = true;
      window.llai.dragDockStart();
    }
    if (state.moved) {
      window.llai.dragDockMove(dx, dy);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (state.moved) {
      window.llai.dragDockEnd();
    } else {
      void window.llai.toggleCommandBar();
    }
  };

  return (
    <div
      className={`dock-canvas side-${status.side}`}
      onContextMenu={(e) => {
        e.preventDefault();
        window.llai.showWindowMenu();
      }}
    >
      <div
        className={`dock-pill ${hovered ? 'expanded' : ''} ${badgeClass}`}
        title={tooltip}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {badgeClass && <span className={`dock-status-badge ${badgeClass}`} />}

        {hovered ? (
          <div className="dock-expanded-actions">
            <button
              type="button"
              className="dock-action-btn"
              title="唤起顶部工具栏"
              onClick={(e) => {
                e.stopPropagation();
                void window.llai.toggleCommandBar();
              }}
            >
              <Sparkles size={15} style={{ color: 'var(--accent)' }} />
            </button>
            <button
              type="button"
              className="dock-action-btn secondary"
              title="打开主窗口"
              onClick={(e) => {
                e.stopPropagation();
                void window.llai.openMainWindow();
              }}
            >
              <MessageSquare size={13} />
            </button>
          </div>
        ) : (
          <span className="dock-handle-bar" />
        )}
      </div>
    </div>
  );
};
