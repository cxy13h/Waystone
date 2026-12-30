import { tool } from 'ai';
import { z } from 'zod';
import type { CardBlock } from '../../shared/types';
import { uid } from '../../shared/utils';
import { poe2MarketCardTemplate } from './poe2MarketCard';
import type { CardRenderContext, CardTemplate } from './types';

/**
 * Central registry of concrete CardTemplate implementations.
 * `render_card` itself is an abstract dispatcher keyed by `cardType`;
 * adding a new card type only requires implementing CardTemplate and appending it here.
 */
const CARD_TEMPLATES: readonly CardTemplate[] = [poe2MarketCardTemplate];

export function buildRenderCardTool(
  ctx: CardRenderContext,
  onCardReady: (toolCallId: string, block: CardBlock) => void
) {
  const byType = new Map(CARD_TEMPLATES.map((t) => [t.cardType, t]));
  const types = CARD_TEMPLATES.map((t) => t.cardType) as [string, ...string[]];
  const catalogDesc = CARD_TEMPLATES.map((t) =>
    t.payloadSpec ? `- ${t.cardType}: ${t.description}\n  payload: ${t.payloadSpec}` : `- ${t.cardType}: ${t.description}`
  ).join('\n');

  return tool({
    description: `渲染结构化界面卡片（抽象调度工具，按 cardType 分发给对应卡片模板）。可用 cardType：\n${catalogDesc}`,
    inputSchema: z.object({
      cardType: z.enum(types).describe('目标卡片类型'),
      payload: z.record(z.string(), z.unknown()).describe('对应卡片类型的参数对象'),
    }),
    execute: async (input, options) => {
      const tpl = byType.get(input.cardType);
      if (!tpl) {
        return { ok: false, error: `未知卡片类型: ${input.cardType}` };
      }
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
