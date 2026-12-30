import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  DoorOpen,
  ExternalLink,
  Loader2,
  MessageSquare,
} from 'lucide-react';
import type {
  Poe2MarketGridPayload,
  Poe2MarketItem,
  Poe2ModDetail,
} from '../../../shared/card-schemas';
import { safeHttpUrl } from '../../../shared/utils';
import {
  formatCurrency,
  formatGoldFee,
  formatPrice,
  formatPriceType,
  formatRelativeTime,
  formatSellerPresence,
  getCurrencySortRank,
  getRarityTheme,
  normalizeCurrencyKey,
  splitModTier,
} from '../../utils/poeFormat';

type ModGroup = Poe2ModDetail['group'];

const MOD_ORDER: Array<{ key: ModGroup; color: string }> = [
  { key: 'enchant', color: '#476899' },
  { key: 'implicit', color: '#334155' },
  { key: 'rune', color: '#0f766e' },
  { key: 'fractured', color: '#9a6700' },
  { key: 'explicit', color: '#2558b8' },
  { key: 'crafted', color: '#0284c7' },
  { key: 'desecrated', color: '#7c3aed' },
];

const INITIAL_VISIBLE = 6;

interface ModSection {
  key: ModGroup;
  color: string;
  lines: Array<{ text: string; tier: string | null; title?: string }>;
}

function buildModSections(item: Poe2MarketItem): ModSection[] {
  const byGroup = new Map<ModGroup, ModSection['lines']>();

  if (Array.isArray(item.mod_details) && item.mod_details.length > 0) {
    for (const det of item.mod_details) {
      const list = byGroup.get(det.group) ?? [];
      list.push({
        text: det.text,
        tier: det.tiers?.length ? det.tiers.join('/') : null,
        title: det.names?.length ? det.names.join(' / ') : undefined,
      });
      byGroup.set(det.group, list);
    }
  } else if (item.mods) {
    for (const { key } of MOD_ORDER) {
      const rawList = item.mods[key];
      if (!Array.isArray(rawList) || rawList.length === 0) continue;
      const list = byGroup.get(key) ?? [];
      for (const raw of rawList) {
        const { text, tier } = splitModTier(raw);
        list.push({ text, tier });
      }
      byGroup.set(key, list);
    }
  }

  return MOD_ORDER.filter((m) => (byGroup.get(m.key)?.length ?? 0) > 0).map(({ key, color }) => ({
    key,
    color,
    lines: byGroup.get(key)!,
  }));
}

interface StatEntry {
  value: string;
  label: string;
  sub?: string;
  accent?: 'open' | 'warm';
}

function buildStatsRow(item: Poe2MarketItem): StatEntry[] {
  const m = item.metrics;
  if (!m) return [];
  const entries: StatEntry[] = [];

  if (m.totalDPS !== undefined) {
    const parts: string[] = [];
    if (m.pDPS) parts.push(`物理 ${m.pDPS}`);
    if (m.eDPS) parts.push(`元素 ${m.eDPS}`);
    if (m.cDPS) parts.push(`混沌 ${m.cDPS}`);
    entries.push({
      value: String(m.totalDPS),
      label: 'DPS',
      sub: parts.length > 0 ? parts.join(' · ') : undefined,
      accent: 'warm',
    });
  }
  if (m.aps !== undefined) entries.push({ value: String(m.aps), label: '攻速' });
  if (m.critChance !== undefined) entries.push({ value: `${m.critChance}%`, label: '暴击' });

  if (m.armour !== undefined) entries.push({ value: String(Math.round(m.armour)), label: '护甲' });
  if (m.evasion !== undefined) entries.push({ value: String(Math.round(m.evasion)), label: '闪避' });
  if (m.energyShield !== undefined) entries.push({ value: String(Math.round(m.energyShield)), label: '护盾' });
  if (m.ward !== undefined) entries.push({ value: String(Math.round(m.ward)), label: '结界' });
  if (m.blockChance !== undefined) entries.push({ value: `${m.blockChance}%`, label: '格挡' });

  if (m.total_ele_res !== undefined) {
    const parts: string[] = [];
    if (m.fire_res) parts.push(`火${m.fire_res}`);
    if (m.cold_res) parts.push(`冰${m.cold_res}`);
    if (m.lightning_res) parts.push(`电${m.lightning_res}`);
    entries.push({
      value: `${m.total_ele_res}%`,
      label: '元素抗',
      sub: parts.length > 0 ? parts.join(' · ') : undefined,
    });
  }
  if (m.chaos_res !== undefined) entries.push({ value: `${m.chaos_res}%`, label: '混抗' });

  if (m.prefixes !== undefined || m.suffixes !== undefined) {
    const p = m.prefixes ?? 0;
    const s = m.suffixes ?? 0;
    const isRare = (item.rarity || '').toLowerCase() === 'rare' || item.rarity === '稀有';
    const openParts: string[] = [];
    if (isRare && !item.corrupted) {
      if (p < 3) openParts.push(`空${3 - p}前`);
      if (s < 3) openParts.push(`空${3 - s}后`);
    }
    entries.push({
      value: `${p}前 ${s}后`,
      label: openParts.length > 0 ? openParts.join(' ') : '词缀槽',
      accent: openParts.length > 0 ? 'open' : undefined,
    });
  }

  return entries;
}

const MarketItemCard: React.FC<{
  item: Poe2MarketItem;
  rank: number;
  queryId?: string | null;
}> = ({ item, rank, queryId }) => {
  const [iconFailed, setIconFailed] = useState(false);
  const [actionState, setActionState] = useState<'idle' | 'loading' | 'sent' | 'error'>('idle');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [copiedWhisper, setCopiedWhisper] = useState(false);

  const liveTokenRef = useRef<string | undefined>(item.hideout_token ?? item.whisper_token);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    liveTokenRef.current = item.hideout_token ?? item.whisper_token;
  }, [item.hideout_token, item.whisper_token]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  const theme = getRarityTheme(item.rarity);
  const price = formatPrice(item.price.amount, item.price.currency);
  const priceType = formatPriceType(item.price.type);
  const goldFee = formatGoldFee(item.seller.gold_fee);
  const relativeTime = formatRelativeTime(item.seller.indexed);
  const presence = formatSellerPresence({
    ...item.seller,
    hasHideoutToken: Boolean(item.hideout_token),
  });
  const isInstant = presence.tone === 'instant';
  const iconUrl = safeHttpUrl(item.icon);

  const canTravelHideout = Boolean(item.hideout_token || (isInstant && item.id && queryId));
  const canDirectWhisper =
    !canTravelHideout && Boolean(item.whisper_token || (!isInstant && item.id && queryId));

  const title = item.name || item.type_line || '未知装备';
  const metaParts: string[] = [];
  if (item.name && item.type_line) metaParts.push(item.type_line);
  if (item.ilvl !== null) metaParts.push(`物等 ${item.ilvl}`);
  if (typeof item.quality === 'number' && item.quality > 0) metaParts.push(`品质 +${item.quality}%`);
  if (item.rune_sockets > 0) metaParts.push(`${item.rune_sockets} 孔`);

  const statusMetaParts: string[] = [];
  if (priceType) statusMetaParts.push(priceType);
  statusMetaParts.push(presence.label);
  if (goldFee) statusMetaParts.push(goldFee);

  const sellerParts: string[] = [`#${rank}`];
  if (item.seller.account) sellerParts.push(item.seller.account);
  if (item.seller.stash?.name) {
    const { name, x, y } = item.seller.stash;
    sellerParts.push(x !== undefined && y !== undefined ? `${name} (${x},${y})` : name);
  }
  if (relativeTime) sellerParts.push(relativeTime);

  const statsRow = useMemo(() => buildStatsRow(item), [item]);
  const modSections = useMemo(() => buildModSections(item), [item]);
  const reqLine =
    item.requirements && item.requirements.length > 0 ? `需求 ${item.requirements.join(' · ')}` : null;
  const sellerNote = item.note && !item.note.trim().startsWith('~') ? item.note.trim() : null;

  const hasExtras = Boolean(
    item.granted_skills?.length ||
      item.socketed_items?.length ||
      item.flavour_text?.length ||
      sellerNote ||
      reqLine
  );

  const triggerTradeAction = async (mode: 'hideout' | 'whisper') => {
    if (actionState === 'loading') return;
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    setActionState('loading');
    setActionMsg(null);
    try {
      const data = await window.llai.tradeWhisper({
        mode,
        token: liveTokenRef.current,
        itemId: item.id,
        queryId: queryId ?? null,
      });
      if (!data.ok) {
        setActionState('error');
        setActionMsg(data.message || '发送失败');
        return;
      }
      if (data.token) liveTokenRef.current = data.token;
      setActionState('sent');
      setActionMsg(data.message || null);
      resetTimerRef.current = window.setTimeout(() => {
        setActionState('idle');
        setActionMsg(null);
      }, 4000);
    } catch {
      setActionState('error');
      setActionMsg('发送失败，请稍后再试');
    }
  };

  const handleCopyWhisper = async () => {
    if (!item.whisper) return;
    try {
      await navigator.clipboard.writeText(item.whisper);
      setCopiedWhisper(true);
      window.setTimeout(() => setCopiedWhisper(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <article className="mk-card">
      <div className="mk-top-bar" style={{ background: theme.accent }} />

      {/* 1. Header */}
      <header className="mk-head">
        <div className="mk-identity">
          <div className="mk-icon">
            {iconUrl && !iconFailed ? (
              <img
                src={iconUrl}
                alt={title}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setIconFailed(true)}
              />
            ) : (
              <span>{rank}</span>
            )}
          </div>

          <div className="mk-title-col">
            <div className="mk-title-line">
              <span className="mk-title" style={{ color: theme.titleColor }}>
                {title}
              </span>
              {item.corrupted && <span className="mk-flag danger">已腐化</span>}
              {item.sanctified && <span className="mk-flag warm">已圣化</span>}
              {item.split && <span className="mk-flag muted">已分裂</span>}
              {item.duplicated && <span className="mk-flag warm">复制</span>}
              {!item.identified && <span className="mk-flag warm">未鉴定</span>}
            </div>
            {metaParts.length > 0 && <div className="mk-meta">{metaParts.join(' · ')}</div>}
          </div>
        </div>

        <div className="mk-price-col">
          <div className="mk-price" style={{ color: price.color }}>
            {price.display}
          </div>
          <div className={`mk-status ${presence.tone}`}>{statusMetaParts.join(' · ')}</div>
        </div>
      </header>

      {/* 2. Key Numbers Strip */}
      {statsRow.length > 0 && (
        <div className="mk-stats">
          {statsRow.map((st, idx) => (
            <div key={idx} className="mk-stat-cell">
              <div className="mk-stat-val-line">
                <span className={`mk-stat-val ${st.accent ?? ''}`}>{st.value}</span>
                <span className={`mk-stat-lbl ${st.accent === 'open' ? 'open' : ''}`}>
                  {st.label}
                </span>
              </div>
              {st.sub && <div className="mk-stat-sub">{st.sub}</div>}
            </div>
          ))}
        </div>
      )}

      {/* 3. Modifiers Sheet */}
      {(modSections.length > 0 || hasExtras) && (
        <section className="mk-body">
          {modSections.map((sec, sIdx) => (
            <div key={sec.key} className={`mk-mod-sec ${sIdx > 0 ? 'divided' : ''}`}>
              {sec.lines.map((line, lIdx) => (
                <div key={lIdx} className="mk-mod-row">
                  <span className="mk-mod-text" style={{ color: sec.color }} title={line.title}>
                    {line.text}
                  </span>
                  {line.tier && <span className="mk-mod-tier">{line.tier}</span>}
                </div>
              ))}
            </div>
          ))}

          {hasExtras && (
            <div className={`mk-extras ${modSections.length > 0 ? 'divided' : ''}`}>
              {item.granted_skills && item.granted_skills.length > 0 && (
                <div className="mk-extra-line">赋予技能：{item.granted_skills.join('、')}</div>
              )}
              {item.socketed_items && item.socketed_items.length > 0 && (
                <div className="mk-extra-line">已镶嵌：{item.socketed_items.join('、')}</div>
              )}
              {reqLine && <div className="mk-extra-line muted">{reqLine}</div>}
              {sellerNote && <div className="mk-extra-line muted">备注：{sellerNote}</div>}
              {item.flavour_text && item.flavour_text.length > 0 && (
                <div className="mk-flavour">{item.flavour_text.join(' ')}</div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 4. Footer */}
      <div className="mk-bottom">
        <footer className="mk-foot">
          <div className="mk-seller" title={sellerParts.join(' · ')}>
            {sellerParts.join(' · ')}
          </div>

          <div className="mk-actions">
            {item.whisper && (
              <button
                type="button"
                className="mk-btn-ghost"
                title="复制私聊文本"
                onClick={() => void handleCopyWhisper()}
              >
                {copiedWhisper ? <Check size={13} color="#16a34a" /> : <Copy size={13} />}
              </button>
            )}

            {canTravelHideout && (
              <button
                type="button"
                disabled={actionState === 'loading'}
                className={`mk-btn-primary ${actionState === 'sent' ? 'sent' : ''}`}
                onClick={() => void triggerTradeAction('hideout')}
              >
                {actionState === 'loading' ? (
                  <Loader2 size={12.5} className="spin-slow" />
                ) : actionState === 'sent' ? (
                  <Check size={12.5} />
                ) : (
                  <DoorOpen size={12.5} />
                )}
                <span>{actionState === 'sent' ? '已发送传送' : '前往藏身处'}</span>
              </button>
            )}

            {canDirectWhisper && (
              <button
                type="button"
                disabled={actionState === 'loading'}
                className={`mk-btn-primary ${actionState === 'sent' ? 'sent' : ''}`}
                onClick={() => void triggerTradeAction('whisper')}
              >
                {actionState === 'loading' ? (
                  <Loader2 size={12.5} className="spin-slow" />
                ) : actionState === 'sent' ? (
                  <Check size={12.5} />
                ) : (
                  <MessageSquare size={12.5} />
                )}
                <span>{actionState === 'sent' ? '已发送私聊' : '直接私聊'}</span>
              </button>
            )}
          </div>
        </footer>

        {actionMsg && (
          <div className={`mk-feedback ${actionState === 'error' ? 'error' : 'ok'}`}>
            {actionMsg}
          </div>
        )}
      </div>
    </article>
  );
};

interface Poe2MarketGridCardProps {
  payload: Poe2MarketGridPayload;
}

type SortKey = 'default' | 'price' | 'dps' | 'res';

export const Poe2MarketGridCard: React.FC<Poe2MarketGridCardProps> = React.memo(({ payload }) => {
  const [showAll, setShowAll] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('default');

  const hasDps = useMemo(() => payload.items.some((i) => Boolean(i.metrics?.totalDPS)), [payload.items]);
  const hasRes = useMemo(
    () => payload.items.some((i) => Boolean(i.metrics?.total_ele_res || i.metrics?.chaos_res)),
    [payload.items]
  );

  const hasMultipleCurrencies = useMemo(() => {
    const keys = new Set<string>();
    for (const item of payload.items) {
      if (item.price.amount !== null && item.price.currency) {
        keys.add(normalizeCurrencyKey(item.price.currency));
      }
    }
    return keys.size > 1;
  }, [payload.items]);

  const sortedItems = useMemo(() => {
    const arr = payload.items.map((item, idx) => ({ item, rank: idx + 1 }));
    if (sortBy === 'price') {
      arr.sort((a, b) => {
        const aPriced = a.item.price.amount !== null && Boolean(a.item.price.currency);
        const bPriced = b.item.price.amount !== null && Boolean(b.item.price.currency);
        if (aPriced !== bPriced) return aPriced ? -1 : 1;
        if (!aPriced && !bPriced) return a.rank - b.rank;

        const aCurr = normalizeCurrencyKey(a.item.price.currency);
        const bCurr = normalizeCurrencyKey(b.item.price.currency);
        if (aCurr !== bCurr) {
          const rankDiff = getCurrencySortRank(aCurr) - getCurrencySortRank(bCurr);
          if (rankDiff !== 0) return rankDiff;
          return aCurr.localeCompare(bCurr);
        }
        const amtDiff = (a.item.price.amount ?? Infinity) - (b.item.price.amount ?? Infinity);
        return amtDiff !== 0 ? amtDiff : a.rank - b.rank;
      });
    } else if (sortBy === 'dps') {
      arr.sort((a, b) => (b.item.metrics?.totalDPS ?? 0) - (a.item.metrics?.totalDPS ?? 0));
    } else if (sortBy === 'res') {
      arr.sort(
        (a, b) =>
          (b.item.metrics?.total_ele_res ?? 0) +
          (b.item.metrics?.chaos_res ?? 0) -
          ((a.item.metrics?.total_ele_res ?? 0) + (a.item.metrics?.chaos_res ?? 0))
      );
    }
    return arr;
  }, [payload.items, sortBy]);

  const currencyCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const { item } of sortedItems) {
      const key =
        item.price.amount !== null && item.price.currency
          ? normalizeCurrencyKey(item.price.currency)
          : '__unpriced__';
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [sortedItems]);

  if (!payload.items || payload.items.length === 0) return null;

  const visible = showAll ? sortedItems : sortedItems.slice(0, INITIAL_VISIBLE);
  const remaining = sortedItems.length - visible.length;
  const marketUrl = safeHttpUrl(payload.marketUrl);

  const summaryTexts = Object.entries(payload.priceSummary)
    .slice(0, 2)
    .map(([curr, stats]) => {
      const { name } = formatCurrency(curr);
      if (stats.min === stats.max) return `${stats.min} ${name}`;
      return `${stats.min}–${stats.max} ${name}（中位 ${stats.median}）`;
    });

  return (
    <div className="mk-wrap card-enter">
      <div className="mk-toolbar">
        <div className="mk-toolbar-info">
          <strong>{payload.league}</strong>
          <span>·</span>
          <span>{payload.total.toLocaleString('zh-CN')} 件</span>
          {summaryTexts.map((txt, i) => (
            <React.Fragment key={i}>
              <span>·</span>
              <span className="mk-toolbar-price">{txt}</span>
            </React.Fragment>
          ))}
        </div>

        <div className="mk-toolbar-right">
          {payload.items.length > 1 && (
            <div className="mk-sort">
              {(['default', 'price', ...(hasDps ? ['dps'] : []), ...(hasRes ? ['res'] : [])] as SortKey[]).map(
                (k) => (
                  <button
                    key={k}
                    type="button"
                    className={sortBy === k ? 'active' : ''}
                    title={
                      k === 'price' && hasMultipleCurrencies
                        ? '多币种时按币种分组，组内按金额升序'
                        : undefined
                    }
                    onClick={() => setSortBy(k)}
                  >
                    {k === 'default'
                      ? '默认'
                      : k === 'price'
                        ? hasMultipleCurrencies
                          ? '价格(分币种)'
                          : '价格'
                        : k === 'dps'
                          ? 'DPS'
                          : '抗性'}
                  </button>
                )
              )}
            </div>
          )}

          {marketUrl && (
            <button
              type="button"
              className="mk-ext-link"
              onClick={() => void window.llai.openExternalUrl(marketUrl)}
            >
              <span>国服市集</span>
              <ExternalLink size={11.5} />
            </button>
          )}
        </div>
      </div>

      <div className="mk-list">
        {visible.map(({ item, rank }, idx) => {
          const groupKey =
            item.price.amount !== null && item.price.currency
              ? normalizeCurrencyKey(item.price.currency)
              : '__unpriced__';
          const prevItem = idx > 0 ? visible[idx - 1].item : null;
          const prevGroupKey =
            prevItem && prevItem.price.amount !== null && prevItem.price.currency
              ? normalizeCurrencyKey(prevItem.price.currency)
              : prevItem
                ? '__unpriced__'
                : null;
          const showGroupHeader =
            sortBy === 'price' && hasMultipleCurrencies && groupKey !== prevGroupKey;
          const groupLabel =
            groupKey === '__unpriced__'
              ? '未标价'
              : formatCurrency(item.price.currency).name;

          return (
            <React.Fragment key={item.id || `${payload.queryId || 'm'}_${idx}`}>
              {showGroupHeader && (
                <div className="mk-group-label">
                  <span>{groupLabel}</span>
                  <span className="mk-group-count">{currencyCounts.get(groupKey) ?? 0} 件</span>
                </div>
              )}
              <MarketItemCard item={item} rank={rank} queryId={payload.queryId} />
            </React.Fragment>
          );
        })}
      </div>

      {remaining > 0 && (
        <button type="button" className="mk-more" onClick={() => setShowAll(true)}>
          <ChevronDown size={13.5} />
          <span>展开其余 {remaining} 件</span>
        </button>
      )}
    </div>
  );
});

Poe2MarketGridCard.displayName = 'Poe2MarketGridCard';
