import {
  Poe2MarketCardInputSchema,
  type Poe2MarketGridPayload,
  type Poe2MarketItem,
} from '../../shared/card-schemas';
import type { CardTemplate } from './types';

function computePriceSummary(
  items: Poe2MarketItem[]
): Record<string, { count: number; min: number; median: number; max: number }> {
  const buckets = new Map<string, number[]>();
  for (const entry of items) {
    const amt = entry.price.amount;
    const curr = entry.price.currency;
    if (typeof amt === 'number' && curr) {
      const arr = buckets.get(curr) ?? [];
      arr.push(amt);
      buckets.set(curr, arr);
    }
  }
  const summary: Record<string, { count: number; min: number; median: number; max: number }> = {};
  for (const [curr, vals] of buckets.entries()) {
    vals.sort((a, b) => a - b);
    const mid = Math.floor(vals.length / 2);
    const median = vals.length % 2 === 1 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
    summary[curr] = {
      count: vals.length,
      min: vals[0],
      median: Math.round(median * 100) / 100,
      max: vals[vals.length - 1],
    };
  }
  return summary;
}

export const poe2MarketCardTemplate: CardTemplate = {
  cardType: 'poe2_market_grid',
  description:
    '渲染国服市集挂单列表卡片。此工具与其他工具完全解耦，请直接传入要展示的完整挂单数据（league、items 等；可选 title、queryId、total、fetchedAt、marketUrl、priceSummary）。卡片支持名称、底材、稀有度与状态、图标、价格与手续费、DPS/防御/抗性/前后缀空位、完整词缀与阶位、卖家/仓库与快捷交互按钮（有 hideout_token/whisper_token/whisper 时请一并传入）。',
  inputSchema: Poe2MarketCardInputSchema,
  resolve: (rawInput) => {
    const parsed = Poe2MarketCardInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；') };
    }
    const input = parsed.data;

    const items: Poe2MarketItem[] = input.items.map((raw) => {
      const amount = raw.price?.amount ?? null;
      const currency = raw.price?.currency ?? null;
      const priceText =
        raw.price?.text ??
        (typeof amount === 'number' && currency ? `${amount} ${currency}` : '未标价');

      const item: Poe2MarketItem = {
        id: raw.id ?? null,
        name: raw.name ?? '',
        type_line: raw.type_line,
        rarity: raw.rarity ?? null,
        ilvl: raw.ilvl ?? null,
        icon: raw.icon ?? null,
        corrupted: raw.corrupted ?? false,
        identified: raw.identified ?? true,
        rune_sockets: raw.rune_sockets ?? 0,
        price: {
          type: raw.price?.type ?? null,
          amount,
          currency,
          text: priceText,
        },
        seller: {
          account: raw.seller?.account ?? null,
          online: raw.seller?.online ?? false,
          status: raw.seller?.status ?? null,
          method: raw.seller?.method ?? null,
          indexed: raw.seller?.indexed ?? null,
          ...(raw.seller?.gold_fee !== undefined ? { gold_fee: raw.seller.gold_fee } : {}),
          ...(raw.seller?.stash ? { stash: raw.seller.stash } : {}),
        },
      };

      if (raw.quality !== undefined) item.quality = raw.quality;
      if (raw.sanctified !== undefined) item.sanctified = raw.sanctified;
      if (raw.duplicated !== undefined) item.duplicated = raw.duplicated;
      if (raw.split !== undefined) item.split = raw.split;
      if (raw.hideout_token !== undefined) item.hideout_token = raw.hideout_token;
      if (raw.whisper_token !== undefined) item.whisper_token = raw.whisper_token;
      if (raw.whisper !== undefined) item.whisper = raw.whisper;
      if (raw.note !== undefined) item.note = raw.note;
      if (raw.properties?.length) item.properties = raw.properties;
      if (raw.requirements?.length) item.requirements = raw.requirements;
      if (raw.granted_skills?.length) item.granted_skills = raw.granted_skills;
      if (raw.socketed_items?.length) item.socketed_items = raw.socketed_items;
      if (raw.flavour_text?.length) item.flavour_text = raw.flavour_text;
      if (raw.mods && Object.keys(raw.mods).length > 0) item.mods = raw.mods;
      if (raw.mod_details?.length) item.mod_details = raw.mod_details;
      if (raw.metrics && Object.keys(raw.metrics).length > 0) item.metrics = raw.metrics;

      return item;
    });

    const priceSummary =
      input.priceSummary && Object.keys(input.priceSummary).length > 0
        ? input.priceSummary
        : computePriceSummary(items);

    const payload: Poe2MarketGridPayload = {
      league: input.league,
      queryId: input.queryId ?? null,
      total: input.total ?? items.length,
      fetchedCount: items.length,
      fetchedAt: input.fetchedAt ?? null,
      marketUrl: input.marketUrl ?? null,
      priceSummary,
      items,
    };

    return {
      ok: true,
      card: {
        cardType: 'poe2_market_grid',
        title: input.title?.trim() || payload.league,
        payload,
      },
      summary: {
        cardType: 'poe2_market_grid',
        renderedCount: items.length,
        league: payload.league,
        total: payload.total,
      },
    };
  },
};
