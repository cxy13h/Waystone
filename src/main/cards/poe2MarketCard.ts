import {
  RenderMarketCardInputSchema,
  type Poe2MarketGridPayload,
} from '../../shared/card-schemas';
import type { CardTemplate } from './types';

export const poe2MarketCardTemplate: CardTemplate = {
  cardType: 'poe2_market_grid',
  description:
    '渲染国服市集挂单列表卡片，传入对应查询返回的 resultId（可选 itemIds 精选并按顺序排列，留空展示全部）。卡片已包含名称、底材、价格、手续费、关键数值面板、词缀明细、仓库信息与快捷交互按钮。',
  inputSchema: RenderMarketCardInputSchema,
  resolve: (rawInput, ctx) => {
    const parsed = RenderMarketCardInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues.map((i) => i.message).join('；') };
    }
    const input = parsed.data;
    const snapshot = ctx.marketSnapshots.get(input.resultId);
    if (!snapshot) {
      return { ok: false, error: `未找到 resultId='${input.resultId}' 对应的查询结果` };
    }

    let items = snapshot.items;
    if (Array.isArray(input.itemIds) && input.itemIds.length > 0) {
      const byId = new Map(
        snapshot.items
          .filter((it): it is typeof it & { id: string } => Boolean(it.id))
          .map((it) => [it.id, it])
      );
      const picked = input.itemIds
        .map((id) => byId.get(id))
        .filter((it): it is NonNullable<typeof it> => Boolean(it));
      if (picked.length === 0) {
        return { ok: false, error: '提供的 itemIds 未匹配到任何挂单' };
      }
      items = picked;
    }

    const payload: Poe2MarketGridPayload = {
      ...snapshot,
      fetchedCount: items.length,
      items,
    };

    return {
      ok: true,
      card: {
        cardType: 'poe2_market_grid',
        title: input.title?.trim() || snapshot.league,
        payload,
      },
      summary: {
        cardType: 'poe2_market_grid',
        renderedCount: items.length,
        league: snapshot.league,
        total: snapshot.total,
        displayedFields: [
          '名称',
          '底材',
          '稀有度与状态',
          '价格与手续费',
          'DPS/防御/抗性/前后缀空位',
          '完整词缀与阶位',
          '卖家/仓库/快捷操作按钮',
        ],
      },
    };
  },
};
