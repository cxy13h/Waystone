/**
 * Read-only 3-level Progressive Disclosure query store over data/poe2_knowledge.sqlite.
 */

import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

import type { KnowledgeSettings } from "./types";
import { buildFtsQuery, normalizeText } from "./tokenize";
import { cleanPoeMarkup } from "./textUtil";

const CN_TO_EN_TERMS: Record<string, readonly string[]> = {
  闪电箭: ["Lightning Arrow"],
  冰霜射击: ["Ice Shot"],
  火花: ["Spark"],
  电弧: ["Arc"],
  彗星: ["Comet"],
  避雷针: ["Lightning Rod"],
  引雷针: ["Lightning Rod"],
  毒箭: ["Poisonburst Arrow"],
  冰霜之捷: ["Herald of Ice"],
  寒冰之捷: ["Herald of Ice"],
  闪电之捷: ["Herald of Thunder"],
  灰烬之捷: ["Herald of Ash"],
  风舞者: ["Wind Dancer"],
  猎首: ["Headhunter"],
  异灵之体: ["Chaos Inoculation"],
  锐眼: ["Deadeye"],
  神圣石: ["Divine Orb"],
  崇高石: ["Exalted Orb"],
  混沌石: ["Chaos Orb"],
  投射物技能等级: ["Level of all Projectile Skills"],
  技能等级: ["Level of all"],
  感电: ["Shock"],
  触电: ["Electrocute", "Electrocution"],
  点燃: ["Ignite"],
  冰冻: ["Freeze"],
  冰缓: ["Chill"],
  中毒: ["Poison"],
  流血: ["Bleed"],
  眩晕: ["Stun", "Heavy Stun"],
  破甲: ["Armour Break"],
  冰结: ["Freeze"],
  暴击: ["Critical"],
  暴击率: ["Critical Hit Chance"],
  暴击几率: ["Critical Hit Chance"],
  爆伤: ["Critical Damage Bonus"],
  暴击伤害: ["Critical Damage Bonus"],
  投射物: ["Projectile"],
  连锁: ["Chain"],
  穿透: ["Pierce", "Penetration"],
  分裂: ["Fork", "Split"],
  溢出: ["Surpassing", "Surpassing Chance"],
  精魂: ["Spirit"],
  生命: ["Life"],
  最大生命: ["maximum Life"],
  生命上限: ["maximum Life"],
  魔力: ["Mana"],
  最大魔力: ["maximum Mana"],
  魔力上限: ["maximum Mana"],
  护甲: ["Armour"],
  闪避: ["Evasion"],
  能量护盾: ["Energy Shield"],
  符文结界: ["Ward"],
  抗性: ["Resistance"],
  元素抗性: ["Elemental Resistance"],
  火焰抗性: ["Fire Resistance"],
  冰霜抗性: ["Cold Resistance"],
  闪电抗性: ["Lightning Resistance"],
  混沌抗性: ["Chaos Resistance"],
  移动速度: ["Movement Speed"],
  攻击速度: ["Attack Speed"],
  施法速度: ["Cast Speed"],
  施放速度: ["Cast Speed"],
  火焰: ["Fire"],
  冰霜: ["Cold"],
  寒冰: ["Cold"],
  闪电: ["Lightning"],
  混沌: ["Chaos"],
  物理: ["Physical"],
  元素: ["Elemental"],
  异常状态: ["Ailment"],
  光环: ["Aura"],
  诅咒: ["Curse"],
  图腾: ["Totem"],
  召唤: ["Minion"],
  召唤物: ["Minion"],
  法术: ["Spell"],
  攻击: ["Attack"],
  弓: ["Bow"],
  十字弩: ["Crossbow"],
  长杖: ["Quarterstaff"],
  法杖: ["Wand", "Staff"],
  魔杖: ["Wand"],
  权杖: ["Sceptre"],
  长矛: ["Spear"],
  盾牌: ["Shield"],
  箭袋: ["Quiver"],
  鞋子: ["Boots"],
  手套: ["Gloves"],
  头盔: ["Helmet"],
  胸甲: ["Body Armour"],
  项链: ["Amulet"],
  戒指: ["Ring"],
  腰带: ["Belt"],
  药剂: ["Flask"],
  护符: ["Charm"],
  珠宝: ["Jewel"],
  符文: ["Rune"],
  灵魂核心: ["Soul Core"],
  引路石: ["Waystone"],
  腐化: ["Corrupted"],
  圣化: ["Sanctified"],
  升华: ["Ascendancy"],
  基石: ["Keystone"],
  天赋: ["Passive"],
  暗金: ["Unique"],
  传奇: ["Unique"],
  不死: ["Undead"],
  亡灵: ["Undead"],
  护盾: ["Energy Shield"],
  偷取: ["Leech"],
  格挡: ["Block"],
  闪现: ["Blink"],
  闪烁: ["Blink"],
  翻滚: ["Dodge Roll"],
  命中: ["Accuracy"],
  稀有度: ["Rarity"],
};

const CN_SYNONYMS: Record<string, readonly string[]> = {
  最大生命: ["生命上限"],
  生命上限: ["最大生命"],
  最大魔力: ["魔力上限"],
  魔力上限: ["最大魔力"],
  冰霜之捷: ["寒冰之捷"],
  寒冰之捷: ["冰霜之捷"],
  避雷针: ["引雷针"],
  引雷针: ["避雷针"],
  暴击几率: ["暴击率"],
  暴击率: ["暴击几率"],
};

const SORTED_GLOSSARY = Object.entries(CN_TO_EN_TERMS).sort((a, b) => b[0].length - a[0].length);

interface EntityRow {
  canonical_id: string;
  entity_type: string;
  subtype: string;
  category: string;
  name_en: string;
  name_cn: string;
  name_tw: string;
  summary: string;
  tags_json: string;
  detail_json?: string;
  source: string;
  patch_version: string;
}

interface StatBiRow {
  stat_id: string;
  group_id: string;
  type: string;
  text_en: string | null;
  text_cn: string | null;
  text_tw: string | null;
  source: string;
}

interface ModRow {
  mod_id: string;
  name: string;
  domain: string;
  generation_type: string;
  required_level: number;
  groups_json: string;
  implicit_tags_json: string;
  stats_json: string;
  spawn_weights_json: string;
  detail_json: string;
}

interface WikiRow {
  doc_id: string;
  title: string;
  doc_type: string;
  summary: string;
  sections_json: string;
  content_text?: string;
  wiki_url: string;
  license: string;
}

export class KnowledgeStore {
  readonly settings: KnowledgeSettings;
  readonly dbPath: string;

  constructor(settings: KnowledgeSettings) {
    this.settings = settings;
    this.dbPath = settings.dbPath;
  }

  private open(): DatabaseSync {
    if (!fs.existsSync(this.dbPath)) {
      throw new Error(`知识库尚未构建 (${this.dbPath})，请先运行同步。`);
    }
    const db = new DatabaseSync(this.dbPath, { readOnly: true });
    db.exec("PRAGMA busy_timeout=5000;");
    return db;
  }

  isBuilt(): boolean {
    if (!fs.existsSync(this.dbPath)) return false;
    try {
      const db = new DatabaseSync(this.dbPath, { readOnly: true });
      try {
        return Boolean(db.prepare("SELECT 1 FROM meta WHERE key = 'built_at'").get());
      } finally {
        db.close();
      }
    } catch {
      return false;
    }
  }

  private expandQueries(query: string): string[] {
    const q = normalizeText(query).replace(/^[+-]+/, "").trim();
    if (!q) return [];
    const expanded: string[] = [q];
    for (const alt of CN_SYNONYMS[q] || []) {
      const na = normalizeText(alt);
      if (!expanded.includes(na)) expanded.push(na);
    }
    if (q in CN_TO_EN_TERMS) {
      for (const alt of CN_TO_EN_TERMS[q]) {
        const na = normalizeText(alt);
        if (!expanded.includes(na)) expanded.push(na);
      }
      return expanded.slice(0, 8);
    }
    let working = q;
    let changed = false;
    for (const [cn, ens] of SORTED_GLOSSARY) {
      if (working.includes(cn)) {
        working = working.replaceAll(cn, ` ${ens[0]} `);
        changed = true;
      }
    }
    if (changed) {
      const nw = normalizeText(working);
      if (nw && !expanded.includes(nw)) expanded.push(nw);
    }
    return expanded.slice(0, 8);
  }

  getCatalog(): Record<string, unknown> {
    const db = this.open();
    try {
      const metaRows = db.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>;
      const meta = Object.fromEntries(metaRows.map((r) => [String(r.key), String(r.value)]));
      const topicRows = db
        .prepare("SELECT entity_type, subtype, category, count FROM topics ORDER BY entity_type, count DESC")
        .all() as Array<{ entity_type: string; subtype: string; category: string; count: number }>;

      const byType: Record<
        string,
        { total: number; subtypes: Record<string, number>; top_categories: Array<{ subtype: string; category: string; count: number }> }
      > = {};
      for (const r of topicRows) {
        const b = (byType[r.entity_type] ??= { total: 0, subtypes: {}, top_categories: [] });
        const cnt = Number(r.count);
        b.total += cnt;
        b.subtypes[r.subtype] = (b.subtypes[r.subtype] || 0) + cnt;
        if (r.category) b.top_categories.push({ subtype: r.subtype, category: r.category, count: cnt });
      }
      for (const b of Object.values(byType)) {
        b.top_categories = b.top_categories.sort((a, c) => c.count - a.count).slice(0, 40);
      }

      const ascRows = db
        .prepare(
          "SELECT canonical_id, name_en, category, subtype FROM entities WHERE entity_type = 'ascendancy' ORDER BY CASE WHEN subtype = 'unused' THEN 1 ELSE 0 END, category, name_en",
        )
        .all() as Array<{ canonical_id: string; name_en: string; category: string; subtype: string }>;
      const ascendancies = ascRows.map((r) => ({
        canonical_id: r.canonical_id,
        id: r.canonical_id.split(":", 2)[1],
        name_en: r.name_en,
        base_class: r.category,
        subtype: r.subtype,
      }));

      const classes = db
        .prepare("SELECT canonical_id, name_en, summary FROM entities WHERE entity_type = 'class' ORDER BY name_en")
        .all();
      const modDomains = db
        .prepare("SELECT domain, generation_type, COUNT(*) AS count FROM mods GROUP BY domain, generation_type ORDER BY count DESC LIMIT 40")
        .all();
      const poolClasses = (
        db.prepare("SELECT item_class FROM mod_pools ORDER BY item_class").all() as Array<{ item_class: string }>
      ).map((r) => r.item_class);
      const statGroups = db
        .prepare("SELECT group_id AS 'group', COUNT(*) AS count FROM stat_bilingual GROUP BY group_id ORDER BY count DESC")
        .all();

      const wikiByType: Record<string, number> = {};
      try {
        const wrows = db
          .prepare("SELECT doc_type, COUNT(*) AS cnt FROM wiki_docs GROUP BY doc_type ORDER BY cnt DESC")
          .all() as Array<{ doc_type: string; cnt: number }>;
        for (const r of wrows) wikiByType[r.doc_type] = Number(r.cnt);
      } catch {
        // older db without wiki_docs
      }

      return {
        meta,
        patch_version: meta.patch_version || "unknown",
        entity_types: byType,
        classes,
        ascendancies,
        mod_domains: modDomains,
        mod_pool_item_classes: poolClasses,
        stat_bilingual_groups: statGroups,
        wiki_docs: {
          total: Object.values(wikiByType).reduce((a, b) => a + b, 0),
          by_type: wikiByType,
        },
      };
    } finally {
      db.close();
    }
  }

  browseCategory(
    entityType: string,
    opts: { category?: string | null; subtype?: string | null; offset?: number; limit?: number } = {},
  ): Record<string, unknown> {
    const limit = Math.min(1000, Math.max(1, opts.limit ?? 100));
    const offset = Math.max(0, opts.offset ?? 0);
    const where = ["entity_type = ?"];
    const params: Array<string | number> = [entityType];
    if (opts.category) {
      where.push("category = ?");
      params.push(opts.category);
    }
    if (opts.subtype) {
      where.push("subtype = ?");
      params.push(opts.subtype);
    }
    const clause = where.join(" AND ");
    const db = this.open();
    try {
      const total = Number(
        (db.prepare(`SELECT COUNT(*) AS c FROM entities WHERE ${clause}`).get(...params) as { c: number }).c,
      );
      const rows = db
        .prepare(
          `SELECT canonical_id, entity_type, subtype, category, name_en, name_cn, name_tw, summary, tags_json, source, patch_version
           FROM entities WHERE ${clause}
           ORDER BY CASE subtype WHEN 'debug' THEN 3 WHEN 'hideout' THEN 2 WHEN 'hidden' THEN 2 WHEN 'unused' THEN 3 ELSE 0 END, name_en COLLATE NOCASE
           LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset) as unknown as EntityRow[];
      return {
        entity_type: entityType,
        category: opts.category ?? null,
        subtype: opts.subtype ?? null,
        total,
        offset,
        limit,
        results: rows.map((r) => this.formatEntitySummary(r)),
      };
    } finally {
      db.close();
    }
  }

  searchEntities(
    query: string,
    opts: { entityTypes?: string[] | null; category?: string | null; limit?: number } = {},
  ): Record<string, unknown> {
    const qRaw = query.trim();
    if (!qRaw) {
      return { query, expanded_queries: [], count: 0, results: [], cn_trade_items: [], tw_trade_items: [] };
    }
    const limit = Math.min(500, Math.max(1, opts.limit ?? 50));
    const expanded = this.expandQueries(qRaw);
    const candidates = new Map<string, EntityRow>();
    const cnHits: Array<Record<string, unknown>> = [];
    const twHits: Array<Record<string, unknown>> = [];

    let extraSql = "";
    const extraParams: string[] = [];
    if (opts.entityTypes && opts.entityTypes.length > 0) {
      extraSql += ` AND e.entity_type IN (${opts.entityTypes.map(() => "?").join(",")})`;
      extraParams.push(...opts.entityTypes);
    }
    if (opts.category) {
      extraSql += " AND e.category = ?";
      extraParams.push(opts.category);
    }

    const db = this.open();
    try {
      for (const sq of expanded) {
        const exactRows = db
          .prepare(
            `SELECT e.canonical_id, e.entity_type, e.subtype, e.category, e.name_en, e.name_cn, e.name_tw, e.summary, e.tags_json, e.source, e.patch_version
             FROM entities e
             WHERE (LOWER(e.canonical_id) = ? OR LOWER(e.name_en) = ? OR LOWER(e.name_cn) = ? OR LOWER(e.name_tw) = ?)
             ${extraSql} LIMIT 50`,
          )
          .all(sq, sq, sq, sq, ...extraParams) as unknown as EntityRow[];
        for (const r of exactRows) candidates.set(r.canonical_id, r);

        const pat = `%${sq}%`;
        const subRows = db
          .prepare(
            `SELECT e.canonical_id, e.entity_type, e.subtype, e.category, e.name_en, e.name_cn, e.name_tw, e.summary, e.tags_json, e.source, e.patch_version
             FROM entities e
             WHERE (LOWER(e.name_en) LIKE ? OR LOWER(e.name_cn) LIKE ? OR LOWER(e.name_tw) LIKE ? OR LOWER(e.summary) LIKE ?)
             ${extraSql} LIMIT 120`,
          )
          .all(pat, pat, pat, pat, ...extraParams) as unknown as EntityRow[];
        for (const r of subRows) {
          if (!candidates.has(r.canonical_id)) candidates.set(r.canonical_id, r);
        }

        const ftsQ = buildFtsQuery(sq);
        if (ftsQ) {
          try {
            const frows = db
              .prepare(
                `SELECT e.canonical_id, e.entity_type, e.subtype, e.category, e.name_en, e.name_cn, e.name_tw, e.summary, e.tags_json, e.source, e.patch_version
                 FROM entities_fts f JOIN entities e ON e.canonical_id = f.canonical_id
                 WHERE entities_fts MATCH ? ${extraSql} LIMIT 120`,
              )
              .all(ftsQ, ...extraParams) as unknown as EntityRow[];
            for (const r of frows) {
              if (!candidates.has(r.canonical_id)) candidates.set(r.canonical_id, r);
            }
          } catch {
            // ignore
          }
        }
      }

      if (
        !opts.entityTypes ||
        opts.entityTypes.some((t) => t === "base_item" || t === "unique" || t === "skill_gem")
      ) {
        const normRaw = normalizeText(qRaw);
        const terms = [normRaw, ...(CN_SYNONYMS[normRaw] || []).map(normalizeText)];
        const queryTradeTbl = (tbl: "cn_trade_items" | "tw_trade_items", out: Array<Record<string, unknown>>) => {
          const seen = new Set<string>();
          for (const t of terms) {
            const pat = `%${t}%`;
            try {
              const rows = db
                .prepare(
                  `SELECT category_id, category_label, type, name, display_text, is_unique, disc
                   FROM ${tbl}
                   WHERE LOWER(display_text) LIKE ? OR LOWER(type) LIKE ? OR LOWER(COALESCE(name, '')) LIKE ?
                   ORDER BY is_unique DESC, LENGTH(display_text) LIMIT 25`,
                )
                .all(pat, pat, pat) as Array<{
                category_id: string;
                category_label: string;
                type: string;
                name: string | null;
                display_text: string;
                is_unique: number;
                disc: string | null;
              }>;
              for (const r of rows) {
                const k = `${r.category_id}|${r.display_text}`;
                if (seen.has(k)) continue;
                seen.add(k);
                out.push({
                  category: r.category_id,
                  category_label: r.category_label,
                  type: r.type,
                  name: r.name,
                  text: r.display_text,
                  unique: Boolean(r.is_unique),
                  ...(r.disc ? { disc: r.disc } : {}),
                });
              }
            } catch {
              // ignore if table absent
            }
          }
        };
        queryTradeTbl("cn_trade_items", cnHits);
        queryTradeTbl("tw_trade_items", twHits);
      }
    } finally {
      db.close();
    }

    const typePri: Record<string, number> = {
      keyword: 0,
      skill_gem: 1,
      ascendancy: 2,
      class: 2,
      passive: 3,
      unique: 4,
      augment: 5,
      buff: 6,
      base_item: 7,
      world_area: 8,
      skill: 9,
    };

    const score = (r: EntityRow): number[] => {
      const cidL = r.canonical_id.toLowerCase();
      const ne = normalizeText(r.name_en);
      const nc = normalizeText(r.name_cn);
      const nt = normalizeText(r.name_tw);
      const exact =
        expanded.includes(ne) || (nc && expanded.includes(nc)) || (nt && expanded.includes(nt))
          ? 0
          : expanded.some((sq) => ne.includes(sq) || (nc && nc.includes(sq)) || (nt && nt.includes(sq)))
            ? 1
            : 2;
      const hiddenPen = ["hidden", "unreleased", "unused", "debug", "small"].includes(r.subtype) ? 1 : 0;
      const uniqGemPen = cidL.includes("skillgemunique") || cidL.includes("triggered") ? 1 : 0;
      const tp = typePri[r.entity_type] ?? 20;
      const hasDesc = r.summary.trim() ? 0 : 1;
      return [exact, hiddenPen, uniqGemPen, tp, hasDesc, ne.length];
    };

    const ranked = Array.from(candidates.values())
      .sort((a, b) => {
        const sa = score(a);
        const sb = score(b);
        for (let i = 0; i < sa.length; i++) {
          if (sa[i] !== sb[i]) return sa[i] - sb[i];
        }
        return 0;
      })
      .slice(0, limit);

    return {
      query: qRaw,
      expanded_queries: expanded,
      count: ranked.length,
      total_candidates: candidates.size,
      results: ranked.map((r) => this.formatEntitySummary(r)),
      cn_trade_items: cnHits,
      tw_trade_items: twHits,
    };
  }

  searchBilingualStats(
    query: string,
    opts: { group?: string | null; limit?: number } = {},
  ): Record<string, unknown> {
    const q = normalizeText(query);
    if (!q) return { query, count: 0, results: [] };
    const limit = Math.min(500, Math.max(1, opts.limit ?? 50));
    const group = opts.group || null;
    const expanded = this.expandQueries(q);
    const candidates = new Map<string, StatBiRow>();

    const db = this.open();
    try {
      const exact = db.prepare("SELECT * FROM stat_bilingual WHERE stat_id = ?").get(query.trim()) as
        | StatBiRow
        | undefined;
      if (exact && (!group || exact.group_id === group)) {
        return { query, count: 1, results: [this.formatStatBi(exact)] };
      }

      for (const sq of expanded) {
        const pat = `%${sq}%`;
        const rows = (
          group
            ? db
                .prepare(
                  `SELECT * FROM stat_bilingual
                   WHERE (LOWER(COALESCE(text_en,'')) LIKE ? OR LOWER(COALESCE(text_cn,'')) LIKE ? OR LOWER(COALESCE(text_tw,'')) LIKE ?)
                     AND group_id = ? LIMIT 120`,
                )
                .all(pat, pat, pat, group)
            : db
                .prepare(
                  `SELECT * FROM stat_bilingual
                   WHERE (LOWER(COALESCE(text_en,'')) LIKE ? OR LOWER(COALESCE(text_cn,'')) LIKE ? OR LOWER(COALESCE(text_tw,'')) LIKE ?)
                   LIMIT 120`,
                )
                .all(pat, pat, pat)
        ) as unknown as StatBiRow[];
        for (const r of rows) candidates.set(r.stat_id, r);

        const ftsQ = buildFtsQuery(sq);
        if (ftsQ) {
          try {
            const frows = (
              group
                ? db
                    .prepare(
                      `SELECT s.* FROM stat_bilingual_fts f JOIN stat_bilingual s ON s.stat_id = f.stat_id
                       WHERE stat_bilingual_fts MATCH ? AND s.group_id = ? LIMIT 120`,
                    )
                    .all(ftsQ, group)
                : db
                    .prepare(
                      `SELECT s.* FROM stat_bilingual_fts f JOIN stat_bilingual s ON s.stat_id = f.stat_id
                       WHERE stat_bilingual_fts MATCH ? LIMIT 120`,
                    )
                    .all(ftsQ)
            ) as unknown as StatBiRow[];
            for (const r of frows) {
              if (!candidates.has(r.stat_id)) candidates.set(r.stat_id, r);
            }
          } catch {
            // ignore
          }
        }
      }
    } finally {
      db.close();
    }

    const wantsAlloc = q.includes("allocates") || q.includes("配置") || q.includes("涂油");
    const grpRank: Record<string, number> = {
      pseudo: 0,
      explicit: 1,
      implicit: 2,
      rune: 3,
      crafted: 4,
      fractured: 5,
      desecrated: 6,
      enchant: 7,
      sanctum: 8,
      skill: 9,
    };

    const ranked = Array.from(candidates.values())
      .sort((a, b) => {
        const s = (r: StatBiRow) => {
          const te = normalizeText(r.text_en || "");
          const tc = normalizeText(r.text_cn || "");
          const tt = normalizeText(r.text_tw || "");
          const allocPen = !wantsAlloc && r.stat_id.startsWith("enchant.stat_2954116742|") ? 1 : 0;
          const phraseHit = expanded.some((sq) => tc.includes(sq) || tt.includes(sq) || te.includes(sq)) ? 0 : 1;
          const covPen = r.source === "all" ? 0 : r.source.includes("+") ? 1 : 2;
          const gp = grpRank[r.group_id] ?? 20;
          return [allocPen, phraseHit, covPen, gp, (tc || tt || te).length];
        };
        const sa = s(a);
        const sb = s(b);
        for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sa[i] - sb[i];
        return 0;
      })
      .slice(0, limit);

    return { query, expanded_queries: expanded, count: ranked.length, results: ranked.map((r) => this.formatStatBi(r)) };
  }

  searchMods(
    query: string,
    opts: {
      domain?: string | null;
      generationType?: string | null;
      tag?: string | null;
      maxReqLevel?: number | null;
      limit?: number;
    } = {},
  ): Record<string, unknown> {
    const q = normalizeText(query);
    const limit = Math.min(500, Math.max(1, opts.limit ?? 60));
    const expanded = q ? this.expandQueries(q) : [];

    const where: string[] = [];
    const extraParams: Array<string | number> = [];
    if (opts.domain) {
      where.push("m.domain = ?");
      extraParams.push(opts.domain);
    }
    if (opts.generationType) {
      where.push("m.generation_type = ?");
      extraParams.push(opts.generationType);
    }
    if (opts.tag) {
      where.push("(LOWER(m.implicit_tags_json) LIKE ? OR LOWER(m.spawn_weights_json) LIKE ?)");
      const tp = `%${opts.tag.toLowerCase()}%`;
      extraParams.push(tp, tp);
    }
    if (opts.maxReqLevel !== undefined && opts.maxReqLevel !== null) {
      where.push("m.required_level <= ?");
      extraParams.push(opts.maxReqLevel);
    }
    const extraSql = where.length > 0 ? ` AND ${where.join(" AND ")}` : "";

    const candidates = new Map<string, ModRow>();
    const db = this.open();
    try {
      if (expanded.length === 0) {
        const rows = db
          .prepare(`SELECT * FROM mods m WHERE 1=1 ${extraSql} ORDER BY m.required_level DESC LIMIT ?`)
          .all(...extraParams, limit) as unknown as ModRow[];
        for (const r of rows) candidates.set(r.mod_id, r);
      } else {
        for (const sq of expanded) {
          const pat = `%${sq.replace(/\s+/g, "")}%`;
          const patSp = `%${sq}%`;
          const rows = db
            .prepare(
              `SELECT * FROM mods m
               WHERE (LOWER(m.mod_id) LIKE ? OR LOWER(m.name) LIKE ? OR LOWER(m.groups_json) LIKE ? OR LOWER(m.stats_json) LIKE ? OR LOWER(m.detail_json) LIKE ?)
               ${extraSql} LIMIT 200`,
            )
            .all(pat, patSp, pat, pat, patSp, ...extraParams) as unknown as ModRow[];
          for (const r of rows) candidates.set(r.mod_id, r);

          const ftsQ = buildFtsQuery(sq);
          if (ftsQ) {
            try {
              const frows = db
                .prepare(
                  `SELECT m.* FROM mods_fts f JOIN mods m ON m.mod_id = f.mod_id
                   WHERE mods_fts MATCH ? ${extraSql} LIMIT 200`,
                )
                .all(ftsQ, ...extraParams) as unknown as ModRow[];
              for (const r of frows) {
                if (!candidates.has(r.mod_id)) candidates.set(r.mod_id, r);
              }
            } catch {
              // ignore
            }
          }
        }
      }
    } finally {
      db.close();
    }

    const ranked = Array.from(candidates.values())
      .sort((a, b) => {
        const score = (r: ModRow) => {
          const domPen = r.domain === "item" ? 0 : 1;
          const det = JSON.parse(r.detail_json) as { text?: string };
          const mtxt = normalizeText(cleanPoeMarkup(det.text || ""));
          const midL = r.mod_id.toLowerCase();
          const mgrpL = r.groups_json.toLowerCase();
          const hitTier =
            expanded.length === 0
              ? 0
              : expanded.some((sq) => mtxt.includes(sq))
                ? 0
                : expanded.some((sq) => midL.includes(sq.replace(/\s+/g, "")) || mgrpL.includes(sq.replace(/\s+/g, "")))
                  ? 1
                  : 2;
          return [hitTier, domPen, mtxt ? mtxt.length : 999, Number(r.required_level)];
        };
        const sa = score(a);
        const sb = score(b);
        for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sa[i] - sb[i];
        return a.mod_id.localeCompare(b.mod_id);
      })
      .slice(0, limit);

    return {
      query,
      expanded_queries: expanded,
      count: ranked.length,
      note: "PoE2 基础打造词缀权重主要在服务端计算，客户端导出的 spawn_weights 仅反映标签匹配资格。",
      results: ranked.map((r) => this.formatModRow(r)),
    };
  }

  getModPool(
    itemClassOrBase: string,
    opts: { generationType?: string | null; group?: string | null; limit?: number } = {},
  ): Record<string, unknown> {
    const target = itemClassOrBase.trim();
    if (!target) return { found: false, error: "item_class_or_base 不能为空。" };
    const expanded = this.expandQueries(target);
    const limit = Math.min(1000, Math.max(1, opts.limit ?? 200));

    const db = this.open();
    try {
      type PoolRow = { item_class: string; bases_json: string; groups_json: string };
      let row: PoolRow | undefined;
      for (const cand of [target, ...expanded]) {
        row = db
          .prepare("SELECT * FROM mod_pools WHERE LOWER(item_class) = LOWER(?) LIMIT 1")
          .get(cand) as PoolRow | undefined;
        if (row) break;
      }
      if (!row) {
        for (const cand of [target, ...expanded]) {
          const bi = db
            .prepare(
              "SELECT category FROM entities WHERE entity_type = 'base_item' AND (LOWER(name_en) = LOWER(?) OR canonical_id = ?) LIMIT 1",
            )
            .get(cand, cand) as { category: string } | undefined;
          if (bi) {
            row = db
              .prepare("SELECT * FROM mod_pools WHERE LOWER(item_class) = LOWER(?) OR LOWER(item_class) = LOWER(?) LIMIT 1")
              .get(bi.category, `${bi.category}s`) as PoolRow | undefined;
            if (row) break;
          }
        }
      }
      if (!row) {
        for (const cand of [target, ...expanded]) {
          row = db
            .prepare("SELECT * FROM mod_pools WHERE LOWER(item_class) LIKE ? LIMIT 1")
            .get(`%${cand.toLowerCase()}%`) as PoolRow | undefined;
          if (row) break;
        }
      }
      if (!row) {
        const avail = (
          db.prepare("SELECT item_class FROM mod_pools ORDER BY item_class").all() as Array<{ item_class: string }>
        ).map((r) => r.item_class);
        return { found: false, query: target, available_item_classes: avail };
      }

      const groupsRaw = JSON.parse(row.groups_json) as Record<
        string,
        Record<string, Record<string, Record<string, number>>>
      >;
      const bases = JSON.parse(row.bases_json) as string[];
      const collected = new Map<string, Array<{ mod_id: string; pool_level: number; tag_combo: string }>>();
      const allModIds = new Set<string>();

      for (const [tagCombo, genMap] of Object.entries(groupsRaw)) {
        if (!genMap || typeof genMap !== "object") continue;
        for (const [gtype, modGroups] of Object.entries(genMap)) {
          if (opts.generationType && gtype !== opts.generationType) continue;
          if (!modGroups || typeof modGroups !== "object") continue;
          for (const [gname, modDict] of Object.entries(modGroups)) {
            if (opts.group && !gname.toLowerCase().includes(opts.group.toLowerCase())) continue;
            if (!modDict || typeof modDict !== "object") continue;
            const bk = `${gtype}:${gname}`;
            const existing = collected.get(bk) ?? [];
            const seen = new Set(existing.map((x) => x.mod_id));
            for (const [mid, lvl] of Object.entries(modDict)) {
              if (!seen.has(mid)) {
                existing.push({ mod_id: mid, pool_level: Number(lvl), tag_combo: tagCombo });
                seen.add(mid);
                allModIds.add(mid);
              }
            }
            collected.set(bk, existing);
          }
        }
      }

      const modDetails = new Map<string, Record<string, unknown>>();
      const idList = Array.from(allModIds).sort();
      for (let i = 0; i < idList.length; i += 400) {
        const chunk = idList.slice(i, i + 400);
        const ph = chunk.map(() => "?").join(",");
        const mrows = db
          .prepare(`SELECT mod_id, name, required_level, stats_json, implicit_tags_json FROM mods WHERE mod_id IN (${ph})`)
          .all(...chunk) as Array<{
          mod_id: string;
          name: string;
          required_level: number;
          stats_json: string;
          implicit_tags_json: string;
        }>;
        for (const mr of mrows) {
          modDetails.set(mr.mod_id, {
            name: mr.name,
            required_level: Number(mr.required_level),
            stats: JSON.parse(mr.stats_json),
            implicit_tags: JSON.parse(mr.implicit_tags_json),
          });
        }
      }

      const hydrated: Record<string, unknown[]> = {};
      for (const [bk, items] of Array.from(collected.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(0, limit)) {
        hydrated[bk] = items
          .sort((a, b) => a.pool_level - b.pool_level)
          .map((it) => ({ ...it, ...(modDetails.get(it.mod_id) || {}) }));
      }

      return {
        found: true,
        resolved_from: target,
        item_class: row.item_class,
        bases_count: bases.length,
        sample_bases: bases,
        total_affix_groups: collected.size,
        returned_affix_groups: Object.keys(hydrated).length,
        note: "PoE2 基础打造词缀权重主要在服务端计算；此处返回合法词缀组、等阶、需求等级与词缀数值区间。",
        pools: hydrated,
      };
    } finally {
      db.close();
    }
  }

  getEntityDetail(canonicalId: string, includeRelated = true): Record<string, unknown> | null {
    const db = this.open();
    try {
      const row = db.prepare("SELECT * FROM entities WHERE canonical_id = ?").get(canonicalId) as
        | EntityRow
        | undefined;
      if (!row || !row.detail_json) return null;
      const detail = JSON.parse(row.detail_json) as Record<string, unknown>;
      const result: Record<string, unknown> = {
        canonical_id: row.canonical_id,
        entity_type: row.entity_type,
        subtype: row.subtype,
        category: row.category,
        name_en: row.name_en,
        name_cn: row.name_cn,
        name_tw: row.name_tw,
        summary: row.summary,
        tags: JSON.parse(row.tags_json),
        source: row.source,
        patch_version: row.patch_version,
        detail,
      };
      if (!includeRelated) return result;

      const related: Record<string, unknown> = {};
      const et = row.entity_type;

      if (et === "skill_gem") {
        const granted: unknown[] = [];
        for (const sid of (Array.isArray(detail.grants_skills) ? detail.grants_skills : []) as string[]) {
          const sr = db
            .prepare("SELECT canonical_id, name_en, detail_json FROM entities WHERE canonical_id = ?")
            .get(`skill:${sid}`) as { canonical_id: string; name_en: string; detail_json: string } | undefined;
          if (sr) granted.push({ canonical_id: sr.canonical_id, name_en: sr.name_en, detail: JSON.parse(sr.detail_json) });
        }
        if (granted.length > 0) related.granted_skills = granted;

        const recs: unknown[] = [];
        for (const gid of (Array.isArray(detail.recommended_supports) ? detail.recommended_supports : []) as string[]) {
          const gr = db
            .prepare("SELECT canonical_id, name_en, subtype, summary FROM entities WHERE canonical_id = ?")
            .get(`gem:${gid}`);
          if (gr) recs.push(gr);
        }
        if (recs.length > 0) related.recommended_supports = recs;
      } else if (et === "passive") {
        const ascId = String(detail.ascendancyId || "");
        if (ascId) {
          const ar = db
            .prepare("SELECT canonical_id, name_en, summary FROM entities WHERE canonical_id = ?")
            .get(`ascendancy:${ascId}`);
          if (ar) related.ascendancy = ar;
        }
        const refs: Array<[string, string]> = [];
        for (const id of (Array.isArray(detail.out) ? detail.out : []) as unknown[]) refs.push(["out", String(id)]);
        for (const id of (Array.isArray(detail.in) ? detail.in : []) as unknown[]) refs.push(["in", String(id)]);
        for (const c of (Array.isArray(detail.connections) ? detail.connections : []) as Array<Record<string, unknown>>) {
          if (c && c.to !== undefined && c.to !== null) refs.push(["link", String(c.to)]);
        }
        const seen = new Set<string>();
        const neighbors: unknown[] = [];
        for (const [dir, rawId] of refs) {
          const nid = `passive:${rawId}`;
          if (seen.has(nid)) continue;
          const nr = db
            .prepare("SELECT canonical_id, name_en, name_cn, name_tw, subtype, summary FROM entities WHERE canonical_id = ?")
            .get(nid) as Record<string, unknown> | undefined;
          if (nr) {
            seen.add(nid);
            neighbors.push({ direction: dir, ...nr });
          }
        }
        if (neighbors.length > 0) related.connected_nodes = neighbors;
      } else if (et === "ascendancy") {
        const aid = row.canonical_id.split(":", 2)[1];
        related.ascendancy_nodes = db
          .prepare(
            "SELECT canonical_id, name_en, name_cn, name_tw, subtype, summary FROM entities WHERE entity_type = 'passive' AND category = ? ORDER BY subtype, name_en",
          )
          .all(aid);
      } else if (et === "base_item") {
        const imps = Array.isArray(detail.implicits) ? (detail.implicits as string[]) : [];
        if (imps.length > 0) {
          const ph = imps.map(() => "?").join(",");
          const rows = db
            .prepare(`SELECT mod_id, name, required_level, stats_json FROM mods WHERE mod_id IN (${ph})`)
            .all(...imps) as Array<{ mod_id: string; name: string; required_level: number; stats_json: string }>;
          related.implicits_resolved = rows.map((m) => ({
            mod_id: m.mod_id,
            name: m.name,
            required_level: Number(m.required_level),
            stats: JSON.parse(m.stats_json),
          }));
        }
      } else if (et === "keyword" || et === "buff") {
        const lterms = Array.isArray(detail.linked_terms) ? (detail.linked_terms as string[]) : [];
        const seen = new Set<string>([row.canonical_id]);
        const linked: unknown[] = [];
        for (const lt of lterms) {
          const lr = db
            .prepare(
              `SELECT canonical_id, entity_type, name_en, summary FROM entities
               WHERE entity_type IN ('keyword','buff') AND (LOWER(canonical_id) = LOWER(?) OR LOWER(name_en) = LOWER(?))
               ORDER BY CASE WHEN entity_type = 'keyword' THEN 0 ELSE 1 END LIMIT 1`,
            )
            .get(`keyword:${lt}`, lt) as { canonical_id: string } | undefined;
          if (lr && !seen.has(lr.canonical_id)) {
            seen.add(lr.canonical_id);
            linked.push(lr);
          }
        }
        if (linked.length > 0) related.linked_mechanics = linked;
      } else if (et === "world_area") {
        const conns = Array.from(new Set((Array.isArray(detail.connections) ? detail.connections : []).map(String)));
        const areas: unknown[] = [];
        for (const cid of conns) {
          const ar = db
            .prepare("SELECT canonical_id, name_en, category, summary FROM entities WHERE canonical_id = ?")
            .get(`area:${cid}`);
          if (ar) areas.push(ar);
        }
        if (areas.length > 0) related.connected_areas = areas;
      }

      if (Object.keys(related).length > 0) result.related = related;
      return result;
    } finally {
      db.close();
    }
  }

  getEntitiesBatch(canonicalIds: string[], includeRelated = false): Record<string, unknown> {
    const ids = Array.from(new Set(canonicalIds.map((x) => x.trim()).filter(Boolean)));
    const found: unknown[] = [];
    const missing: string[] = [];
    for (const cid of ids) {
      const ent = this.getEntityDetail(cid, includeRelated);
      if (ent) found.push(ent);
      else missing.push(cid);
    }
    return { requested: ids.length, found_count: found.length, missing, entities: found };
  }

  lookupKeywords(terms: string[]): Record<string, unknown> {
    const results: Record<string, unknown[]> = {};
    const db = this.open();
    try {
      for (const raw of Array.from(new Set(terms.map((t) => t.trim()).filter(Boolean)))) {
        const expanded = this.expandQueries(raw);
        const exactRows: EntityRow[] = [];
        for (const sq of expanded) {
          const rows = db
            .prepare(
              `SELECT canonical_id, entity_type, subtype, name_en, summary, detail_json FROM entities
               WHERE entity_type IN ('keyword', 'buff') AND (LOWER(name_en) = ? OR LOWER(canonical_id) = ?)
               ORDER BY CASE WHEN entity_type = 'keyword' THEN 0 ELSE 1 END, CASE WHEN subtype = 'hidden' THEN 1 ELSE 0 END, LENGTH(name_en)
               LIMIT 6`,
            )
            .all(sq, `keyword:${sq}`) as unknown as EntityRow[];
          exactRows.push(...rows);
        }

        const chosen = exactRows.length > 0 ? exactRows : [];
        if (chosen.length === 0) {
          for (const sq of expanded) {
            const rows = db
              .prepare(
                `SELECT canonical_id, entity_type, subtype, name_en, summary, detail_json FROM entities
                 WHERE entity_type IN ('keyword', 'buff') AND LOWER(name_en) LIKE ?
                 ORDER BY CASE WHEN entity_type = 'keyword' THEN 0 ELSE 1 END, CASE WHEN subtype = 'hidden' THEN 1 ELSE 0 END, LENGTH(name_en)
                 LIMIT 6`,
              )
              .all(`%${sq}%`) as unknown as EntityRow[];
            chosen.push(...rows);
          }
        }

        const seen = new Set<string>();
        const matches: unknown[] = [];
        for (const r of chosen) {
          if (seen.has(r.canonical_id)) continue;
          seen.add(r.canonical_id);
          const det = JSON.parse(r.detail_json || "{}") as Record<string, unknown>;
          matches.push({
            canonical_id: r.canonical_id,
            entity_type: r.entity_type,
            name_en: r.name_en,
            definition: det.definition_clean || det.description_clean || r.summary,
            linked_terms: det.linked_terms || [],
            stats: det.stats || [],
          });
        }
        results[raw] = matches;
      }
    } finally {
      db.close();
    }
    return { terms: Object.keys(results), results };
  }

  searchWiki(
    query: string,
    opts: { docType?: string | null; limit?: number } = {},
  ): Record<string, unknown> {
    const qRaw = query.trim();
    const limit = Math.min(500, Math.max(1, opts.limit ?? 50));
    const docType = opts.docType || null;
    const expanded = qRaw ? this.expandQueries(qRaw) : [];
    const candidates = new Map<string, WikiRow>();

    const db = this.open();
    try {
      const whereDt = docType ? " AND doc_type = ?" : "";
      const dtParams = docType ? [docType] : [];
      if (expanded.length === 0) {
        const rows = db
          .prepare(
            `SELECT doc_id, title, doc_type, summary, sections_json, wiki_url, license
             FROM wiki_docs WHERE 1=1 ${whereDt} ORDER BY doc_type, title LIMIT ?`,
          )
          .all(...dtParams, limit) as unknown as WikiRow[];
        for (const r of rows) candidates.set(r.doc_id, r);
      } else {
        for (const sq of expanded) {
          const pat = `%${sq}%`;
          const rows = db
            .prepare(
              `SELECT doc_id, title, doc_type, summary, sections_json, wiki_url, license
               FROM wiki_docs
               WHERE (LOWER(title) LIKE ? OR LOWER(sections_json) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(content_text) LIKE ?)
               ${whereDt} LIMIT 80`,
            )
            .all(pat, pat, pat, pat, ...dtParams) as unknown as WikiRow[];
          for (const r of rows) candidates.set(r.doc_id, r);

          const ftsQ = buildFtsQuery(sq);
          if (ftsQ) {
            try {
              const frows = db
                .prepare(
                  `SELECT w.doc_id, w.title, w.doc_type, w.summary, w.sections_json, w.wiki_url, w.license
                   FROM wiki_docs_fts f JOIN wiki_docs w ON w.doc_id = f.doc_id
                   WHERE wiki_docs_fts MATCH ? ${whereDt} LIMIT 80`,
                )
                .all(ftsQ, ...dtParams) as unknown as WikiRow[];
              for (const r of frows) {
                if (!candidates.has(r.doc_id)) candidates.set(r.doc_id, r);
              }
            } catch {
              // ignore
            }
          }
        }
      }
    } finally {
      db.close();
    }

    const dtPri: Record<string, number> = {
      ailment: 0,
      mechanics: 1,
      crafting: 1,
      ascendancy: 1,
      endgame: 2,
      boss: 2,
      patch_note: 2,
      version: 3,
      buff: 3,
      debuff: 3,
      league: 3,
      currency: 4,
      quest: 5,
      guide: 6,
    };

    const ranked = Array.from(candidates.values())
      .sort((a, b) => {
        const s = (r: WikiRow) => {
          const tl = normalizeText(r.title);
          const tier =
            expanded.length === 0
              ? 0
              : expanded.includes(tl)
                ? 0
                : expanded.some((sq) => tl.includes(sq))
                  ? 1
                  : expanded.some((sq) => normalizeText(r.sections_json).includes(sq))
                    ? 2
                    : 3;
          return [tier, dtPri[r.doc_type] ?? 9];
        };
        const sa = s(a);
        const sb = s(b);
        return sa[0] - sb[0] || sa[1] - sb[1] || a.title.localeCompare(b.title);
      })
      .slice(0, limit);

    return {
      query: qRaw,
      doc_type: docType,
      expanded_queries: expanded,
      count: ranked.length,
      source: "poe2wiki.net",
      license: "CC BY-NC-SA 3.0",
      results: ranked.map((r) => ({
        doc_id: r.doc_id,
        title: r.title,
        doc_type: r.doc_type,
        summary: r.summary,
        sections: JSON.parse(r.sections_json),
        wiki_url: r.wiki_url,
        license: r.license,
      })),
    };
  }

  getWikiDoc(docIdOrTitle: string, section?: string | null): Record<string, unknown> | null {
    const raw = docIdOrTitle.trim();
    if (!raw) return null;
    const db = this.open();
    try {
      const row = db
        .prepare(
          `SELECT doc_id, title, doc_type, summary, sections_json, content_text, wiki_url, license
           FROM wiki_docs WHERE doc_id = ? OR LOWER(title) = LOWER(?) OR LOWER(doc_id) = LOWER(?) LIMIT 1`,
        )
        .get(raw, raw, `wiki:${raw.replace(/ /g, "_")}`) as WikiRow | undefined;
      if (!row) return null;
      let content = row.content_text || "";
      const sections = JSON.parse(row.sections_json) as string[];
      let matchedSection: string | null = null;
      if (section && section.trim()) {
        const secQ = section.trim().toLowerCase();
        const headingRe = /^(#{2,5})\s+(.+?)\s*$/gm;
        const matches = Array.from(content.matchAll(headingRe));
        for (let i = 0; i < matches.length; i++) {
          const m = matches[i];
          if (m[2].toLowerCase().includes(secQ)) {
            const lvl = m[1].length;
            const start = m.index ?? 0;
            let end = content.length;
            for (let j = i + 1; j < matches.length; j++) {
              if (matches[j][1].length <= lvl) {
                end = matches[j].index ?? content.length;
                break;
              }
            }
            content = content.slice(start, end).trim();
            matchedSection = m[2].trim();
            break;
          }
        }
      }
      const out: Record<string, unknown> = {
        doc_id: row.doc_id,
        title: row.title,
        doc_type: row.doc_type,
        summary: row.summary,
        sections,
        content_text: content,
        wiki_url: row.wiki_url,
        source: "poe2wiki.net",
        license: row.license,
      };
      if (section !== undefined && section !== null) {
        out.requested_section = section;
        out.matched_section = matchedSection;
      }
      return out;
    } finally {
      db.close();
    }
  }

  private formatEntitySummary(r: EntityRow): Record<string, unknown> {
    return {
      canonical_id: r.canonical_id,
      entity_type: r.entity_type,
      subtype: r.subtype,
      category: r.category,
      name_en: r.name_en,
      name_cn: r.name_cn,
      name_tw: r.name_tw,
      summary: r.summary,
      tags: JSON.parse(r.tags_json),
      source: r.source,
      patch_version: r.patch_version,
    };
  }

  private formatStatBi(r: StatBiRow): Record<string, unknown> {
    return {
      stat_id: r.stat_id,
      group: r.group_id,
      type: r.type,
      text_en: r.text_en,
      text_cn: r.text_cn,
      text_tw: r.text_tw,
      source: r.source,
    };
  }

  private formatModRow(r: ModRow): Record<string, unknown> {
    const det = JSON.parse(r.detail_json) as { text?: string };
    const out: Record<string, unknown> = {
      mod_id: r.mod_id,
      name: r.name,
      domain: r.domain,
      generation_type: r.generation_type,
      required_level: Number(r.required_level),
      groups: JSON.parse(r.groups_json),
      implicit_tags: JSON.parse(r.implicit_tags_json),
      stats: JSON.parse(r.stats_json),
      spawn_weights: JSON.parse(r.spawn_weights_json),
    };
    if (det.text) out.text = cleanPoeMarkup(det.text);
    return out;
  }
}
