import React, { useState } from 'react';
import { MessageSquarePlus, Package, Shield, Sparkles, Sword, Zap } from 'lucide-react';
import type { GameItem, GameItemGridPayload, RarityLevel } from '../../../shared/card-schemas';
import { safeHttpUrl } from '../../../shared/utils';
import { CardFrame } from './CardFrame';

const RARITY_META: Record<RarityLevel, { label: string; color: string; bg: string; border: string; mediaBg: string }> = {
  common: {
    label: '普通',
    color: '#475569',
    bg: 'rgba(71, 85, 105, 0.1)',
    border: '#e2e8f0',
    mediaBg: '#f1f5f9',
  },
  uncommon: {
    label: '精良',
    color: '#15803d',
    bg: 'rgba(22, 163, 74, 0.11)',
    border: 'rgba(22, 163, 74, 0.28)',
    mediaBg: '#f0fdf4',
  },
  rare: {
    label: '稀有',
    color: '#1d4ed8',
    bg: 'rgba(37, 99, 235, 0.1)',
    border: 'rgba(37, 99, 235, 0.26)',
    mediaBg: '#eff6ff',
  },
  epic: {
    label: '史诗',
    color: '#6d28d9',
    bg: 'rgba(109, 40, 217, 0.1)',
    border: 'rgba(109, 40, 217, 0.26)',
    mediaBg: '#f5f3ff',
  },
  legendary: {
    label: '传说',
    color: '#b45309',
    bg: 'rgba(217, 119, 6, 0.12)',
    border: 'rgba(217, 119, 6, 0.3)',
    mediaBg: '#fffbeb',
  },
  mythic: {
    label: '神话',
    color: '#be123c',
    bg: 'rgba(225, 29, 72, 0.11)',
    border: 'rgba(225, 29, 72, 0.28)',
    mediaBg: '#fff1f2',
  },
};

function CategoryGlyph({ category, color }: { category?: string; color: string }) {
  const cat = category ?? '';
  if (cat.includes('武') || cat.includes('剑') || cat.includes('刀') || cat.includes('枪')) {
    return <Sword size={34} style={{ color, opacity: 0.72 }} />;
  }
  if (cat.includes('防') || cat.includes('甲') || cat.includes('盾') || cat.includes('盔')) {
    return <Shield size={34} style={{ color, opacity: 0.72 }} />;
  }
  if (cat.includes('饰') || cat.includes('戒') || cat.includes('链')) {
    return <Sparkles size={34} style={{ color, opacity: 0.72 }} />;
  }
  return <Zap size={34} style={{ color, opacity: 0.72 }} />;
}

const SingleGameItem: React.FC<{
  item: GameItem;
  onAskItem?: (prompt: string) => void;
}> = ({ item, onAskItem }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const meta = RARITY_META[item.rarity ?? 'rare'];
  const validUrl = safeHttpUrl(item.imageUrl);
  const showImage = Boolean(validUrl && !imgFailed);
  const stats = item.stats ?? [];
  const visibleStats = expanded ? stats : stats.slice(0, 4);

  return (
    <div
      className="game-item-card"
      style={{
        borderColor: meta.border,
      }}
    >
      <div
        className="game-item-media"
        style={{
          background: meta.mediaBg,
        }}
      >
        {showImage ? (
          <img
            src={validUrl}
            alt={item.name}
            loading="lazy"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <CategoryGlyph category={item.category} color={meta.color} />
        )}
        <span
          className="rarity-pill"
          style={{
            color: meta.color,
            background: meta.bg,
            border: `1px solid ${meta.border}`,
          }}
        >
          {meta.label}
        </span>
      </div>

      <div className="game-item-content">
        <div className="game-item-head">
          <div style={{ minWidth: 0 }}>
            <div className="game-item-name" style={{ color: meta.color }}>
              {item.name}
            </div>
            {item.category && <div className="game-item-cat">{item.category}</div>}
          </div>
          {item.price && <div className="game-item-price">{item.price}</div>}
        </div>

        {item.summary && (
          <div
            style={{
              fontSize: 11.6,
              color: 'var(--text-secondary)',
              lineHeight: 1.48,
            }}
          >
            {item.summary}
          </div>
        )}

        {visibleStats.length > 0 && (
          <div className="game-stat-list">
            {visibleStats.map((st, idx) => (
              <div
                key={`${st.label}-${idx}`}
                className={`game-stat-row ${st.highlight ? 'highlight' : ''}`}
              >
                <span style={{ color: 'var(--text-secondary)' }}>{st.label}</span>
                <span style={{ fontWeight: 600, fontFamily: 'var(--font-mono)' }}>{st.value}</span>
              </div>
            ))}
          </div>
        )}

        {item.tags && item.tags.length > 0 && (
          <div className="game-tag-row">
            {item.tags.slice(0, 4).map((tag, idx) => (
              <span key={`${tag}-${idx}`} className="tag-chip">
                {tag}
              </span>
            ))}
          </div>
        )}

        <div className="game-item-foot">
          {stats.length > 4 ? (
            <button
              type="button"
              className="mini-link-btn"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? '收起词条' : `展开全部 (${stats.length})`}
            </button>
          ) : (
            <span />
          )}
          {onAskItem && (
            <button
              type="button"
              className="mini-link-btn"
              onClick={() => onAskItem(`帮我详细分析「${item.name}」的实战价值、适合搭配以及替代方案`)}
            >
              <MessageSquarePlus size={12} />
              追问
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface GameItemGridCardProps {
  title?: string;
  subtitle?: string;
  payload: GameItemGridPayload;
  onAskItem?: (prompt: string) => void;
}

export const GameItemGridCard: React.FC<GameItemGridCardProps> = React.memo(
  ({ title, subtitle, payload, onAskItem }) => {
    return (
      <CardFrame
        kicker="游戏物品"
        kickerIcon={<Package size={12} />}
        title={title}
        subtitle={subtitle}
        headerRight={
          <span className="tag-chip">{payload.items.length} 件物品</span>
        }
      >
        <div className="game-grid">
          {payload.items.map((item, idx) => (
            <SingleGameItem
              key={item.id ?? `${item.name}-${idx}`}
              item={item}
              onAskItem={onAskItem}
            />
          ))}
        </div>
      </CardFrame>
    );
  }
);

GameItemGridCard.displayName = 'GameItemGridCard';
