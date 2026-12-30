import React from 'react';
import { Layers } from 'lucide-react';
import type { FallbackKvPayload } from '../../../shared/card-schemas';
import { CardFrame } from './CardFrame';

interface FallbackKvCardProps {
  title?: string;
  subtitle?: string;
  payload: FallbackKvPayload;
}

export const FallbackKvCard: React.FC<FallbackKvCardProps> = React.memo(
  ({ title, subtitle, payload }) => {
    return (
      <CardFrame
        kicker="结构化摘要"
        kickerIcon={<Layers size={12} />}
        title={title}
        subtitle={subtitle ?? payload.reason}
      >
        <div className="game-stat-list">
          {payload.entries.map((entry, idx) => (
            <div
              key={`${entry.key}-${idx}`}
              className="game-stat-row"
              style={{ alignItems: 'flex-start', gap: 12, padding: '6px 9px' }}
            >
              <span
                style={{
                  color: 'var(--text-muted)',
                  fontFamily: 'var(--font-mono)',
                  flexShrink: 0,
                }}
              >
                {entry.key}
              </span>
              <span
                style={{
                  color: 'var(--text-primary)',
                  textAlign: 'right',
                  wordBreak: 'break-word',
                }}
              >
                {entry.value}
              </span>
            </div>
          ))}
        </div>
      </CardFrame>
    );
  }
);

FallbackKvCard.displayName = 'FallbackKvCard';
