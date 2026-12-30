/**
 * Rich listing formatter, PoE2 markup cleaner, DPS/resistance/affix slot metrics.
 */

import type { Poe2MarketItem, Poe2MarketMetrics, Poe2ModDetail } from '../../shared/card-schemas';

const MARKUP_RE = /\[([^\]|]+)\|([^\]]+)\]/g;
const SINGLE_BRACKET_RE = /\[([^\]]+)\]/g;
const DMG_RANGE_RE = /(\d+(?:\.\d+)?)\s*[-–~]\s*(\d+(?:\.\d+)?)/g;
const NUM_RE = /(\d+(?:\.\d+)?)/;

const RES_PATTERNS = {
  fire: /\+?(\d+)%\s*火焰抗性|火焰抗性\s*\+?(\d+)%/,
  cold: /\+?(\d+)%\s*冰霜抗性|冰霜抗性\s*\+?(\d+)%/,
  lightning: /\+?(\d+)%\s*闪电抗性|闪电抗性\s*\+?(\d+)%/,
  all_ele: /\+?(\d+)%\s*所有元素抗性|所有元素抗性\s*\+?(\d+)%/,
  chaos: /\+?(\d+)%\s*混沌抗性|混沌抗性\s*\+?(\d+)%/,
};

export function stripPoe2Markup(text: string): string {
  return text.replace(MARKUP_RE, '$2').replace(SINGLE_BRACKET_RE, '$1').trim();
}

function formatModEntry(raw: unknown): { text: string; bareText: string; tiers: string[]; names: string[] } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const bareText = stripPoe2Markup(String(obj.description ?? obj.text ?? ''));
    const tiers: string[] = [];
    const names: string[] = [];
    if (Array.isArray(obj.mods)) {
      for (const sm of obj.mods) {
        if (sm && typeof sm === 'object') {
          const sObj = sm as Record<string, unknown>;
          if (sObj.tier) tiers.push(String(sObj.tier));
          if (sObj.name) names.push(stripPoe2Markup(String(sObj.name)));
        }
      }
    }
    const text = tiers.length > 0 ? `${bareText} [${tiers.join('/')}]` : bareText;
    return { text, bareText, tiers, names };
  }
  const bareText = stripPoe2Markup(String(raw));
  return { text: bareText, bareText, tiers: [], names: [] };
}

function extractAvgDamage(raw: string): number {
  let total = 0;
  for (const m of raw.matchAll(DMG_RANGE_RE)) {
    total += (Number.parseFloat(m[1]) + Number.parseFloat(m[2])) / 2;
  }
  return total;
}

function extractFirstFloat(raw: string): number | null {
  const m = raw.match(NUM_RE);
  return m ? Number.parseFloat(m[1]) : null;
}

function matchResValue(pattern: RegExp, line: string): number {
  const m = line.match(pattern);
  if (!m) return 0;
  for (let i = 1; i < m.length; i++) {
    if (m[i] !== undefined) return Number.parseInt(m[i], 10);
  }
  return 0;
}

export type ItemMetrics = Poe2MarketMetrics;
export type SummarizedListing = Poe2MarketItem;

export function computeItemMetrics(item: Record<string, unknown>): ItemMetrics {
  const metrics: ItemMetrics = {};
  const extended =
    item.extended && typeof item.extended === 'object'
      ? (item.extended as Record<string, unknown>)
      : {};

  const extMap: Array<[string, keyof ItemMetrics]> = [
    ['dps', 'totalDPS'],
    ['pdps', 'pDPS'],
    ['edps', 'eDPS'],
    ['ar', 'armour'],
    ['ev', 'evasion'],
    ['es', 'energyShield'],
    ['ward', 'ward'],
  ];
  for (const [src, dst] of extMap) {
    const val = extended[src];
    if (typeof val === 'number' && val > 0) {
      metrics[dst] = Math.round(val * 100) / 100;
    }
  }

  const props = Array.isArray(item.properties) ? (item.properties as Record<string, unknown>[]) : [];
  let physAvg = 0;
  let eleAvg = 0;
  let chaosAvg = 0;
  let aps: number | null = null;

  for (const prop of props) {
    if (!prop || typeof prop !== 'object') continue;
    const pname = stripPoe2Markup(String(prop.name ?? ''));
    const values = Array.isArray(prop.values) ? (prop.values as unknown[]) : [];
    if (values.length === 0) continue;
    const joined = values
      .map((v) => (Array.isArray(v) && v.length > 0 ? String(v[0]) : ''))
      .filter(Boolean)
      .join(' ');
    if (!joined) continue;

    const lower = pname.toLowerCase();
    if (pname.includes('物理伤害') || lower.includes('physical damage')) {
      physAvg += extractAvgDamage(joined);
    } else if (
      pname.includes('元素伤害') ||
      pname.includes('火焰伤害') ||
      pname.includes('冰霜伤害') ||
      pname.includes('闪电伤害') ||
      lower.includes('elemental damage')
    ) {
      for (const v of values) {
        if (Array.isArray(v) && v.length > 0) eleAvg += extractAvgDamage(String(v[0]));
      }
    } else if (pname.includes('混沌伤害') || lower.includes('chaos damage')) {
      chaosAvg += extractAvgDamage(joined);
    } else if (pname.includes('每秒攻击次数') || lower.includes('attacks per second')) {
      aps = extractFirstFloat(joined);
    } else if (pname.includes('暴击') || lower.includes('critical hit chance')) {
      const cv = extractFirstFloat(joined);
      if (cv !== null && cv > 0) metrics.critChance = Math.round(cv * 100) / 100;
    } else if (pname.includes('格挡') || lower.includes('block chance')) {
      const bv = extractFirstFloat(joined);
      if (bv !== null && bv > 0) metrics.blockChance = Math.round(bv * 100) / 100;
    } else if ((pname.includes('符文结界') || lower === 'ward') && metrics.ward === undefined) {
      const wv = extractFirstFloat(joined);
      if (wv !== null && wv > 0) metrics.ward = Math.round(wv * 100) / 100;
    }
  }

  if (aps !== null) {
    metrics.aps = aps;
    if (metrics.totalDPS === undefined && (physAvg > 0 || eleAvg > 0 || chaosAvg > 0)) {
      const pdps = Math.round(physAvg * aps * 10) / 10;
      const edps = Math.round(eleAvg * aps * 10) / 10;
      const cdps = Math.round(chaosAvg * aps * 10) / 10;
      if (pdps > 0) metrics.pDPS = pdps;
      if (edps > 0) metrics.eDPS = edps;
      if (cdps > 0) metrics.cDPS = cdps;
      metrics.totalDPS = Math.round((pdps + edps + cdps) * 10) / 10;
    }
  }

  const modTexts: string[] = [];
  for (const k of [
    'implicitMods',
    'enchantMods',
    'runeMods',
    'fracturedMods',
    'explicitMods',
    'craftedMods',
    'desecratedMods',
  ]) {
    const vals = item[k];
    if (Array.isArray(vals)) {
      for (const entry of vals) modTexts.push(formatModEntry(entry).bareText);
    }
  }

  let fire = 0;
  let cold = 0;
  let light = 0;
  let chaos = 0;
  for (const line of modTexts) {
    if (line.includes('上限') || line.includes('穿透') || line.includes('最大') || line.includes('降低')) {
      continue;
    }
    fire += matchResValue(RES_PATTERNS.fire, line);
    cold += matchResValue(RES_PATTERNS.cold, line);
    light += matchResValue(RES_PATTERNS.lightning, line);
    const allEle = matchResValue(RES_PATTERNS.all_ele, line);
    if (allEle > 0) {
      fire += allEle;
      cold += allEle;
      light += allEle;
    }
    chaos += matchResValue(RES_PATTERNS.chaos, line);
  }
  if (fire > 0) metrics.fire_res = fire;
  if (cold > 0) metrics.cold_res = cold;
  if (light > 0) metrics.lightning_res = light;
  const eleTotal = fire + cold + light;
  if (eleTotal > 0) metrics.total_ele_res = eleTotal;
  if (chaos > 0) metrics.chaos_res = chaos;

  const prefixNames = new Set<string>();
  const suffixNames = new Set<string>();
  let sawTier = false;
  for (const k of ['explicitMods', 'fracturedMods', 'craftedMods', 'desecratedMods']) {
    const vals = item[k];
    if (!Array.isArray(vals)) continue;
    for (const entry of vals) {
      if (!entry || typeof entry !== 'object') continue;
      const subMods = (entry as Record<string, unknown>).mods;
      if (!Array.isArray(subMods)) continue;
      for (const sm of subMods) {
        if (!sm || typeof sm !== 'object') continue;
        const smObj = sm as Record<string, unknown>;
        const tier = String(smObj.tier ?? '');
        const mname = String(smObj.name ?? '');
        if (tier.startsWith('P')) {
          sawTier = true;
          prefixNames.add(mname || tier);
        } else if (tier.startsWith('S')) {
          sawTier = true;
          suffixNames.add(mname || tier);
        }
      }
    }
  }
  if (sawTier) {
    metrics.prefixes = prefixNames.size;
    metrics.suffixes = suffixNames.size;
  }

  return metrics;
}

function extractCompactList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const name = stripPoe2Markup(String(obj.name ?? obj.typeLine ?? ''));
    const vals = Array.isArray(obj.values)
      ? (obj.values as unknown[])
          .map((v) => (Array.isArray(v) && v.length > 0 ? String(v[0]) : ''))
          .filter(Boolean)
      : [];
    if (name && vals.length > 0) {
      out.push(`${name}: ${vals.join(', ')}`);
    } else if (name) {
      out.push(name);
    }
  }
  return out;
}

export function summarizeListing(
  entry: Record<string, unknown>,
  computeMetrics = true
): SummarizedListing {
  const listing = (entry.listing as Record<string, unknown>) || {};
  const item = (entry.item as Record<string, unknown>) || {};
  const account = (listing.account as Record<string, unknown>) || {};
  const online = account.online;
  const price = (listing.price as Record<string, unknown>) || {};

  const mods: Record<string, string[]> = {};
  const modDetails: Poe2ModDetail[] = [];
  const modPairs: Array<[string, Poe2ModDetail['group']]> = [
    ['enchantMods', 'enchant'],
    ['implicitMods', 'implicit'],
    ['runeMods', 'rune'],
    ['fracturedMods', 'fractured'],
    ['explicitMods', 'explicit'],
    ['craftedMods', 'crafted'],
    ['desecratedMods', 'desecrated'],
  ];
  for (const [src, dst] of modPairs) {
    const vals = item[src];
    if (Array.isArray(vals) && vals.length > 0) {
      const formatted = vals.map((v) => formatModEntry(v));
      mods[dst] = formatted.map((f) => f.text);
      for (const f of formatted) {
        if (!f.bareText) continue;
        const det: Poe2ModDetail = { group: dst, text: f.bareText };
        if (f.tiers.length > 0) det.tiers = f.tiers;
        if (f.names.length > 0) det.names = f.names;
        modDetails.push(det);
      }
    }
  }

  const propsCompact: string[] = [];
  let quality: number | null = null;
  if (Array.isArray(item.properties)) {
    for (const p of item.properties as Record<string, unknown>[]) {
      if (!p || typeof p !== 'object') continue;
      const pname = stripPoe2Markup(String(p.name ?? ''));
      const vals = Array.isArray(p.values)
        ? (p.values as unknown[])
            .map((v) => (Array.isArray(v) && v.length > 0 ? String(v[0]) : ''))
            .filter(Boolean)
        : [];
      if (pname && vals.length > 0) {
        if (pname.includes('品质') || pname.toLowerCase() === 'quality') {
          const qn = extractFirstFloat(vals[0]);
          if (qn !== null) quality = Math.round(qn);
        }
        propsCompact.push(`${pname}: ${vals.join(', ')}`);
      }
    }
  }

  const reqsCompact: string[] = [];
  if (Array.isArray(item.requirements)) {
    for (const r of item.requirements as Record<string, unknown>[]) {
      if (!r || typeof r !== 'object') continue;
      const rname = stripPoe2Markup(String(r.name ?? ''));
      const vals = Array.isArray(r.values)
        ? (r.values as unknown[])
            .map((v) => (Array.isArray(v) && v.length > 0 ? String(v[0]) : ''))
            .filter(Boolean)
        : [];
      if (rname && vals.length > 0) {
        reqsCompact.push(`${rname} ${vals.join(', ')}`);
      }
    }
  }

  const grantedSkills = extractCompactList(item.grantedSkills);
  const socketedItems = extractCompactList(item.socketedItems);
  const flavourText = Array.isArray(item.flavourText)
    ? item.flavourText.map((s) => stripPoe2Markup(String(s))).filter(Boolean)
    : [];

  const sockets = Array.isArray(item.sockets) ? item.sockets : [];
  const priceAmount = typeof price.amount === 'number' ? price.amount : null;
  const priceCurrency = price.currency ? String(price.currency) : null;
  const priceText =
    priceAmount !== null && priceCurrency ? `${priceAmount} ${priceCurrency}` : '未标价';

  const seller: SummarizedListing['seller'] = {
    account: account.name ? String(account.name) : null,
    online: online !== null && online !== undefined,
    status:
      online && typeof online === 'object' && (online as Record<string, unknown>).status
        ? String((online as Record<string, unknown>).status)
        : null,
    method: listing.method ? String(listing.method) : null,
    indexed: listing.indexed ? String(listing.indexed) : null,
  };
  if (typeof listing.fee === 'number') {
    seller.gold_fee = listing.fee;
  }
  if (listing.stash && typeof listing.stash === 'object') {
    const st = listing.stash as Record<string, unknown>;
    seller.stash = {
      name: st.name !== undefined ? String(st.name) : undefined,
      x: typeof st.x === 'number' ? st.x : undefined,
      y: typeof st.y === 'number' ? st.y : undefined,
    };
  }

  const out: SummarizedListing = {
    id: entry.id ? String(entry.id) : null,
    name: String(item.name ?? ''),
    type_line: String(item.typeLine ?? item.baseType ?? ''),
    rarity: item.rarity ? String(item.rarity) : null,
    ilvl: typeof item.ilvl === 'number' ? item.ilvl : null,
    icon: item.icon ? String(item.icon) : null,
    corrupted: Boolean(item.corrupted),
    identified: item.identified !== false,
    rune_sockets: sockets.length,
    price: {
      type: price.type ? String(price.type) : null,
      amount: priceAmount,
      currency: priceCurrency,
      text: priceText,
    },
    seller,
  };

  if (item.sanctified) out.sanctified = true;
  if (item.duplicated) out.duplicated = true;
  if (item.split) out.split = true;
  if (typeof item.note === 'string' && item.note.trim()) out.note = item.note.trim();
  if (quality !== null) out.quality = quality;
  if (typeof listing.hideout_token === 'string' && listing.hideout_token) {
    out.hideout_token = listing.hideout_token;
  }
  if (typeof listing.whisper_token === 'string' && listing.whisper_token) {
    out.whisper_token = listing.whisper_token;
  }
  if (typeof listing.whisper === 'string' && listing.whisper) {
    out.whisper = listing.whisper;
  }
  if (propsCompact.length > 0) out.properties = propsCompact;
  if (reqsCompact.length > 0) out.requirements = reqsCompact;
  if (grantedSkills.length > 0) out.granted_skills = grantedSkills;
  if (socketedItems.length > 0) out.socketed_items = socketedItems;
  if (flavourText.length > 0) out.flavour_text = flavourText;
  if (Object.keys(mods).length > 0) out.mods = mods;
  if (modDetails.length > 0) out.mod_details = modDetails;
  if (computeMetrics) {
    const m = computeItemMetrics(item);
    if (Object.keys(m).length > 0) out.metrics = m;
  }
  return out;
}

export function summarizePrices(
  listings: SummarizedListing[]
): Record<string, { count: number; min: number; median: number; max: number }> {
  const buckets = new Map<string, number[]>();
  for (const entry of listings) {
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
