import { z } from 'zod';

export type CardType = 'poe2_market_grid';

export const Poe2ModDetailSchema = z.object({
  group: z.enum(['enchant', 'implicit', 'rune', 'fractured', 'explicit', 'crafted', 'desecrated']),
  text: z.string(),
  tiers: z.array(z.string()).optional(),
  names: z.array(z.string()).optional(),
});

export const Poe2MarketMetricsSchema = z.object({
  totalDPS: z.number().optional(),
  pDPS: z.number().optional(),
  eDPS: z.number().optional(),
  cDPS: z.number().optional(),
  aps: z.number().optional(),
  critChance: z.number().optional(),
  blockChance: z.number().optional(),
  armour: z.number().optional(),
  evasion: z.number().optional(),
  energyShield: z.number().optional(),
  ward: z.number().optional(),
  total_ele_res: z.number().optional(),
  fire_res: z.number().optional(),
  cold_res: z.number().optional(),
  lightning_res: z.number().optional(),
  chaos_res: z.number().optional(),
  prefixes: z.number().optional(),
  suffixes: z.number().optional(),
});

export const Poe2PriceSummaryEntrySchema = z.object({
  count: z.number(),
  min: z.number(),
  median: z.number(),
  max: z.number(),
});

export const Poe2MarketItemInputSchema = z.object({
  id: z.string().nullable().optional(),
  name: z.string().optional(),
  type_line: z.string().describe('装备底材或类型行名称'),
  rarity: z.string().nullable().optional(),
  ilvl: z.number().nullable().optional(),
  quality: z.number().nullable().optional(),
  icon: z.string().nullable().optional(),
  corrupted: z.boolean().optional(),
  sanctified: z.boolean().optional(),
  duplicated: z.boolean().optional(),
  split: z.boolean().optional(),
  identified: z.boolean().optional(),
  rune_sockets: z.number().optional(),
  price: z
    .object({
      type: z.string().nullable().optional(),
      amount: z.number().nullable().optional(),
      currency: z.string().nullable().optional(),
      text: z.string().optional(),
    })
    .optional(),
  seller: z
    .object({
      account: z.string().nullable().optional(),
      online: z.boolean().optional(),
      status: z.string().nullable().optional(),
      method: z.string().nullable().optional(),
      indexed: z.string().nullable().optional(),
      gold_fee: z.number().optional(),
      stash: z
        .object({
          name: z.string().optional(),
          x: z.number().optional(),
          y: z.number().optional(),
        })
        .optional(),
    })
    .optional(),
  hideout_token: z.string().optional(),
  whisper_token: z.string().optional(),
  whisper: z.string().optional(),
  note: z.string().optional(),
  properties: z.array(z.string()).optional(),
  requirements: z.array(z.string()).optional(),
  granted_skills: z.array(z.string()).optional(),
  socketed_items: z.array(z.string()).optional(),
  flavour_text: z.array(z.string()).optional(),
  mods: z.record(z.string(), z.array(z.string())).optional(),
  mod_details: z.array(Poe2ModDetailSchema).optional(),
  metrics: Poe2MarketMetricsSchema.optional(),
});

export const Poe2MarketCardInputSchema = z.object({
  title: z.string().optional().describe('可选卡片组标题，默认使用赛季名'),
  league: z.string().describe('赛季名称，例如 瓦尔克拉斯征服者'),
  queryId: z.string().nullable().optional().describe('可选，来源市集查询 ID（用于刷新交互凭证）'),
  total: z.number().optional().describe('可选，市集总匹配件数；缺省为 items.length'),
  fetchedAt: z.string().nullable().optional().describe('可选，数据获取时间'),
  marketUrl: z.string().nullable().optional().describe('可选，国服市集网页直达链接'),
  priceSummary: z
    .record(z.string(), Poe2PriceSummaryEntrySchema)
    .optional()
    .describe('可选，按币种的价格统计；缺省自动依据 items 计算'),
  items: z.array(Poe2MarketItemInputSchema).min(1).describe('要渲染的完整挂单列表'),
});

export type Poe2MarketCardInput = z.infer<typeof Poe2MarketCardInputSchema>;
export type Poe2ModDetail = z.infer<typeof Poe2ModDetailSchema>;
export type Poe2MarketMetrics = z.infer<typeof Poe2MarketMetricsSchema>;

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
