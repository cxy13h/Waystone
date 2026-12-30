import React from 'react';
import { AlertCircle, Ban, RotateCcw, Sparkles } from 'lucide-react';
import type { ChatMessage, ImageBlock, TextBlock } from '../../shared/types';
import { CardRenderer } from './cards/CardRenderer';
import { ReasoningPill } from './ReasoningPill';
import { StreamMarkdown } from './StreamMarkdown';
import { ToolCallPill } from './ToolCallPill';

interface MessageItemProps {
  message: ChatMessage;
  isLast: boolean;
  onRetry?: () => void;
  onToggleChecklistItem?: (blockId: string, itemId: string) => void;
  onAskFollowUp?: (prompt: string) => void;
  onPreviewImage?: (dataUrl: string) => void;
}

export const MessageItem: React.FC<MessageItemProps> = React.memo(
  ({
    message,
    isLast,
    onRetry,
    onToggleChecklistItem,
    onAskFollowUp,
    onPreviewImage,
  }) => {
    if (message.role === 'user') {
      const images = message.blocks.filter((b): b is ImageBlock => b.type === 'image');
      const text = message.blocks
        .filter((b): b is TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n');

      return (
        <div className="msg-user-wrap">
          {images.length > 0 && (
            <div className="msg-user-images">
              {images.map((img) => (
                <img
                  key={img.id}
                  src={img.dataUrl}
                  alt={img.name || 'image'}
                  className="msg-user-image"
                  onClick={() => onPreviewImage?.(img.dataUrl)}
                />
              ))}
            </div>
          )}
          {text && <div className="msg-user-bubble">{text}</div>}
        </div>
      );
    }

    const hasBlocks = message.blocks.length > 0;

    return (
      <div className="msg-assistant">
        <div className="msg-assistant-head">
          <span className="msg-avatar">
            <Sparkles size={12} />
          </span>
          <span style={{ color: 'var(--text-primary)', fontWeight: 550 }}>Lumen</span>
        </div>

        {!hasBlocks && message.status === 'streaming' && (
          <div style={{ paddingLeft: 2 }}>
            <StreamMarkdown text="" streaming />
          </div>
        )}

        {message.blocks.map((block) => {
          switch (block.type) {
            case 'image':
              return (
                <img
                  key={block.id}
                  src={block.dataUrl}
                  alt={block.name || 'image'}
                  className="msg-user-image"
                  onClick={() => onPreviewImage?.(block.dataUrl)}
                />
              );
            case 'reasoning':
              return <ReasoningPill key={block.id} block={block} />;
            case 'tool_call':
              return <ToolCallPill key={block.id} block={block} />;
            case 'card':
              return (
                <CardRenderer
                  key={block.id}
                  card={block.card}
                  onToggleChecklistItem={
                    onToggleChecklistItem
                      ? (itemId) => onToggleChecklistItem(block.id, itemId)
                      : undefined
                  }
                  onAskFollowUp={onAskFollowUp}
                />
              );
            case 'text':
              return (
                <StreamMarkdown
                  key={block.id}
                  text={block.text}
                  streaming={block.status === 'streaming'}
                />
              );
            case 'error':
              return (
                <div key={block.id} className="inline-banner error">
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <AlertCircle size={15} style={{ marginTop: 2, flexShrink: 0 }} />
                    <div>
                      <div style={{ fontWeight: 550 }}>{block.message}</div>
                      {block.detail && (
                        <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 3 }}>
                          {block.detail}
                        </div>
                      )}
                    </div>
                  </div>
                  {isLast && onRetry && (
                    <button type="button" className="btn btn-danger" onClick={onRetry}>
                      <RotateCcw size={13} />
                      重试
                    </button>
                  )}
                </div>
              );
            case 'cancelled':
              return (
                <div key={block.id} className="inline-banner cancelled">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    <Ban size={13} />
                    <span>{block.message}</span>
                  </div>
                  {isLast && onRetry && (
                    <button type="button" className="btn" onClick={onRetry}>
                      <RotateCcw size={13} />
                      重试
                    </button>
                  )}
                </div>
              );
          }
        })}
      </div>
    );
  }
);

MessageItem.displayName = 'MessageItem';
