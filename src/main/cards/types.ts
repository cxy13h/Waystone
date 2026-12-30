import type { z } from 'zod';
import type { NormalizedCard } from '../../shared/card-schemas';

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
  resolve: (input: unknown) => CardResolveResult;
}
