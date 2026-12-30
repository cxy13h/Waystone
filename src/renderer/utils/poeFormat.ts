const CURRENCY_LABELS: Record<string, { name: string; color: string }> = {
  divine: { name: '神圣石', color: '#92400e' },
  exalted: { name: '崇高石', color: '#b45309' },
  chaos: { name: '混沌石', color: '#7e22ce' },
  mirror: { name: '卡兰德的魔镜', color: '#0369a1' },
  annul: { name: '无效石', color: '#57534e' },
  alch: { name: '点金石', color: '#a16207' },
  alchemy: { name: '点金石', color: '#a16207' },
  regal: { name: '富豪石', color: '#1d4ed8' },
  vaal: { name: '瓦尔宝珠', color: '#b91c1c' },
  chance: { name: '机会石', color: '#78716c' },
  aug: { name: '增幅石', color: '#2563eb' },
  transmute: { name: '蜕变石', color: '#2563eb' },
  'artificers-orb': { name: '工匠石', color: '#475569' },
  'gemcutters-prism': { name: '宝石匠的棱镜', color: '#0f766e' },
  'glassblowers-bauble': { name: '玻璃弹珠', color: '#0284c7' },
  'armourers-scrap': { name: '护甲片', color: '#475569' },
  'blacksmiths-whetstone': { name: '磨刀石', color: '#475569' },
  'greater-jewellers-orb': { name: '高阶工匠石', color: '#b45309' },
  'perfect-jewellers-orb': { name: '完美工匠石', color: '#92400e' },
  'lesser-jewellers-orb': { name: '低阶工匠石', color: '#64748b' },
};

const CURRENCY_SORT_RANK: Record<string, number> = {
  transmute: 10,
  aug: 20,
  'armourers-scrap': 30,
  'blacksmiths-whetstone': 31,
  'glassblowers-bauble': 32,
  'artificers-orb': 35,
  'lesser-jewellers-orb': 38,
  chance: 40,
  alch: 50,
  alchemy: 50,
  regal: 60,
  vaal: 70,
  exalted: 80,
  'gemcutters-prism': 90,
  'greater-jewellers-orb': 95,
  chaos: 100,
  annul: 110,
  'perfect-jewellers-orb': 120,
  divine: 130,
  mirror: 140,
};

export function normalizeCurrencyKey(currency: string | null): string {
  if (!currency) return '';
  const key = currency.trim().toLowerCase();
  if (key === 'alchemy') return 'alch';
  return key;
}

export function getCurrencySortRank(currency: string | null): number {
  const key = normalizeCurrencyKey(currency);
  if (!key) return Number.MAX_SAFE_INTEGER;
  return CURRENCY_SORT_RANK[key] ?? 500;
}

export function formatCurrency(currency: string | null): { name: string; color: string } {
  if (!currency) return { name: '', color: '#334155' };
  const key = currency.trim().toLowerCase();
  if (CURRENCY_LABELS[key]) return CURRENCY_LABELS[key];
  return { name: currency, color: '#92400e' };
}

export function formatPrice(
  amount: number | null,
  currency: string | null
): { display: string; color: string } {
  if (amount === null || !currency) {
    return { display: '未标价', color: '#8a93a3' };
  }
  const info = formatCurrency(currency);
  const numStr = Number.isInteger(amount) ? String(amount) : String(Number(amount.toFixed(2)));
  return { display: `${numStr} ${info.name}`, color: info.color };
}

export function formatPriceType(priceType: string | null): string | null {
  if (!priceType) return null;
  const key = priceType.trim().toLowerCase();
  if (key === '~price') return '固定价';
  if (key === '~b/o') return '一口价';
  return null;
}

export interface RarityTheme {
  label: string;
  accent: string;
  headerBg: string;
  iconBg: string;
  titleColor: string;
  borderColor: string;
  badgeBg: string;
}

export function getRarityTheme(rarity: string | null): RarityTheme {
  const key = (rarity || '').trim().toLowerCase();
  if (key === 'unique' || key === '传奇') {
    return {
      label: '传奇',
      accent: '#c2410c',
      headerBg: 'linear-gradient(180deg, rgba(234, 88, 12, 0.085), rgba(234, 88, 12, 0.01))',
      iconBg: 'radial-gradient(circle at 50% 45%, rgba(234, 88, 12, 0.16), rgba(255, 247, 237, 0.96))',
      titleColor: '#b43b0b',
      borderColor: 'rgba(194, 65, 12, 0.25)',
      badgeBg: 'rgba(234, 88, 12, 0.1)',
    };
  }
  if (key === 'rare' || key === '稀有') {
    return {
      label: '稀有',
      accent: '#ca8a04',
      headerBg: 'linear-gradient(180deg, rgba(202, 138, 4, 0.095), rgba(202, 138, 4, 0.01))',
      iconBg: 'radial-gradient(circle at 50% 45%, rgba(202, 138, 4, 0.16), rgba(254, 252, 232, 0.96))',
      titleColor: '#854d0e',
      borderColor: 'rgba(202, 138, 4, 0.26)',
      badgeBg: 'rgba(202, 138, 4, 0.12)',
    };
  }
  if (key === 'magic' || key === '魔法') {
    return {
      label: '魔法',
      accent: '#2563eb',
      headerBg: 'linear-gradient(180deg, rgba(37, 99, 235, 0.08), rgba(37, 99, 235, 0.01))',
      iconBg: 'radial-gradient(circle at 50% 45%, rgba(37, 99, 235, 0.15), rgba(239, 246, 255, 0.96))',
      titleColor: '#1d4ed8',
      borderColor: 'rgba(37, 99, 235, 0.24)',
      badgeBg: 'rgba(37, 99, 235, 0.1)',
    };
  }
  if (key === 'gem' || key === '技能宝石') {
    return {
      label: '宝石',
      accent: '#0d9488',
      headerBg: 'linear-gradient(180deg, rgba(13, 148, 136, 0.085), rgba(13, 148, 136, 0.01))',
      iconBg: 'radial-gradient(circle at 50% 45%, rgba(13, 148, 136, 0.15), rgba(240, 253, 250, 0.96))',
      titleColor: '#0f766e',
      borderColor: 'rgba(13, 148, 136, 0.24)',
      badgeBg: 'rgba(13, 148, 136, 0.1)',
    };
  }
  return {
    label: rarity || '普通',
    accent: '#94a3b8',
    headerBg: 'linear-gradient(180deg, #f8fafc, #ffffff)',
    iconBg: '#f8fafc',
    titleColor: '#1e293b',
    borderColor: '#e2e8f0',
    badgeBg: '#f1f5f9',
  };
}

export function splitModTier(line: string): { text: string; tier: string | null } {
  const m = line.match(/^(.*?)\s*\[([PS]\d+(?:\/[PS]\d+)*)\]\s*$/);
  if (m) return { text: m[1].trim(), tier: m[2] };
  return { text: line, tier: null };
}

export function formatRelativeTime(iso: string | null): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚上架';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return `${Math.floor(days / 30)} 个月前`;
}

export function formatGoldFee(fee?: number): string | null {
  if (typeof fee !== 'number' || fee <= 0) return null;
  return `${fee.toLocaleString('zh-CN')} 金币`;
}

export function formatSellerPresence(seller: {
  online: boolean;
  status: string | null;
  method: string | null;
  hasHideoutToken?: boolean;
}): { label: string; tone: 'instant' | 'online' | 'afk' | 'dnd' | 'offline' } {
  if (seller.method === 'psapi' || seller.hasHideoutToken) {
    return { label: '立即购买', tone: 'instant' };
  }
  if (!seller.online) return { label: '离线', tone: 'offline' };
  const st = (seller.status || '').toLowerCase();
  if (st === 'afk') return { label: '离开', tone: 'afk' };
  if (st === 'dnd') return { label: '忙碌', tone: 'dnd' };
  return { label: '在线', tone: 'online' };
}
