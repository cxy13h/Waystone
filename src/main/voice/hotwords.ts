import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/**
 * Curated high-frequency PoE2 CN & mixed terms for contextual biasing (hotwords).
 * Kept intentionally focused so modified_beam_search boosts domain terms without
 * over-biasing everyday speech.
 */
const CURATED_POE2_TERMS: readonly string[] = [
  // Currencies & orbs
  '神圣石',
  '崇高石',
  '混沌石',
  '瓦尔宝珠',
  '点金石',
  '富豪石',
  '无效石',
  '机会石',
  '增幅石',
  '蜕变石',
  '工匠石',
  '高阶工匠石',
  '完美工匠石',
  '低阶工匠石',
  '棱镜',
  '玻璃弹珠',
  '护甲片',
  '磨刀石',
  '魔镜',
  '金币',
  '通货',
  // Core mechanics & ailments
  '感电',
  '触电',
  '点燃',
  '冰冻',
  '冰缓',
  '中毒',
  '流血',
  '眩晕',
  '破甲',
  '暴击',
  '暴击率',
  '暴击几率',
  '暴击伤害',
  '爆伤',
  '投射物',
  '连锁',
  '穿透',
  '分裂',
  '精魂',
  '最大生命',
  '能量护盾',
  '符文结界',
  '护甲',
  '闪避',
  '格挡',
  '抗性',
  '元素抗性',
  '火焰抗性',
  '冰霜抗性',
  '闪电抗性',
  '混沌抗性',
  '移动速度',
  '攻击速度',
  '施法速度',
  '异常状态',
  '光环',
  '诅咒',
  '图腾',
  '召唤物',
  // Equipment & crafting
  '暗金',
  '传奇',
  '稀有',
  '魔法',
  '底材',
  '词缀',
  '前缀',
  '后缀',
  '物等',
  '物品等级',
  '腐化',
  '圣化',
  '分裂',
  '箭袋',
  '十字弩',
  '长杖',
  '权杖',
  '法杖',
  '魔杖',
  '引路石',
  '符文',
  '灵魂核心',
  '护符',
  '珠宝',
  // Classes, ascendancies & iconic skills/uniques
  '锐眼',
  '追猎者',
  '古灵使徒',
  '猎巫人',
  '泰坦',
  '术士',
  '时空',
  '风暴编织者',
  '武僧',
  '亚马逊',
  '升华',
  '基石',
  '天赋',
  '异灵之体',
  '猎首',
  '闪电箭',
  '冰霜射击',
  '冰霜之捷',
  '寒冰之捷',
  '闪电之捷',
  '灰烬之捷',
  '风舞者',
  '避雷针',
  '引雷针',
  '火花',
  '电弧',
  '彗星',
  // Trading & game verbs
  '国服市集',
  '立即购买',
  '一口价',
  '藏身处',
  '查价',
  '估价',
  '行情',
  '多少钱',
  '市集',
  '赛季',
  '流放之路',
  '降临',
  '瓦尔克拉斯',
  '征服者',
  '专家',
  '辅助宝石',
  '技能宝石',
  '技能等级',
  '投射物技能等级',
];

const CURATED_MIXED_TERMS: readonly string[] = [
  'DPS',
  'pDPS',
  'eDPS',
  'Headhunter',
  'Divine',
  'Exalted',
  'Chaos',
  'Shock',
  'Electrocute',
  'Waystone',
  'Deadeye',
  'Lumen',
];

const MAX_HOTWORDS = 260;

function loadVocabScores(bpeVocabPath: string): Map<string, number> {
  const map = new Map<string, number>();
  const lines = readFileSync(bpeVocabPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line) continue;
    const tabIdx = line.indexOf('\t');
    if (tabIdx <= 0) continue;
    const piece = line.slice(0, tabIdx);
    const score = Number.parseFloat(line.slice(tabIdx + 1));
    if (piece && Number.isFinite(score)) {
      map.set(piece, score);
    }
  }
  return map;
}

/**
 * Exact Viterbi SentencePiece encoder over sherpa-onnx `bpe.vocab`.
 * Matches X-ASR's tokenization where every Hanzi is space-separated so it gets `▁` prefixed.
 */
function encodeSentencePiece(phrase: string, vocab: Map<string, number>): string | null {
  const spaced = phrase
    .replace(/([\u4e00-\u9fff])/g, ' $1 ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return null;

  const s = `▁${spaced.replace(/ /g, '▁')}`;
  const n = s.length;
  const dp = new Float64Array(n + 1).fill(-Infinity);
  const back = new Int32Array(n + 1);
  dp[0] = 0;

  for (let i = 1; i <= n; i++) {
    const start = Math.max(0, i - 24);
    for (let j = start; j < i; j++) {
      const sub = s.slice(j, i);
      const score = vocab.get(sub);
      if (score === undefined) continue;
      const cand = dp[j] + score;
      if (cand > dp[i]) {
        dp[i] = cand;
        back[i] = j;
      }
    }
  }

  if (!Number.isFinite(dp[n])) return null;
  const out: string[] = [];
  for (let cur = n; cur > 0; cur = back[cur]) {
    out.push(s.slice(back[cur], cur));
  }
  out.reverse();
  return out.length > 0 ? out.join(' ') : null;
}

function encodeHotword(phrase: string, vocab: Map<string, number>): string | null {
  const direct = encodeSentencePiece(phrase, vocab);
  if (direct && !direct.split(' ').includes('▁')) return direct;
  const lowered = encodeSentencePiece(phrase.toLowerCase(), vocab);
  if (lowered && !lowered.split(' ').includes('▁')) return lowered;
  return direct ?? lowered;
}

function extractTradeDictTerms(tradeDictDbPath: string | null): string[] {
  if (!tradeDictDbPath || !existsSync(tradeDictDbPath)) return [];
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(tradeDictDbPath, { readOnly: true });
    const out: string[] = [];
    const leagueRows = db
      .prepare('SELECT id FROM leagues ORDER BY rowid LIMIT 12')
      .all() as Array<{ id: string }>;
    for (const r of leagueRows) {
      if (r.id) out.push(r.id.replace(/（.*?）/g, '').trim());
    }
    const uniqueRows = db
      .prepare(
        `SELECT DISTINCT name FROM items
         WHERE is_unique = 1 AND name IS NOT NULL AND LENGTH(name) BETWEEN 2 AND 5
         LIMIT 120`
      )
      .all() as Array<{ name: string }>;
    for (const r of uniqueRows) {
      if (r.name && !r.name.includes('[')) out.push(r.name.trim());
    }
    return out;
  } catch {
    return [];
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
  }
}

export function buildHotwordsFile(opts: {
  bpeVocabPath: string;
  tradeDictDbPath: string | null;
  outPath: string;
}): { count: number; outPath: string } {
  const vocab = loadVocabScores(opts.bpeVocabPath);
  const candidates = new Set<string>();

  for (const t of CURATED_POE2_TERMS) candidates.add(t);
  for (const t of CURATED_MIXED_TERMS) candidates.add(t);
  for (const t of extractTradeDictTerms(opts.tradeDictDbPath)) candidates.add(t);

  const encodedLines: string[] = [];
  const seenEncoded = new Set<string>();

  for (const raw of candidates) {
    if (encodedLines.length >= MAX_HOTWORDS) break;
    const encoded = encodeHotword(raw, vocab);
    if (!encoded || seenEncoded.has(encoded)) continue;
    seenEncoded.add(encoded);
    encodedLines.push(encoded);
  }

  writeFileSync(opts.outPath, `${encodedLines.join('\n')}\n`, 'utf8');
  return { count: encodedLines.length, outPath: opts.outPath };
}
