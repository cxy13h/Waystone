import type { z } from 'zod';
import type { NormalizedCard, Poe2MarketGridPayload } from '../../shared/card-schemas';

export interface CardRenderContext {
  marketSnapshots: Map<string, Poe2MarketGridPayload>;
}

export interface CardResolveResult {
  ok: boolean;
  card?: NormalizedCard;
  summary?: Record<string, unknown>;
  error?: string;
}

export interface CardTemplate {
  cardType: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  resolve: (input: unknown, ctx: CardRenderContext) => CardResolveResult;
}
