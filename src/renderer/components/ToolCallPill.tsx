import React, { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Wrench,
} from 'lucide-react';
import type { ToolCallBlock } from '../../shared/types';
import { formatDuration, safeStringify } from '../../shared/utils';

interface ToolCallPillProps {
  block: ToolCallBlock;
}

function JsonBox({ title, data }: { title: string; data: unknown }) {
  const [copied, setCopied] = useState(false);
  const { text } = safeStringify(data);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div>
      <div className="json-section-head">
        <span>{title}</span>
        <button type="button" className="mini-link-btn" onClick={handleCopy}>
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className="json-pre">{text}</pre>
    </div>
  );
}

export const ToolCallPill: React.FC<ToolCallPillProps> = React.memo(({ block }) => {
  const [expanded, setExpanded] = useState(false);

  const elapsed =
    block.endedAt !== undefined ? formatDuration(block.endedAt - block.startedAt) : null;

  const icon = (() => {
    if (block.status === 'running') {
      return <Loader2 size={13} className="spin-slow" style={{ color: 'var(--accent)' }} />;
    }
    if (block.status === 'success') {
      return <CheckCircle2 size={13} style={{ color: 'var(--success)' }} />;
    }
    if (block.status === 'error') {
      return <AlertTriangle size={13} style={{ color: 'var(--danger)' }} />;
    }
    return <Ban size={13} style={{ color: 'var(--text-muted)' }} />;
  })();

  const hasDetails =
    block.input !== undefined || block.output !== undefined || Boolean(block.errorText);

  return (
    <div className={`collapse-pill ${block.status === 'error' ? 'error' : ''}`}>
      <button
        type="button"
        className="collapse-pill-btn"
        onClick={() => hasDetails && setExpanded((prev) => !prev)}
        disabled={!hasDetails}
      >
        {icon}
        <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{block.label}</span>
        <span style={{ color: 'var(--text-muted)', fontSize: 11, fontFamily: 'var(--font-mono)' }}>
          {block.toolName}
        </span>
        <span className="collapse-pill-meta">
          {elapsed && <span>{elapsed}</span>}
          {hasDetails && (expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />)}
        </span>
      </button>

      {expanded && hasDetails && (
        <div className="collapse-pill-body">
          {block.input !== undefined && <JsonBox title="调用参数 (Input)" data={block.input} />}
          {block.output !== undefined && <JsonBox title="返回结果 (Output)" data={block.output} />}
          {block.errorText && (
            <div>
              <div className="json-section-head">
                <span style={{ color: 'var(--danger)' }}>
                  <Wrench size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
                  错误信息
                </span>
              </div>
              <pre className="json-pre" style={{ color: '#991b1b' }}>
                {block.errorText}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

ToolCallPill.displayName = 'ToolCallPill';
