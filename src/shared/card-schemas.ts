import { z } from 'zod';
import { uid } from './utils';

export const CARD_TYPES = [
  'game_item_grid',
  'comparison_table',
  'action_checklist',
  'metric_summary',
] as const;

export type KnownCardType = (typeof CARD_TYPES)[number];
export type CardType = KnownCardType | 'fallback_kv';

export const RARITY_LEVELS = [
  'common',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'mythic',
] as const;

export type RarityLevel = (typeof RARITY_LEVELS)[number];

export const GameItemStatSchema = z.object({
  label: z.string().describe('属性名，如 攻击力、暴击率、冷却缩减'),
  value: z.string().describe('属性值，如 +180、+12%'),
  highlight: z.boolean().optional().describe('是否为核心高亮词条'),
});

export const GameItemSchema = z.object({
  id: z.string().optional().describe('物品唯一 ID'),
  name: z.string().describe('物品名称'),
  category: z.string().optional().describe('品类，如 武器、防具、饰品、消耗品'),
  rarity: z.enum(RARITY_LEVELS).optional().describe('稀有度等级'),
  price: z.string().optional().describe('展示价格，如 12,800 金币'),
  imageUrl: z.string().optional().describe('物品图片 URL（仅 https/http，没有可留空）'),
  summary: z.string().optional().describe('一句话效果或定位描述'),
  stats: z.array(GameItemStatSchema).optional().describe('属性词条列表'),
  tags: z.array(z.string()).optional().describe('简短标签，如 高爆发、PVP、毕业装'),
});

export const GameItemGridPayloadSchema = z.object({
  items: z.array(GameItemSchema).min(1).describe('物品卡片数组，建议 1-6 件'),
});

export const ComparisonColumnSchema = z.object({
  key: z.string().describe('列标识，如 a、b、c'),
  label: z.string().describe('对比对象名称'),
  badge: z.string().optional().describe('可选角标，如 推荐、性价比'),
});

export const ComparisonRowSchema = z.object({
  label: z.string().describe('对比维度名称'),
  values: z.array(z.string()).min(1).describe('按 columns 顺序一一对应的数值文本'),
  bestIndex: z.number().int().min(0).optional().describe('该行最优列的 0 基下标'),
  note: z.string().optional().describe('可选简短说明'),
});

export const ComparisonTablePayloadSchema = z.object({
  columns: z.array(ComparisonColumnSchema).min(2).describe('对比对象列'),
  rows: z.array(ComparisonRowSchema).min(1).describe('对比维度行'),
});

export const ChecklistItemSchema = z.object({
  id: z.string().optional().describe('条目唯一 ID'),
  text: z.string().describe('待办或步骤内容'),
  checked: z.boolean().optional().describe('是否已完成'),
  priority: z.enum(['high', 'medium', 'low']).optional().describe('优先级'),
  note: z.string().optional().describe('补充说明'),
  group: z.string().optional().describe('可选分组名'),
});

export const ActionChecklistPayloadSchema = z.object({
  items: z.array(ChecklistItemSchema).min(1).describe('待办/步骤条目列表'),
});

export const MetricItemSchema = z.object({
  label: z.string().describe('指标名称'),
  value: z.string().describe('核心数值文本'),
  delta: z.string().optional().describe('变化量或对比标签，如 +18.4%'),
  trend: z.enum(['up', 'down', 'neutral']).optional().describe('趋势方向'),
  note: z.string().optional().describe('简短解读'),
});

export const MetricSummaryPayloadSchema = z.object({
  source: z.string().optional().describe('数据来源或口径说明'),
  metrics: z.array(MetricItemSchema).min(1).describe('指标卡片列表'),
});

/**
 * Single flat tool input schema for maximum compatibility across OpenAI Chat Completions
 * compatible providers (avoids nested oneOf/anyOf union quirks while keeping strict typing).
 */
export const RenderCardToolInputSchema = z.object({
  cardType: z
    .enum(CARD_TYPES)
    .describe(
      '卡片类型：game_item_grid（游戏物品卡片网格）、comparison_table（参数/方案对比表）、action_checklist（待办/排查清单）、metric_summary（关键指标概览）'
    ),
  title: z.string().optional().describe('卡片主标题'),
  subtitle: z.string().optional().describe('卡片副标题或一句话说明'),
  gameItemGrid: GameItemGridPayloadSchema.optional().describe(
    '当 cardType=game_item_grid 时填写'
  ),
  comparisonTable: ComparisonTablePayloadSchema.optional().describe(
    '当 cardType=comparison_table 时填写'
  ),
  actionChecklist: ActionChecklistPayloadSchema.optional().describe(
    '当 cardType=action_checklist 时填写'
  ),
  metricSummary: MetricSummaryPayloadSchema.optional().describe(
    '当 cardType=metric_summary 时填写'
  ),
});

export type RenderCardToolInput = z.infer<typeof RenderCardToolInputSchema>;
export type GameItem = z.infer<typeof GameItemSchema>;
export type GameItemGridPayload = z.infer<typeof GameItemGridPayloadSchema>;
export type ComparisonTablePayload = z.infer<typeof ComparisonTablePayloadSchema>;
export type ActionChecklistItem = z.infer<typeof ChecklistItemSchema> & { id: string; checked: boolean };
export type ActionChecklistPayload = { items: ActionChecklistItem[] };
export type MetricSummaryPayload = z.infer<typeof MetricSummaryPayloadSchema>;

export interface FallbackKvPayload {
  reason: string;
  entries: Array<{ key: string; value: string }>;
}

export type NormalizedCard =
  | {
      cardType: 'game_item_grid';
      title?: string;
      subtitle?: string;
      payload: GameItemGridPayload;
    }
  | {
      cardType: 'comparison_table';
      title?: string;
      subtitle?: string;
      payload: ComparisonTablePayload;
    }
  | {
      cardType: 'action_checklist';
      title?: string;
      subtitle?: string;
      payload: ActionChecklistPayload;
    }
  | {
      cardType: 'metric_summary';
      title?: string;
      subtitle?: string;
      payload: MetricSummaryPayload;
    }
  | {
      cardType: 'fallback_kv';
      title?: string;
      subtitle?: string;
      payload: FallbackKvPayload;
    };

export const CARD_TYPE_LABELS: Record<CardType, string> = {
  game_item_grid: '游戏物品',
  comparison_table: '对比清单',
  action_checklist: '行动步骤',
  metric_summary: '指标概览',
  fallback_kv: '结构化摘要',
};

function flattenEntries(input: unknown): Array<{ key: string; value: string }> {
  if (!input || typeof input !== 'object') {
    return [{ key: '内容', value: String(input ?? '') }];
  }
  const entries: Array<{ key: string; value: string }> = [];
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    const text =
      typeof v === 'string'
        ? v
        : typeof v === 'number' || typeof v === 'boolean'
          ? String(v)
          : JSON.stringify(v);
    entries.push({ key: k, value: text.length > 260 ? `${text.slice(0, 260)}…` : text });
    if (entries.length >= 16) break;
  }
  return entries.length > 0 ? entries : [{ key: '数据', value: '（空）' }];
}

export function normalizeRenderCardInput(raw: RenderCardToolInput): {
  card: NormalizedCard;
  summary: string;
  usedFallback: boolean;
} {
  const title = raw.title?.trim() || undefined;
  const subtitle = raw.subtitle?.trim() || undefined;

  if (raw.cardType === 'game_item_grid') {
    const parsed = GameItemGridPayloadSchema.safeParse(raw.gameItemGrid);
    if (parsed.success) {
      const items = parsed.data.items.map((item) => ({
        ...item,
        id: item.id || uid('item'),
        rarity: item.rarity ?? 'rare',
      }));
      const names = items.map((i) => i.name).join('、');
      return {
        card: { cardType: 'game_item_grid', title, subtitle, payload: { items } },
        summary: `已展示 ${items.length} 件游戏物品卡片（${names}）`,
        usedFallback: false,
      };
    }
  }

  if (raw.cardType === 'comparison_table') {
    const parsed = ComparisonTablePayloadSchema.safeParse(raw.comparisonTable);
    if (parsed.success) {
      const colCount = parsed.data.columns.length;
      const rows = parsed.data.rows.map((row) => {
        const values = Array.from({ length: colCount }, (_, idx) => row.values[idx] ?? '—');
        const bestIndex =
          row.bestIndex !== undefined && row.bestIndex >= 0 && row.bestIndex < colCount
            ? row.bestIndex
            : undefined;
        return { ...row, values, bestIndex };
      });
      return {
        card: {
          cardType: 'comparison_table',
          title,
          subtitle,
          payload: { columns: parsed.data.columns, rows },
        },
        summary: `已展示 ${colCount} 项对象 × ${rows.length} 条维度的对比表`,
        usedFallback: false,
      };
    }
  }

  if (raw.cardType === 'action_checklist') {
    const parsed = ActionChecklistPayloadSchema.safeParse(raw.actionChecklist);
    if (parsed.success) {
      const items: ActionChecklistItem[] = parsed.data.items.map((item) => ({
        ...item,
        id: item.id || uid('chk'),
        checked: Boolean(item.checked),
      }));
      return {
        card: { cardType: 'action_checklist', title, subtitle, payload: { items } },
        summary: `已展示包含 ${items.length} 项的行动清单`,
        usedFallback: false,
      };
    }
  }

  if (raw.cardType === 'metric_summary') {
    const parsed = MetricSummaryPayloadSchema.safeParse(raw.metricSummary);
    if (parsed.success) {
      return {
        card: { cardType: 'metric_summary', title, subtitle, payload: parsed.data },
        summary: `已展示 ${parsed.data.metrics.length} 项关键指标卡片`,
        usedFallback: false,
      };
    }
  }

  // Graceful fallback KV card — never crashes or leaks raw stack traces
  return {
    card: {
      cardType: 'fallback_kv',
      title: title ?? CARD_TYPE_LABELS[raw.cardType] ?? '结构化结果',
      subtitle,
      payload: {
        reason: '模型传入的卡片字段不完整，已降级为简洁摘要视图。',
        entries: flattenEntries(raw),
      },
    },
    summary: `卡片字段未完全匹配 ${raw.cardType}，已降级展示结构化摘要`,
    usedFallback: true,
  };
}

export function summarizeCardForContext(card: NormalizedCard): string {
  const head = `[已向用户展示 ${CARD_TYPE_LABELS[card.cardType]} 卡片${card.title ? `：${card.title}` : ''}]`;
  switch (card.cardType) {
    case 'game_item_grid':
      return `${head} 包含：${card.payload.items.map((i) => `${i.name}${i.price ? `(${i.price})` : ''}`).join('、')}`;
    case 'comparison_table':
      return `${head} 对象：${card.payload.columns.map((c) => c.label).join(' vs ')}，共 ${card.payload.rows.length} 项维度`;
    case 'action_checklist':
      return `${head} 共 ${card.payload.items.length} 项，已完成 ${card.payload.items.filter((i) => i.checked).length} 项`;
    case 'metric_summary':
      return `${head} ${card.payload.metrics.map((m) => `${m.label}: ${m.value}`).join('；')}`;
    case 'fallback_kv':
      return `${head} ${card.payload.entries.slice(0, 6).map((e) => `${e.key}=${e.value}`).join('；')}`;
  }
}
