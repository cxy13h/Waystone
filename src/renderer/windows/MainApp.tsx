import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Columns3,
  Command,
  ImagePlus,
  ListChecks,
  Minus,
  Package,
  Plus,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Conversation,
  ConversationSummary,
  ImageAttachmentInput,
  PublicSettings,
} from '../../shared/types';
import { formatRelativeTime } from '../../shared/utils';
import { MessageItem } from '../components/MessageItem';
import { SettingsModal } from '../components/SettingsModal';

interface PendingImage extends ImageAttachmentInput {
  id: string;
}

const QUICK_CHIPS = [
  {
    icon: Package,
    label: '游戏物品',
    prompt: '推荐 3 件适合暴击流刺客的传说/史诗武器，用物品卡片展示名称、稀有度、参考价格和属性词条，再用简洁语言分析搭配。',
  },
  {
    icon: Columns3,
    label: '方案对比',
    prompt: '对比 Electron、Tauri 和纯 Web 三种桌面端方案，用对比表卡片展示差异并给出结论。',
  },
  {
    icon: ListChecks,
    label: '行动清单',
    prompt: '整理一份桌面端 AI 原型上线前的 5 步检查清单，用行动清单卡片展示。',
  },
  {
    icon: BarChart3,
    label: '指标概览',
    prompt: '生成一个 AI 应用首周关键指标示例看板，用指标概览卡片展示并简短解读。',
  },
];

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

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

export const MainApp: React.FC = () => {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<PendingImage[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stickBottomRef = useRef(true);
  const activeIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
    stickBottomRef.current = true;
    setShowScrollBottom(false);
  }, []);

  useEffect(() => {
    let mounted = true;
    void window.llai.getSnapshot().then((snap) => {
      if (!mounted) return;
      setConversations(snap.conversations);
      activeIdRef.current = snap.activeConversationId;
      setActiveId(snap.activeConversationId);
      setActiveConv(snap.activeConversation);
      setSettings(snap.settings);
      requestAnimationFrame(() => scrollToBottom(false));
    });

    const unsub = window.llai.onEvent((event) => {
      if (event.type === 'conversations_updated') {
        setConversations(event.conversations);
      } else if (event.type === 'conversation_updated') {
        if (event.conversation.id === activeIdRef.current) {
          setActiveConv(event.conversation);
        }
      } else if (event.type === 'select_conversation') {
        activeIdRef.current = event.conversationId;
        setActiveId(event.conversationId);
        if (!event.conversationId) {
          setActiveConv(null);
          return;
        }
        void window.llai.getConversation(event.conversationId).then((conv) => {
          setActiveConv(conv);
          requestAnimationFrame(() => scrollToBottom(false));
        });
      } else if (event.type === 'settings_updated') {
        setSettings(event.settings);
      } else if (event.type === 'focus_composer') {
        if (event.prefill) setDraft(event.prefill);
        requestAnimationFrame(() => textareaRef.current?.focus());
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [scrollToBottom]);

  useEffect(() => {
    if (activeConv && stickBottomRef.current) {
      requestAnimationFrame(() => scrollToBottom(false));
    }
  }, [activeConv, scrollToBottom]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 64;
    stickBottomRef.current = nearBottom;
    setShowScrollBottom(!nearBottom && el.scrollHeight > el.clientHeight + 80);
  };

  const appendImageFiles = async (files: File[]) => {
    const loaded = await Promise.all(files.map(readImageFile));
    const valid = loaded.filter((item): item is PendingImage => item !== null);
    if (valid.length > 0) {
      setAttachments((prev) => [...prev, ...valid].slice(0, 8));
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void appendImageFiles(imageFiles);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (files.length > 0) {
      void appendImageFiles(files);
    }
  };

  const handleNewChat = async () => {
    // Matches standard Chat AI behavior: switch to unsaved blank draft without creating duplicate DB rows
    setDraft('');
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    activeIdRef.current = null;
    setActiveId(null);
    setActiveConv(null);
    await window.llai.newDraft();
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleSelectConversation = async (id: string) => {
    activeIdRef.current = id;
    setActiveId(id);
    const conv = await window.llai.selectConversation(id);
    setActiveConv(conv);
    stickBottomRef.current = true;
    requestAnimationFrame(() => scrollToBottom(false));
  };

  const handleDeleteConversation = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    await window.llai.deleteConversation(id);
    if (id === activeId) {
      activeIdRef.current = null;
      setActiveId(null);
      setActiveConv(null);
    }
  };

  const handleSend = async (promptOverride?: string) => {
    const text = (promptOverride ?? draft).trim();
    const images = promptOverride
      ? []
      : attachments.map(({ dataUrl, mimeType, name }) => ({
          dataUrl,
          mimeType,
          name,
        }));
    if (!text && images.length === 0) return;

    if (!promptOverride) {
      setDraft('');
      setAttachments([]);
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    }
    stickBottomRef.current = true;

    const { conversationId } = await window.llai.sendMessage({
      conversationId: activeIdRef.current,
      prompt: text,
      images,
      source: 'main',
    });

    if (activeIdRef.current !== conversationId) {
      activeIdRef.current = conversationId;
      setActiveId(conversationId);
      const conv = await window.llai.getConversation(conversationId);
      setActiveConv(conv);
    }
  };

  const activeSummary = conversations.find((c) => c.id === activeId);
  const isStreaming =
    Boolean(activeSummary?.isRunning) ||
    activeConv?.messages.some((m) => m.status === 'streaming') ||
    false;

  const isEmptyView = !activeConv || activeConv.messages.length === 0;
  const canSend = draft.trim().length > 0 || attachments.length > 0;

  const handleComposerChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setDraft(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(180, e.target.scrollHeight)}px`;
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!isStreaming && canSend) void handleSend();
    }
  };

  const handleAskFollowUp = useCallback((prompt: string) => {
    setDraft(prompt);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        ta.style.height = 'auto';
        ta.style.height = `${Math.min(180, ta.scrollHeight)}px`;
      }
    });
  }, []);

  return (
    <div className="main-shell">
      <header className="titlebar drag-region">
        <div className="titlebar-brand">
          <span className="brand-dot" />
          <span>Lumen</span>
        </div>

        <div className="titlebar-actions no-drag">
          <button
            type="button"
            className="icon-btn"
            onClick={() => void window.llai.toggleCommandBar()}
            title="顶部工具栏"
          >
            <Command size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSettingsOpen(true)}
            title="设置"
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => window.llai.windowControl('minimize')}
            title="最小化"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => window.llai.windowControl('maximize')}
            title="最大化"
          >
            <Square size={11} />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            onClick={() => window.llai.windowControl('close')}
            title="关闭"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      <div className="main-body">
        <aside className="sidebar">
          <div className="sidebar-top">
            <button type="button" className="new-chat-btn" onClick={() => void handleNewChat()}>
              <Plus size={15} />
              新建对话
            </button>
          </div>

          <div className="conv-list">
            {conversations.map((conv) => (
              <div
                key={conv.id}
                role="button"
                tabIndex={0}
                className={`conv-item ${conv.id === activeId ? 'active' : ''}`}
                onClick={() => void handleSelectConversation(conv.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSelectConversation(conv.id);
                }}
              >
                <div className="conv-item-row">
                  {conv.isRunning && <span className="status-dot running" />}
                  {!conv.isRunning && conv.lastError && conv.unread && (
                    <span className="status-dot error" />
                  )}
                  {!conv.isRunning && !conv.lastError && conv.unread && (
                    <span className="status-dot unread" />
                  )}
                  <span className="conv-title">{conv.title}</span>
                  <button
                    type="button"
                    className="conv-delete"
                    onClick={(e) => void handleDeleteConversation(e, conv.id)}
                    title="删除"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="conv-meta">
                  <span>{formatRelativeTime(conv.updatedAt)}</span>
                </div>
              </div>
            ))}
          </div>
        </aside>

        <main className="chat-pane">
          <div className="chat-scroll" ref={scrollRef} onScroll={handleScroll}>
            {isEmptyView ? (
              <div className="empty-stage">
                <div className="empty-emblem">
                  <Sparkles size={20} strokeWidth={1.9} />
                </div>
                <h2 className="empty-greeting">有什么可以帮你？</h2>
                <div className="quick-chips">
                  {QUICK_CHIPS.map((chip) => {
                    const Icon = chip.icon;
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        className="quick-chip"
                        onClick={() => void handleSend(chip.prompt)}
                      >
                        <Icon size={13.5} />
                        <span>{chip.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="chat-inner">
                {activeConv.messages.map((msg, idx) => (
                  <MessageItem
                    key={msg.id}
                    message={msg}
                    isLast={idx === activeConv.messages.length - 1}
                    onRetry={
                      activeId
                        ? () => void window.llai.retryLastTurn(activeId)
                        : undefined
                    }
                    onToggleChecklistItem={
                      activeId
                        ? (blockId, itemId) =>
                            void window.llai.toggleChecklistItem({
                              conversationId: activeId,
                              messageId: msg.id,
                              blockId,
                              itemId,
                            })
                        : undefined
                    }
                    onAskFollowUp={handleAskFollowUp}
                    onPreviewImage={(url) => setPreviewImg(url)}
                  />
                ))}
              </div>
            )}
          </div>

          {!isEmptyView && showScrollBottom && (
            <button
              type="button"
              className="scroll-bottom-btn"
              onClick={() => scrollToBottom(true)}
            >
              <ArrowDown size={13} />
              回到底部
            </button>
          )}

          <div className="composer-wrap">
            <div
              className={`composer-card ${dragOver ? 'drag-over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
            >
              {attachments.length > 0 && (
                <div className="composer-attachments">
                  {attachments.map((img) => (
                    <div key={img.id} className="attach-thumb">
                      <img src={img.dataUrl} alt={img.name || 'image'} />
                      <button
                        type="button"
                        className="attach-remove"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((item) => item.id !== img.id))
                        }
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                ref={textareaRef}
                className="composer-textarea"
                rows={1}
                placeholder="发消息…"
                value={draft}
                onChange={handleComposerChange}
                onKeyDown={handleComposerKeyDown}
                onPaste={handlePaste}
              />

              <div className="composer-bar">
                <div className="composer-tools">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length > 0) void appendImageFiles(files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    className="composer-icon-btn"
                    title="添加图片"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus size={16} />
                  </button>
                </div>

                {isStreaming && activeId ? (
                  <button
                    type="button"
                    className="send-btn stop"
                    onClick={() => void window.llai.abortGeneration(activeId)}
                    title="停止"
                  >
                    <Square size={12} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="send-btn"
                    disabled={!canSend}
                    onClick={() => void handleSend()}
                    title="发送"
                  >
                    <ArrowUp size={16} strokeWidth={2.3} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </main>
      </div>

      {settingsOpen && settings && (
        <SettingsModal
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onUpdated={(next) => setSettings(next)}
        />
      )}

      {previewImg && (
        <div className="lightbox-backdrop" onClick={() => setPreviewImg(null)}>
          <img src={previewImg} alt="preview" className="lightbox-img" />
        </div>
      )}
    </div>
  );
};
