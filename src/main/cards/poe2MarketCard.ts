import {
  Poe2MarketCardInputSchema,
  type Poe2MarketGridPayload,
  type Poe2MarketItem,
} from '../../shared/card-schemas';
import type { CardTemplate } from './types';

const MARKET_TOOL_NAMES = ['trade_search_market', 'trade_fetch_listings'] as const;

interface SearchMeta {
  league: string;
  queryId: string | null;
  total: number;
  fetchedAt: string | null;
  marketUrl: string | null;
}

interface ParsedMarketRecord {
  meta: SearchMeta;
  sourceTool: string;
  items: Poe2MarketItem[];
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function computePriceSummary(
  items: Poe2MarketItem[]
): Record<string, { count: number; min: number; median: number; max: number }> {
  const buckets = new Map<string, number[]>();
  for (const entry of items) {
    const amt = entry.price?.amount;
    const curr = entry.price?.currency;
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

function parseMarketRecord(toolName: string, output: unknown): ParsedMarketRecord | null {
  const obj = asRecord(output);
  if (!obj || obj.ok !== true || !Array.isArray(obj.items)) return null;

  const items = obj.items.filter(
    (it): it is Poe2MarketItem => Boolean(it && typeof it === 'object' && !Array.isArray(it))
  );
  const queryId = typeof obj.query_id === 'string' && obj.query_id.trim() ? obj.query_id.trim() : null;
  const league = typeof obj.league === 'string' && obj.league.trim() ? obj.league.trim() : '未知赛季';
  const total = typeof obj.total === 'number' ? obj.total : items.length;
  const fetchedAt = typeof obj.fetched_at === 'string' ? obj.fetched_at : null;
  const marketUrl = typeof obj.market_url === 'string' ? obj.market_url : null;

  return {
    sourceTool: toolName,
    meta: { league, queryId, total, fetchedAt, marketUrl },
    items,
  };
}

/**
 * Concrete CardTemplate for PoE2 CN market listings.
 * Resolves full raw item objects directly from the conversation's persisted tool outputs
 * by real `queryId` / `itemIds` — no synthetic `resultId`, no duplicate LLM output tokens.
 */
export const poe2MarketCardTemplate: CardTemplate = {
  cardType: 'poe2_market_grid',
  description:
    '渲染国服市集挂单列表卡片。无需手抄商品 JSON，只需传入真实 queryId 和/或 itemIds，模板会自动从当前对话已有的市集查询结果中提取完整商品明细与交互按钮。',
  payloadSpec:
    '{ queryId?: string, itemIds?: string[], title?: string } — itemIds 按推荐顺序挑选挂单；均留空时渲染最近一次市集查询的全部挂单。',
  inputSchema: Poe2MarketCardInputSchema,
  resolve: (rawInput, ctx) => {
    const parsed = Poe2MarketCardInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('；'),
      };
    }

    const input = parsed.data;
    const targetQueryId = input.queryId?.trim() || null;
    const requestedIds = Array.isArray(input.itemIds)
      ? Array.from(new Set(input.itemIds.map((id) => id.trim()).filter(Boolean)))
      : [];

    // Records arrive newest-first so re-fetched listings win with fresher data/tokens
    const rawRecords = ctx.getToolOutputs(MARKET_TOOL_NAMES);
    const records: ParsedMarketRecord[] = [];
    for (const r of rawRecords) {
      const parsedRec = parseMarketRecord(r.toolName, r.output);
      if (parsedRec) records.push(parsedRec);
    }

    if (records.length === 0) {
      return { ok: false, error: '当前对话中未找到可用的市集查询结果' };
    }

    // Merge metadata per query_id so pagination fetches inherit original `total` from search
    const metaByQueryId = new Map<string, SearchMeta>();
    for (const rec of records) {
      const qid = rec.meta.queryId;
      if (!qid) continue;
      const existing = metaByQueryId.get(qid);
      if (!existing) {
        metaByQueryId.set(qid, { ...rec.meta });
      } else {
        if (rec.sourceTool === 'trade_search_market' && rec.meta.total > existing.total) {
          existing.total = rec.meta.total;
        }
        if (!existing.marketUrl && rec.meta.marketUrl) existing.marketUrl = rec.meta.marketUrl;
        if (existing.league === '未知赛季' && rec.meta.league !== '未知赛季') {
          existing.league = rec.meta.league;
        }
      }
    }

    const scopedRecords = targetQueryId
      ? records.filter((rec) => rec.meta.queryId === targetQueryId)
      : records;

    if (targetQueryId && scopedRecords.length === 0) {
      return {
        ok: false,
        error: `当前对话中未找到 queryId='${targetQueryId}' 对应的市集查询结果`,
      };
    }

    let pickedItems: Poe2MarketItem[] = [];
    let missingIds: string[] = [];
    let cardMeta: SearchMeta;

    if (requestedIds.length > 0) {
      const byId = new Map<string, { item: Poe2MarketItem; meta: SearchMeta }>();
      for (const rec of scopedRecords) {
        const mergedMeta = (rec.meta.queryId && metaByQueryId.get(rec.meta.queryId)) || rec.meta;
        for (const item of rec.items) {
          if (item.id && !byId.has(item.id)) {
            byId.set(item.id, { item, meta: mergedMeta });
          }
        }
      }

      const matchedMetas: SearchMeta[] = [];
      for (const id of requestedIds) {
        const hit = byId.get(id);
        if (hit) {
          pickedItems.push(structuredClone(hit.item));
          matchedMetas.push(hit.meta);
        } else {
          missingIds.push(id);
        }
      }

      if (pickedItems.length === 0) {
        return {
          ok: false,
          error: targetQueryId
            ? `queryId='${targetQueryId}' 中未匹配到指定的 itemIds`
            : '当前对话历史中未匹配到指定的 itemIds',
        };
      }

      const uniqueQueryIds = new Set(matchedMetas.map((m) => m.queryId).filter(Boolean));
      if (uniqueQueryIds.size === 1) {
        const sole = matchedMetas[0];
        cardMeta = { ...sole };
      } else {
        cardMeta = {
          league: matchedMetas[0].league,
          queryId: null,
          total: pickedItems.length,
          fetchedAt: matchedMetas[0].fetchedAt,
          marketUrl: null,
        };
      }
    } else {
      const latestWithItems = scopedRecords.find((rec) => rec.items.length > 0);
      if (!latestWithItems) {
        return { ok: false, error: '匹配的市集查询结果为空，无挂单可展示' };
      }
      pickedItems = latestWithItems.items.map((item) => structuredClone(item));
      const merged =
        (latestWithItems.meta.queryId && metaByQueryId.get(latestWithItems.meta.queryId)) ||
        latestWithItems.meta;
      cardMeta = { ...merged };
    }

    const payload: Poe2MarketGridPayload = {
      league: cardMeta.league,
      queryId: cardMeta.queryId,
      total: cardMeta.total,
      fetchedCount: pickedItems.length,
      fetchedAt: cardMeta.fetchedAt,
      marketUrl: cardMeta.marketUrl,
      priceSummary: computePriceSummary(pickedItems),
      items: pickedItems,
    };

    const summary: Record<string, unknown> = {
      cardType: 'poe2_market_grid',
      renderedCount: pickedItems.length,
      league: payload.league,
      queryId: payload.queryId,
      total: payload.total,
    };
    if (missingIds.length > 0) {
      summary.missingIds = missingIds;
    }

    return {
      ok: true,
      card: {
        cardType: 'poe2_market_grid',
        title: input.title?.trim() || payload.league,
        payload,
      },
      summary,
    };
  },
};
