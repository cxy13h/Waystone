import React from 'react';
import type { NormalizedCard } from '../../../shared/card-schemas';
import { ActionChecklistCard } from './ActionChecklistCard';
import { ComparisonTableCard } from './ComparisonTableCard';
import { FallbackKvCard } from './FallbackKvCard';
import { GameItemGridCard } from './GameItemGridCard';
import { MetricSummaryCard } from './MetricSummaryCard';

interface CardRendererProps {
  card: NormalizedCard;
  onToggleChecklistItem?: (itemId: string) => void;
  onAskFollowUp?: (prompt: string) => void;
}

export const CardRenderer: React.FC<CardRendererProps> = React.memo(
  ({ card, onToggleChecklistItem, onAskFollowUp }) => {
    switch (card.cardType) {
      case 'game_item_grid':
        return (
          <GameItemGridCard
            title={card.title}
            subtitle={card.subtitle}
            payload={card.payload}
            onAskItem={onAskFollowUp}
          />
        );
      case 'comparison_table':
        return (
          <ComparisonTableCard
            title={card.title}
            subtitle={card.subtitle}
            payload={card.payload}
          />
        );
      case 'action_checklist':
        return (
          <ActionChecklistCard
            title={card.title}
            subtitle={card.subtitle}
            payload={card.payload}
            onToggleItem={onToggleChecklistItem}
          />
        );
      case 'metric_summary':
        return (
          <MetricSummaryCard
            title={card.title}
            subtitle={card.subtitle}
            payload={card.payload}
          />
        );
      case 'fallback_kv':
        return (
          <FallbackKvCard
            title={card.title}
            subtitle={card.subtitle}
            payload={card.payload}
          />
        );
    }
  }
);

CardRenderer.displayName = 'CardRenderer';
