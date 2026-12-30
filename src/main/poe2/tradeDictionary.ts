/**
 * CN Trade2 static dictionary sync, SQLite+FTS5 indexing, and fast Chinese lookup (Node 24 node:sqlite).
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { TradeSettings } from "./types";
import { buildFtsQuery, normalizeText, tokenizeForFts } from "./tokenize";
import { TradeClient } from "./tradeClient";

export const DATA_ENDPOINTS = ["leagues", "filters", "items", "stats"] as const;

const STAT_SYNONYMS: Record<string, readonly string[]> = {
  最大生命: ["生命上限"],
  生命上限: ["最大生命"],
  最大魔力: ["魔力上限"],
  魔力上限: ["最大魔力"],
  最大能量护盾: ["能量护盾上限"],
  能量护盾上限: ["最大能量护盾"],
  暴击几率: ["暴击率"],
  暴击率: ["暴击几率"],
  施法速度: ["施放速度"],
  施放速度: ["施法速度"],
  元素抗性: ["所有元素抗性"],
};

const STAT_GROUP_PRIORITY: Record<string, number> = {
  pseudo: 0,
  explicit: 1,
  implicit: 2,
  rune: 3,
  crafted: 4,
  fractured: 5,
  desecrated: 6,
  enchant: 7,
  skill: 8,
  sanctum: 9,
};

interface StatRow {
  id: string;
  group_id: string;
  group_label: string;
  text: string;
  norm_text: string;
  type: string;
  options_json: string | null;
}

interface ItemRow {
  rowid: number;
  category_id: string;
  category_label: string;
  type: string;
  name: string | null;
  display_text: string;
  norm_text: string;
  is_unique: number;
  disc: string | null;
}

export interface StatEntry {
  id: string;
  group: string;
  group_label: string;
  text: string;
  type: string;
  options?: unknown;
}

export interface DictItemEntry {
  category: string;
  category_label: string;
  type: string;
  text: string;
  unique: boolean;
  name?: string;
  disc?: string;
}

type FilterSchemaMap = Record<
  string,
  Record<string, { minMax: boolean; input: boolean; optionIds: Set<string> | null }>
>;

export class TradeDictionary {
  readonly settings: TradeSettings;
  readonly cacheDir: string;
  readonly dbPath: string;
  readonly seedCacheDir: string;
  readonly seedDbPath: string;
  private db: DatabaseSync | null = null;
  private activeDbPath: string | null = null;
  private filterSchemaCache: FilterSchemaMap | null = null;

  constructor(settings: TradeSettings) {
    this.settings = settings;
    this.cacheDir = settings.dictCacheDir;
    this.dbPath = settings.dictDbPath;
    this.seedCacheDir = settings.seedDictCacheDir || settings.dictCacheDir;
    this.seedDbPath = settings.seedDictDbPath || settings.dictDbPath;
  }

  private resolveDbPath(): string | null {
    if (fs.existsSync(this.dbPath)) return this.dbPath;
    if (this.seedDbPath !== this.dbPath && fs.existsSync(this.seedDbPath)) return this.seedDbPath;
    return null;
  }

  private resolveRawFile(name: (typeof DATA_ENDPOINTS)[number]): string | null {
    const writable = path.join(this.cacheDir, `${name}.json`);
    if (fs.existsSync(writable)) return writable;
    if (this.seedCacheDir !== this.cacheDir) {
      const seed = path.join(this.seedCacheDir, `${name}.json`);
      if (fs.existsSync(seed)) return seed;
    }
    return null;
  }

  close(): void {
    this.filterSchemaCache = null;
    this.activeDbPath = null;
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore close error
      }
      this.db = null;
    }
  }

  private openRead(): DatabaseSync {
    this.ensureBuilt();
    const target = this.resolveDbPath();
    if (!target) {
      throw new Error("国服市集本地字典尚未构建，请先执行同步。");
    }
    if (this.db && this.activeDbPath === target) {
      return this.db;
    }
    this.close();
    const db = new DatabaseSync(target, { readOnly: true });
    db.exec("PRAGMA busy_timeout=5000;");
    this.db = db;
    this.activeDbPath = target;
    return db;
  }

  rawFilesExist(): boolean {
    return DATA_ENDPOINTS.every((n) => this.resolveRawFile(n) !== null);
  }

  isBuilt(): boolean {
    const target = this.resolveDbPath();
    if (!target) {
      this.close();
      return false;
    }
    if (this.db && this.activeDbPath === target) {
      return true;
    }
    this.close();
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(target, { readOnly: true });
      db.exec("PRAGMA busy_timeout=5000;");
      const row = db.prepare("SELECT value FROM meta WHERE key = 'built_at'").get();
      if (!row) {
        db.close();
        return false;
      }
      this.db = db;
      this.activeDbPath = target;
      return true;
    } catch {
      try {
        db?.close();
      } catch {
        // ignore
      }
      return false;
    }
  }

  getMeta(): Record<string, string> {
    if (!this.isBuilt() || !this.db) return {};
    try {
      const rows = this.db.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>;
      return Object.fromEntries(rows.map((r) => [String(r.key), String(r.value)]));
    } catch {
      return {};
    }
  }

  isStale(): boolean {
    if (!this.isBuilt()) return true;
    const meta = this.getMeta();
    const syncedAt = Number.parseFloat(meta.synced_at || "0");
    return Date.now() / 1000 - syncedAt >= this.settings.dictTtlSeconds;
  }

  async sync(client: TradeClient, force = false): Promise<Record<string, unknown>> {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const downloaded: string[] = [];
    const skipped: string[] = [];
    const now = Date.now() / 1000;

    for (const name of DATA_ENDPOINTS) {
      const target = path.join(this.cacheDir, `${name}.json`);
      const existing = this.resolveRawFile(name);
      const isFresh =
        existing !== null &&
        now - fs.statSync(existing).mtimeMs / 1000 < this.settings.dictTtlSeconds;
      if (isFresh && !force) {
        skipped.push(name);
        continue;
      }
      const data = await client.getData(name);
      fs.writeFileSync(target, JSON.stringify(data), "utf8");
      downloaded.push(name);
    }

    let counts: Record<string, number>;
    if (downloaded.length > 0 || !this.isBuilt() || force) {
      counts = this.rebuildFromCache();
    } else {
      counts = {};
      for (const [k, v] of Object.entries(this.getMeta())) {
        if (k.startsWith("count_")) counts[k] = Number.parseInt(v, 10);
      }
    }

    return {
      downloaded,
      skipped_fresh: skipped,
      db_path: this.activeDbPath ?? this.dbPath,
      counts,
      meta: this.getMeta(),
    };
  }

  rebuildFromCache(): Record<string, number> {
    if (!this.rawFilesExist()) {
      const missing = DATA_ENDPOINTS.filter((n) => this.resolveRawFile(n) === null);
      throw new Error(`缺少本地静态字典文件: ${missing.join(", ")}，请先执行同步。`);
    }

    const readJson = (name: (typeof DATA_ENDPOINTS)[number]) => {
      const filePath = this.resolveRawFile(name)!;
      return JSON.parse(fs.readFileSync(filePath, "utf8")) as {
        result?: Array<Record<string, unknown>>;
      };
    };

    const leaguesData = readJson("leagues");
    const filtersData = readJson("filters");
    const itemsData = readJson("items");
    const statsData = readJson("stats");

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const tmpPath = `${this.dbPath}.tmp`;
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);

    const db = new DatabaseSync(tmpPath);
    let counts: Record<string, number>;
    try {
      db.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE leagues (id TEXT PRIMARY KEY, realm TEXT NOT NULL, text TEXT NOT NULL);
        CREATE TABLE stats (
          id TEXT PRIMARY KEY,
          group_id TEXT NOT NULL,
          group_label TEXT NOT NULL,
          text TEXT NOT NULL,
          norm_text TEXT NOT NULL,
          type TEXT NOT NULL,
          has_option INTEGER NOT NULL DEFAULT 0,
          options_json TEXT
        );
        CREATE INDEX idx_stats_group ON stats(group_id);
        CREATE VIRTUAL TABLE stats_fts USING fts5(id UNINDEXED, tokens);

        CREATE TABLE items (
          rowid INTEGER PRIMARY KEY AUTOINCREMENT,
          category_id TEXT NOT NULL,
          category_label TEXT NOT NULL,
          type TEXT NOT NULL,
          name TEXT,
          display_text TEXT NOT NULL,
          norm_text TEXT NOT NULL,
          is_unique INTEGER NOT NULL DEFAULT 0,
          disc TEXT,
          flags_json TEXT
        );
        CREATE INDEX idx_items_category ON items(category_id);
        CREATE INDEX idx_items_type ON items(type);
        CREATE INDEX idx_items_name ON items(name);
        CREATE VIRTUAL TABLE items_fts USING fts5(item_rowid UNINDEXED, tokens);

        CREATE TABLE filter_sections (section_id TEXT PRIMARY KEY, title TEXT, raw_json TEXT NOT NULL);
        CREATE TABLE filter_fields (
          section_id TEXT NOT NULL,
          field_id TEXT NOT NULL,
          text TEXT,
          has_minmax INTEGER NOT NULL DEFAULT 0,
          has_input INTEGER NOT NULL DEFAULT 0,
          options_json TEXT,
          PRIMARY KEY (section_id, field_id)
        );
      `);

      db.exec("BEGIN");

      const insLeague = db.prepare("INSERT OR REPLACE INTO leagues (id, realm, text) VALUES (?, ?, ?)");
      let leagueCount = 0;
      for (const x of leaguesData.result || []) {
        if (x && x.id) {
          insLeague.run(String(x.id), String(x.realm ?? this.settings.realm), String(x.text ?? x.id));
          leagueCount += 1;
        }
      }

      const insStat = db.prepare(
        `INSERT OR REPLACE INTO stats (id, group_id, group_label, text, norm_text, type, has_option, options_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insStatFts = db.prepare("INSERT INTO stats_fts (id, tokens) VALUES (?, ?)");
      let statCount = 0;
      for (const g of statsData.result || []) {
        const gid = String(g.id ?? "");
        const glabel = String(g.label ?? gid);
        const entries = Array.isArray(g.entries) ? (g.entries as Array<Record<string, unknown>>) : [];
        for (const e of entries) {
          const sid = String(e.id ?? "");
          const stext = String(e.text ?? "");
          const stype = String(e.type ?? gid);
          const optObj = e.option as { options?: unknown[] } | undefined;
          const hasOpt = optObj && Array.isArray(optObj.options) && optObj.options.length > 0 ? 1 : 0;
          insStat.run(
            sid,
            gid,
            glabel,
            stext,
            normalizeText(stext),
            stype,
            hasOpt,
            hasOpt ? JSON.stringify(optObj) : null,
          );
          insStatFts.run(sid, tokenizeForFts(`${stext} ${glabel} ${gid} ${sid}`));
          statCount += 1;
        }
      }

      const insItem = db.prepare(
        `INSERT INTO items (category_id, category_label, type, name, display_text, norm_text, is_unique, disc, flags_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insItemFts = db.prepare("INSERT INTO items_fts (item_rowid, tokens) VALUES (?, ?)");
      let itemCount = 0;
      for (const g of itemsData.result || []) {
        const cid = String(g.id ?? "");
        const clabel = String(g.label ?? cid);
        const entries = Array.isArray(g.entries) ? (g.entries as Array<Record<string, unknown>>) : [];
        for (const e of entries) {
          const itype = String(e.type ?? "");
          const iname = e.name ? String(e.name) : null;
          const dtext = String(e.text ?? (iname ? `${iname} ${itype}` : itype));
          const flags = (e.flags as Record<string, unknown>) || {};
          const isUniq = flags.unique ? 1 : 0;
          const disc = e.disc ? String(e.disc) : null;
          const res = insItem.run(
            cid,
            clabel,
            itype,
            iname,
            dtext,
            normalizeText(dtext),
            isUniq,
            disc,
            Object.keys(flags).length > 0 ? JSON.stringify(flags) : null,
          );
          insItemFts.run(String(res.lastInsertRowid), tokenizeForFts(`${dtext} ${itype} ${iname ?? ""} ${clabel} ${cid}`));
          itemCount += 1;
        }
      }

      const insSec = db.prepare("INSERT OR REPLACE INTO filter_sections (section_id, title, raw_json) VALUES (?, ?, ?)");
      const insFld = db.prepare(
        `INSERT OR REPLACE INTO filter_fields (section_id, field_id, text, has_minmax, has_input, options_json)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      let filterCount = 0;
      for (const sec of filtersData.result || []) {
        const secId = String(sec.id ?? "");
        insSec.run(secId, sec.title ? String(sec.title) : null, JSON.stringify(sec));
        const flts = Array.isArray(sec.filters) ? (sec.filters as Array<Record<string, unknown>>) : [];
        for (const fld of flts) {
          const fid = String(fld.id ?? "");
          const optObj = fld.option as { options?: unknown[] } | undefined;
          const opts = optObj && Array.isArray(optObj.options) ? optObj.options : null;
          insFld.run(
            secId,
            fid,
            fld.text ? String(fld.text) : null,
            fld.minMax ? 1 : 0,
            fld.input ? 1 : 0,
            opts ? JSON.stringify(opts) : null,
          );
          filterCount += 1;
        }
      }

      const now = Date.now() / 1000;
      const mtimes = DATA_ENDPOINTS.map((n) => {
        const filePath = this.resolveRawFile(n);
        return filePath ? fs.statSync(filePath).mtimeMs / 1000 : now;
      });
      const syncedAt = Math.max(...mtimes, now);

      counts = {
        count_leagues: leagueCount,
        count_stats: statCount,
        count_items: itemCount,
        count_filters: filterCount,
      };
      const insMeta = db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)");
      for (const [k, v] of Object.entries({
        built_at: String(now),
        synced_at: String(syncedAt),
        realm: this.settings.realm,
        base_url: this.settings.baseUrl,
        ...Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, String(v)])),
      })) {
        insMeta.run(k, v);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.close();
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      throw err;
    }
    db.close();

    // Release any open read handle before atomic replace (required on Windows)
    this.close();
    fs.renameSync(tmpPath, this.dbPath);
    return counts;
  }

  ensureBuilt(): void {
    if (this.isBuilt()) return;
    if (this.rawFilesExist()) {
      this.rebuildFromCache();
      return;
    }
    throw new Error("国服市集本地字典尚未构建，请先执行同步。");
  }

  listLeagues(): Array<{ id: string; realm: string; text: string }> {
    const db = this.openRead();
    return db.prepare("SELECT id, realm, text FROM leagues ORDER BY rowid").all() as Array<{
      id: string;
      realm: string;
      text: string;
    }>;
  }

  hasLeague(league: string): boolean {
    const db = this.openRead();
    return Boolean(db.prepare("SELECT 1 FROM leagues WHERE id = ? OR text = ?").get(league, league));
  }

  getStatById(statId: string): StatEntry | null {
    const db = this.openRead();
    const row = db.prepare("SELECT * FROM stats WHERE id = ?").get(statId) as StatRow | undefined;
    return row ? this.formatStat(row) : null;
  }

  searchStats(query: string, opts: { group?: string | null; limit?: number } = {}): StatEntry[] {
    const q = normalizeText(query);
    if (!q) return [];
    const limit = Math.min(200, Math.max(1, opts.limit ?? 30));
    const group = opts.group || null;

    const searchQueries = [q];
    for (const [key, alts] of Object.entries(STAT_SYNONYMS)) {
      if (q.includes(key)) {
        for (const alt of alts) {
          const exp = q.replaceAll(key, alt);
          if (!searchQueries.includes(exp)) searchQueries.push(exp);
        }
      }
    }

    const candidates = new Map<string, StatEntry>();
    const db = this.openRead();
    const exact = db.prepare("SELECT * FROM stats WHERE id = ?").get(query.trim()) as StatRow | undefined;
    if (exact && (!group || exact.group_id === group)) {
      return [this.formatStat(exact)];
    }

    for (const sq of searchQueries) {
      const rows = (
        group
          ? db.prepare("SELECT * FROM stats WHERE norm_text LIKE ? AND group_id = ? LIMIT 120").all(`%${sq}%`, group)
          : db.prepare("SELECT * FROM stats WHERE norm_text LIKE ? LIMIT 120").all(`%${sq}%`)
      ) as unknown as StatRow[];
      for (const r of rows) {
        if (!candidates.has(r.id)) candidates.set(r.id, this.formatStat(r));
      }

      const ftsQ = buildFtsQuery(sq);
      if (ftsQ) {
        try {
          const frows = (
            group
              ? db
                  .prepare(
                    `SELECT s.* FROM stats_fts f JOIN stats s ON s.id = f.id
                     WHERE stats_fts MATCH ? AND s.group_id = ? LIMIT 120`,
                  )
                  .all(ftsQ, group)
              : db
                  .prepare(
                    `SELECT s.* FROM stats_fts f JOIN stats s ON s.id = f.id
                     WHERE stats_fts MATCH ? LIMIT 120`,
                  )
                  .all(ftsQ)
          ) as unknown as StatRow[];
          for (const r of frows) {
            if (!candidates.has(r.id)) candidates.set(r.id, this.formatStat(r));
          }
        } catch {
          // ignore FTS syntax edge case
        }
      }
    }

    const qTermSets = searchQueries.map((sq) => sq.split(/\s+/).filter(Boolean));
    const ranked = Array.from(candidates.values()).sort((a, b) => {
      const na = normalizeText(a.text);
      const nb = normalizeText(b.text);
      const ea = searchQueries.includes(na) ? 0 : searchQueries.some((sq) => na.includes(sq)) ? 1 : 2;
      const eb = searchQueries.includes(nb) ? 0 : searchQueries.some((sq) => nb.includes(sq)) ? 1 : 2;
      if (ea !== eb) return ea - eb;
      const aa = qTermSets.some((ts) => ts.every((t) => na.includes(t))) ? 0 : 1;
      const ab = qTermSets.some((ts) => ts.every((t) => nb.includes(t))) ? 0 : 1;
      if (aa !== ab) return aa - ab;
      const ga = STAT_GROUP_PRIORITY[a.group] ?? 99;
      const gb = STAT_GROUP_PRIORITY[b.group] ?? 99;
      if (ga !== gb) return ga - gb;
      return na.length - nb.length;
    });
    return ranked.slice(0, limit);
  }

  private formatStat(row: StatRow): StatEntry {
    const out: StatEntry = {
      id: row.id,
      group: row.group_id,
      group_label: row.group_label,
      text: row.text,
      type: row.type,
    };
    if (row.options_json) {
      out.options = JSON.parse(row.options_json);
    }
    return out;
  }

  searchItems(
    query: string,
    opts: { category?: string | null; uniqueOnly?: boolean; limit?: number } = {},
  ): DictItemEntry[] {
    const q = normalizeText(query);
    if (!q) return [];
    const limit = Math.min(200, Math.max(1, opts.limit ?? 30));
    const category = opts.category || null;
    const uniqueOnly = Boolean(opts.uniqueOnly);

    const candidates = new Map<number, DictItemEntry>();
    const db = this.openRead();
    const where: string[] = ["norm_text LIKE ?"];
    const params: Array<string | number> = [`%${q}%`];
    if (category) {
      where.push("category_id = ?");
      params.push(category);
    }
    if (uniqueOnly) where.push("is_unique = 1");
    const rows = db
      .prepare(`SELECT rowid, * FROM items WHERE ${where.join(" AND ")} LIMIT 120`)
      .all(...params) as unknown as ItemRow[];
    for (const r of rows) candidates.set(Number(r.rowid), this.formatItem(r));

    const ftsQ = buildFtsQuery(q);
    if (ftsQ) {
      try {
        const fwhere: string[] = ["items_fts MATCH ?"];
        const fparams: Array<string | number> = [ftsQ];
        if (category) {
          fwhere.push("i.category_id = ?");
          fparams.push(category);
        }
        if (uniqueOnly) fwhere.push("i.is_unique = 1");
        const frows = db
          .prepare(
            `SELECT i.rowid, i.* FROM items_fts f
             JOIN items i ON i.rowid = CAST(f.item_rowid AS INTEGER)
             WHERE ${fwhere.join(" AND ")} LIMIT 120`,
          )
          .all(...fparams) as unknown as ItemRow[];
        for (const r of frows) {
          if (!candidates.has(Number(r.rowid))) candidates.set(Number(r.rowid), this.formatItem(r));
        }
      } catch {
        // ignore
      }
    }

    return Array.from(candidates.values())
      .sort((a, b) => {
        const score = (x: DictItemEntry) => {
          const nt = normalizeText(x.text);
          const nm = normalizeText(x.name || "");
          const tp = normalizeText(x.type || "");
          const tier = q === nm || q === tp || q === nt ? 0 : nt.includes(q) ? 1 : 2;
          return [tier, x.disc ? 1 : 0, nt.length];
        };
        const sa = score(a);
        const sb = score(b);
        return sa[0] - sb[0] || sa[1] - sb[1] || sa[2] - sb[2];
      })
      .slice(0, limit);
  }

  private formatItem(row: ItemRow): DictItemEntry {
    const out: DictItemEntry = {
      category: row.category_id,
      category_label: row.category_label,
      type: row.type,
      text: row.display_text,
      unique: Boolean(row.is_unique),
    };
    if (row.name) out.name = row.name;
    if (row.disc) out.disc = row.disc;
    return out;
  }

  hasItem(opts: { itemType?: string | null; itemName?: string | null }): boolean {
    const db = this.openRead();
    if (opts.itemName && opts.itemType) {
      return Boolean(
        db
          .prepare("SELECT 1 FROM items WHERE name = ? AND type = ? LIMIT 1")
          .get(opts.itemName, opts.itemType),
      );
    }
    if (opts.itemName) {
      return Boolean(db.prepare("SELECT 1 FROM items WHERE name = ? LIMIT 1").get(opts.itemName));
    }
    if (opts.itemType) {
      return Boolean(db.prepare("SELECT 1 FROM items WHERE type = ? LIMIT 1").get(opts.itemType));
    }
    return false;
  }

  getFilters(section?: string | null): Record<string, Array<Record<string, unknown>>> {
    const db = this.openRead();
    type FRow = {
      section_id: string;
      field_id: string;
      text: string | null;
      has_minmax: number;
      has_input: number;
      options_json: string | null;
    };
    const rows = (
      section
        ? db
            .prepare(
              "SELECT section_id, field_id, text, has_minmax, has_input, options_json FROM filter_fields WHERE section_id = ? ORDER BY rowid",
            )
            .all(section)
        : db
            .prepare(
              "SELECT section_id, field_id, text, has_minmax, has_input, options_json FROM filter_fields ORDER BY rowid",
            )
            .all()
    ) as unknown as FRow[];

    const grouped: Record<string, Array<Record<string, unknown>>> = {};
    for (const r of rows) {
      const field: Record<string, unknown> = {
        id: r.field_id,
        text: r.text,
        minMax: Boolean(r.has_minmax),
        input: Boolean(r.has_input),
      };
      if (r.options_json) {
        const opts = JSON.parse(r.options_json) as Array<{ id?: unknown; text?: unknown }>;
        field.options = opts
          .filter((o) => o.id !== null && o.id !== undefined)
          .map((o) => ({ id: o.id, text: o.text }));
      }
      (grouped[r.section_id] ??= []).push(field);
    }
    return grouped;
  }

  getFilterSchemaMap(): FilterSchemaMap {
    const db = this.openRead();
    if (this.filterSchemaCache) return this.filterSchemaCache;
    const rows = db
      .prepare("SELECT section_id, field_id, has_minmax, has_input, options_json FROM filter_fields")
      .all() as Array<{
      section_id: string;
      field_id: string;
      has_minmax: number;
      has_input: number;
      options_json: string | null;
    }>;
    const result: FilterSchemaMap = {};
    for (const r of rows) {
      let optionIds: Set<string> | null = null;
      if (r.options_json) {
        const raw = JSON.parse(r.options_json) as Array<{ id?: unknown }>;
        optionIds = new Set(
          raw.filter((o) => o.id !== null && o.id !== undefined).map((o) => String(o.id)),
        );
      }
      (result[r.section_id] ??= {})[r.field_id] = {
        minMax: Boolean(r.has_minmax),
        input: Boolean(r.has_input),
        optionIds,
      };
    }
    this.filterSchemaCache = result;
    return result;
  }
}
