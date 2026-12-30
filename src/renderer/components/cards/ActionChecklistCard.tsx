import React from 'react';
import { Check, ListChecks } from 'lucide-react';
import type { ActionChecklistPayload } from '../../../shared/card-schemas';
import { CardFrame } from './CardFrame';

const PRIORITY_LABEL = {
  high: '高',
  medium: '中',
  low: '低',
} as const;

interface ActionChecklistCardProps {
  title?: string;
  subtitle?: string;
  payload: ActionChecklistPayload;
  onToggleItem?: (itemId: string) => void;
}

export const ActionChecklistCard: React.FC<ActionChecklistCardProps> = React.memo(
  ({ title, subtitle, payload, onToggleItem }) => {
    const total = payload.items.length;
    const done = payload.items.filter((i) => i.checked).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    return (
      <CardFrame
        kicker="行动清单"
        kickerIcon={<ListChecks size={12} />}
        title={title}
        subtitle={subtitle}
        headerRight={
          <span className="tag-chip" style={{ fontFamily: 'var(--font-mono)' }}>
            {done} / {total} ({pct}%)
          </span>
        }
      >
        <div className="chk-progress">
          <div className="chk-progress-fill" style={{ width: `${pct}%` }} />
        </div>

        <div className="chk-list">
          {payload.items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`chk-item ${item.checked ? 'checked' : ''}`}
              onClick={() => onToggleItem?.(item.id)}
            >
              <span className="chk-box">{item.checked && <Check size={12} strokeWidth={3} />}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <span className="chk-text" style={{ fontSize: 13, lineHeight: 1.45 }}>
                    {item.text}
                  </span>
                  {item.priority && (
                    <span className={`priority-badge priority-${item.priority}`}>
                      {PRIORITY_LABEL[item.priority]}
                    </span>
                  )}
                  {item.group && <span className="tag-chip">{item.group}</span>}
                </div>
                {item.note && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                    {item.note}
                  </div>
                )}
              </span>
            </button>
          ))}
        </div>
      </CardFrame>
    );
  }
);

ActionChecklistCard.displayName = 'ActionChecklistCard';
