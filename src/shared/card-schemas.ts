import { z } from 'zod';

export type CardType = 'poe2_market_grid';

export const Poe2MarketCardInputSchema = z.object({
  queryId: z
    .string()
    .optional()
    .describe('可选，指定来源查询的 query_id；留空时跨当前会话所有市集结果查找（均留空则取最近一次查询）'),
  itemIds: z
    .array(z.string())
    .optional()
    .describe('可选，按推荐顺序精选的挂单 id 列表；留空则展示对应 queryId 或最近一次查询的全部已拉取挂单'),
  title: z.string().optional().describe('可选卡片组标题'),
});

export type Poe2MarketCardInput = z.infer<typeof Poe2MarketCardInputSchema>;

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
