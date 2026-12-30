import type { z } from 'zod';
import type { NormalizedCard } from '../../shared/card-schemas';

export interface ToolOutputRecord {
  toolCallId: string;
  toolName: string;
  status: 'running' | 'success' | 'error' | 'cancelled';
  output: unknown;
  createdAt: number;
}

/**
 * Generic read-only context passed to every CardTemplate.
 * Contains no business-specific state so render_card stays abstract and extensible.
 */
export interface CardRenderContext {
  /** Returns settled tool outputs from the current conversation, newest first. */
  getToolOutputs: (toolNames?: readonly string[]) => ToolOutputRecord[];
}

export interface CardResolveResult {
  ok: boolean;
  card?: NormalizedCard;
  summary?: Record<string, unknown>;
  error?: string;
}

export interface CardTemplate {
  readonly cardType: string;
  readonly description: string;
  /** Concise payload shape specification exposed in render_card's tool description. */
  readonly payloadSpec?: string;
  readonly inputSchema: z.ZodTypeAny;
  resolve: (input: unknown, ctx: CardRenderContext) => CardResolveResult;
}
