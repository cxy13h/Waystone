import React, { useMemo, useState } from 'react';
import { Columns3, Sparkles } from 'lucide-react';
import type { ComparisonTablePayload } from '../../../shared/card-schemas';
import { CardFrame } from './CardFrame';

interface ComparisonTableCardProps {
  title?: string;
  subtitle?: string;
  payload: ComparisonTablePayload;
}

export const ComparisonTableCard: React.FC<ComparisonTableCardProps> = React.memo(
  ({ title, subtitle, payload }) => {
    const [onlyDiff, setOnlyDiff] = useState(false);

    const rowsWithMeta = useMemo(() => {
      return payload.rows.map((row) => {
        const normalized = new Set(row.values.map((v) => v.trim().toLowerCase()));
        return {
          ...row,
          isDiff: normalized.size > 1,
        };
      });
    }, [payload.rows]);

    const visibleRows = onlyDiff ? rowsWithMeta.filter((r) => r.isDiff) : rowsWithMeta;
    const diffCount = rowsWithMeta.filter((r) => r.isDiff).length;

    return (
      <CardFrame
        kicker="对比清单"
        kickerIcon={<Columns3 size={12} />}
        title={title}
        subtitle={subtitle}
        headerRight={
          <button
            type="button"
            className={`filter-toggle ${onlyDiff ? 'active' : ''}`}
            onClick={() => setOnlyDiff((v) => !v)}
          >
            <span>仅看差异项</span>
            <span style={{ fontFamily: 'var(--font-mono)', opacity: 0.8 }}>{diffCount}</span>
          </button>
        }
      >
        <div className="cmp-table-wrap">
          <table className="cmp-table">
            <thead>
              <tr>
                <th style={{ minWidth: 110 }}>对比维度</th>
                {payload.columns.map((col) => (
                  <th key={col.key}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>{col.label}</span>
                      {col.badge && (
                        <span
                          className="tag-chip"
                          style={{
                            color: 'var(--accent)',
                            background: 'var(--accent-soft)',
                          }}
                        >
                          {col.badge}
                        </span>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={payload.columns.length + 1}
                    style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '18px 12px' }}
                  >
                    所有对比维度取值相同
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, rIdx) => (
                  <tr key={`${row.label}-${rIdx}`} className={row.isDiff ? 'diff-row' : ''}>
                    <td>
                      <div>{row.label}</div>
                      {row.note && (
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                          {row.note}
                        </div>
                      )}
                    </td>
                    {payload.columns.map((col, cIdx) => {
                      const isBest = row.bestIndex === cIdx;
                      return (
                        <td key={col.key} className={isBest ? 'best' : ''}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <span>{row.values[cIdx] ?? '—'}</span>
                            {isBest && <Sparkles size={11} style={{ color: 'var(--success)' }} />}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </CardFrame>
    );
  }
);

ComparisonTableCard.displayName = 'ComparisonTableCard';
