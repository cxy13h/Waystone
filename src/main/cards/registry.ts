import { tool } from 'ai';
import { z } from 'zod';
import type { CardBlock } from '../../shared/types';
import { uid } from '../../shared/utils';
import { poe2MarketCardTemplate } from './poe2MarketCard';
import type { CardRenderContext, CardTemplate } from './types';

/**
 * Central self-describing card template registry.
 * Adding a new card type only requires appending a CardTemplate here —
 * zero changes needed in the System Prompt or AgentEngine.
 */
const CARD_TEMPLATES: readonly CardTemplate[] = [poe2MarketCardTemplate];

export function buildRenderCardTool(
  ctx: CardRenderContext,
  onCardReady: (toolCallId: string, block: CardBlock) => void
) {
  if (CARD_TEMPLATES.length === 1) {
    const tpl = CARD_TEMPLATES[0];
    return tool({
      description: tpl.description,
      inputSchema: tpl.inputSchema as z.ZodType<Record<string, unknown>>,
      execute: async (input, options) => {
        const res = tpl.resolve(input, ctx);
        if (!res.ok || !res.card) {
          return { ok: false, error: res.error ?? '卡片渲染失败' };
        }
        onCardReady(options.toolCallId, {
          id: uid('card'),
          type: 'card',
          toolCallId: options.toolCallId,
          card: res.card,
          createdAt: Date.now(),
        });
        return { ok: true, ...(res.summary ?? {}) };
      },
    });
  }

  // Multi-template dynamic dispatch when additional templates are registered
  const byType = new Map(CARD_TEMPLATES.map((t) => [t.cardType, t]));
  const types = CARD_TEMPLATES.map((t) => t.cardType) as [string, ...string[]];
  const catalogDesc = CARD_TEMPLATES.map((t) => `- ${t.cardType}: ${t.description}`).join('\n');

  return tool({
    description: `渲染结构化界面卡片。可用 cardType：\n${catalogDesc}`,
    inputSchema: z.object({
      cardType: z.enum(types),
      payload: z.record(z.string(), z.unknown()),
    }),
    execute: async (input, options) => {
      const tpl = byType.get(input.cardType);
      if (!tpl) return { ok: false, error: `未知卡片类型: ${input.cardType}` };
      const res = tpl.resolve(input.payload, ctx);
      if (!res.ok || !res.card) {
        return { ok: false, error: res.error ?? '卡片渲染失败' };
      }
      onCardReady(options.toolCallId, {
        id: uid('card'),
        type: 'card',
        toolCallId: options.toolCallId,
        card: res.card,
        createdAt: Date.now(),
      });
      return { ok: true, ...(res.summary ?? {}) };
    },
  });
}
