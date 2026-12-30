/**
 * Persistent SQLite cache and KV state store using Node 24 built-in node:sqlite.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

export function makeCacheKey(payload: unknown): string {
  return crypto.createHash("sha256").update(stableStringify(payload), "utf8").digest("hex");
}

export class PersistentCache {
  readonly dbPath: string;
  private db: DatabaseSync;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode=WAL;");
    this.db.exec("PRAGMA busy_timeout=5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS http_cache (
        namespace   TEXT NOT NULL,
        cache_key   TEXT NOT NULL,
        value_json  TEXT NOT NULL,
        created_at  REAL NOT NULL,
        expires_at  REAL NOT NULL,
        hits        INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (namespace, cache_key)
      );
      CREATE INDEX IF NOT EXISTS idx_http_cache_expires ON http_cache(expires_at);

      CREATE TABLE IF NOT EXISTS kv_state (
        state_key   TEXT PRIMARY KEY,
        value_json  TEXT NOT NULL,
        updated_at  REAL NOT NULL
      );
    `);
  }

  get<T = unknown>(namespace: string, cacheKey: string): { value: T; createdAt: number } | null {
    const now = Date.now() / 1000;
    const row = this.db
      .prepare(
        "SELECT value_json, created_at, expires_at FROM http_cache WHERE namespace = ? AND cache_key = ?",
      )
      .get(namespace, cacheKey) as
      | { value_json: string; created_at: number; expires_at: number }
      | undefined;
    if (!row) return null;
    if (Number(row.expires_at) <= now) {
      this.db
        .prepare("DELETE FROM http_cache WHERE namespace = ? AND cache_key = ?")
        .run(namespace, cacheKey);
      return null;
    }
    this.db
      .prepare("UPDATE http_cache SET hits = hits + 1 WHERE namespace = ? AND cache_key = ?")
      .run(namespace, cacheKey);
    return { value: JSON.parse(row.value_json) as T, createdAt: Number(row.created_at) };
  }

  set(namespace: string, cacheKey: string, value: unknown, ttlSeconds: number): void {
    if (ttlSeconds <= 0) return;
    const now = Date.now() / 1000;
    const serialized = JSON.stringify(value);
    this.db
      .prepare(
        `INSERT INTO http_cache (namespace, cache_key, value_json, created_at, expires_at, hits)
         VALUES (?, ?, ?, ?, ?, 0)
         ON CONFLICT(namespace, cache_key) DO UPDATE SET
           value_json = excluded.value_json,
           created_at = excluded.created_at,
           expires_at = excluded.expires_at,
           hits = 0`,
      )
      .run(namespace, cacheKey, serialized, now, now + ttlSeconds);
    this.db.prepare("DELETE FROM http_cache WHERE expires_at <= ?").run(now);
  }

  getState<T = unknown>(stateKey: string): T | null {
    const row = this.db
      .prepare("SELECT value_json FROM kv_state WHERE state_key = ?")
      .get(stateKey) as { value_json: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.value_json) as T;
  }

  setState(stateKey: string, value: unknown): void {
    const now = Date.now() / 1000;
    this.db
      .prepare(
        `INSERT INTO kv_state (state_key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(state_key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
      )
      .run(stateKey, JSON.stringify(value), now);
  }

  stats(): { db_path: string; namespaces: Record<string, { entries: number; total_hits: number }> } {
    const now = Date.now() / 1000;
    const rows = this.db
      .prepare(
        `SELECT namespace, COUNT(*) AS entries, COALESCE(SUM(hits), 0) AS total_hits
         FROM http_cache WHERE expires_at > ? GROUP BY namespace`,
      )
      .all(now) as Array<{ namespace: string; entries: number; total_hits: number }>;
    const namespaces: Record<string, { entries: number; total_hits: number }> = {};
    for (const r of rows) {
      namespaces[r.namespace] = { entries: Number(r.entries), total_hits: Number(r.total_hits) };
    }
    return { db_path: this.dbPath, namespaces };
  }

  close(): void {
    this.db.close();
  }
}
