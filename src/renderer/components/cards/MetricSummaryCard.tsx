import React from 'react';
import { BarChart3, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import type { MetricSummaryPayload } from '../../../shared/card-schemas';
import { CardFrame } from './CardFrame';

interface MetricSummaryCardProps {
  title?: string;
  subtitle?: string;
  payload: MetricSummaryPayload;
}

export const MetricSummaryCard: React.FC<MetricSummaryCardProps> = React.memo(
  ({ title, subtitle, payload }) => {
    return (
      <CardFrame
        kicker="指标概览"
        kickerIcon={<BarChart3 size={12} />}
        title={title}
        subtitle={subtitle}
        headerRight={
          payload.source ? <span className="tag-chip">{payload.source}</span> : undefined
        }
      >
        <div className="metric-grid">
          {payload.metrics.map((metric, idx) => {
            const trend = metric.trend ?? 'neutral';
            return (
              <div key={`${metric.label}-${idx}`} className="metric-tile">
                <span className="metric-label">{metric.label}</span>
                <span className="metric-value">{metric.value}</span>
                {metric.delta && (
                  <span className={`metric-delta ${trend}`}>
                    {trend === 'up' && <TrendingUp size={11} />}
                    {trend === 'down' && <TrendingDown size={11} />}
                    {trend === 'neutral' && <Minus size={11} />}
                    <span>{metric.delta}</span>
                  </span>
                )}
                {metric.note && (
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                    {metric.note}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </CardFrame>
    );
  }
);

MetricSummaryCard.displayName = 'MetricSummaryCard';
