import { z } from 'zod';

export type CardType = 'poe2_market_grid';

export const RenderMarketCardInputSchema = z.object({
  resultId: z
    .string()
    .describe('trade_search_market 或 trade_fetch_listings 返回的 result_id'),
  itemIds: z
    .array(z.string())
    .optional()
    .describe('要展示的挂单 id 列表（按推荐顺序）；留空则展示该次查询的全部挂单'),
  title: z.string().optional().describe('可选卡片组标题'),
});

export type RenderMarketCardInput = z.infer<typeof RenderMarketCardInputSchema>;

export interface Poe2ModDetail {
  group: 'enchant' | 'implicit' | 'rune' | 'fractured' | 'explicit' | 'crafted' | 'desecrated';
  text: string;
  tiers?: string[];
  names?: string[];
}

export interface Poe2MarketMetrics {
  totalDPS?: number;
  pDPS?: number;
  eDPS?: number;
  cDPS?: number;
  aps?: number;
  critChance?: number;
  blockChance?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  ward?: number;
  total_ele_res?: number;
  fire_res?: number;
  cold_res?: number;
  lightning_res?: number;
  chaos_res?: number;
  prefixes?: number;
  suffixes?: number;
}

export interface Poe2MarketItem {
  id: string | null;
  name: string;
  type_line: string;
  rarity: string | null;
  ilvl: number | null;
  quality?: number | null;
  icon: string | null;
  corrupted: boolean;
  sanctified?: boolean;
  duplicated?: boolean;
  split?: boolean;
  identified: boolean;
  rune_sockets: number;
  price: {
    type: string | null;
    amount: number | null;
    currency: string | null;
    text: string;
  };
  seller: {
    account: string | null;
    online: boolean;
    status: string | null;
    method: string | null;
    indexed: string | null;
    gold_fee?: number;
    stash?: { name?: string; x?: number; y?: number };
  };
  hideout_token?: string;
  whisper_token?: string;
  whisper?: string;
  note?: string;
  properties?: string[];
  requirements?: string[];
  granted_skills?: string[];
  socketed_items?: string[];
  flavour_text?: string[];
  mods?: Record<string, string[]>;
  mod_details?: Poe2ModDetail[];
  metrics?: Poe2MarketMetrics;
}

export interface Poe2MarketGridPayload {
  league: string;
  queryId: string | null;
  total: number;
  fetchedCount: number;
  fetchedAt: string | null;
  marketUrl: string | null;
  priceSummary: Record<string, { count: number; min: number; median: number; max: number }>;
  items: Poe2MarketItem[];
}

export interface NormalizedCard {
  cardType: 'poe2_market_grid';
  title?: string;
  payload: Poe2MarketGridPayload;
}

export function summarizeCardForContext(card: NormalizedCard): string {
  if (card.cardType !== 'poe2_market_grid') return '';
  const top = card.payload.items
    .slice(0, 5)
    .map((it) => `${it.name || it.type_line}(${it.price.text})`)
    .join('、');
  return `[已展示国服市集挂单卡片：${card.payload.league} 共 ${card.payload.total} 件] ${top}`;
}
