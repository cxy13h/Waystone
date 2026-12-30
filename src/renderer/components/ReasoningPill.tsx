import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Sparkles } from 'lucide-react';
import type { ReasoningBlock } from '../../shared/types';
import { formatDuration } from '../../shared/utils';

interface ReasoningPillProps {
  block: ReasoningBlock;
  defaultOpen?: boolean;
}

export const ReasoningPill: React.FC<ReasoningPillProps> = React.memo(
  ({ block, defaultOpen = false }) => {
    const [expanded, setExpanded] = useState(defaultOpen);
    const elapsed =
      block.endedAt !== undefined ? formatDuration(block.endedAt - block.startedAt) : null;

    return (
      <div className="collapse-pill">
        <button
          type="button"
          className="collapse-pill-btn"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {block.status === 'streaming' ? (
            <Loader2 size={13} className="spin-slow" style={{ color: 'var(--accent-2)' }} />
          ) : (
            <Sparkles size={13} style={{ color: 'var(--accent-2)' }} />
          )}
          <span>{block.status === 'streaming' ? '正在思考…' : '思考过程'}</span>
          <span className="collapse-pill-meta">
            {elapsed && <span>{elapsed}</span>}
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
        </button>

        {expanded && (
          <div className="collapse-pill-body">
            <div
              style={{
                fontSize: 12,
                lineHeight: 1.65,
                color: 'var(--text-secondary)',
                whiteSpace: 'pre-wrap',
                maxHeight: 240,
                overflowY: 'auto',
              }}
            >
              {block.text}
            </div>
          </div>
        )}
      </div>
    );
  }
);

ReasoningPill.displayName = 'ReasoningPill';
