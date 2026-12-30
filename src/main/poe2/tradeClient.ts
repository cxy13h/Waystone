/**
 * Rate-limited, cached async HTTP client for Tencent CN Trade2 API (native Node 24 fetch).
 */

import type { TradeSettings } from "./types";
import { PersistentCache, makeCacheKey } from "./tradeCache";
import { RateLimitCooldownError, TradeRateLimiter } from "./tradeRateLimiter";

export class TradeAPIError extends Error {
  readonly statusCode: number | null;
  readonly errorCode: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    opts: {
      statusCode?: number | null;
      errorCode?: string | null;
      retryAfterSeconds?: number | null;
    } = {},
  ) {
    super(message);
    this.name = "TradeAPIError";
    this.statusCode = opts.statusCode ?? null;
    this.errorCode = opts.errorCode ?? null;
    this.retryAfterSeconds = opts.retryAfterSeconds ?? null;
  }
}

export class TradeClient {
  static readonly FETCH_BATCH_SIZE = 10;

  readonly settings: TradeSettings;
  readonly cache: PersistentCache;
  readonly rateLimiter: TradeRateLimiter;
  private activeOps = 0;
  private closeRequested = false;
  private closed = false;

  constructor(
    settings: TradeSettings,
    opts: { cache?: PersistentCache; rateLimiter?: TradeRateLimiter } = {},
  ) {
    this.settings = settings;
    this.cache = opts.cache ?? new PersistentCache(settings.httpCacheDbPath);
    this.rateLimiter =
      opts.rateLimiter ??
      new TradeRateLimiter({
        minRequestIntervalSeconds: settings.minRequestIntervalSeconds,
        safetyBufferSeconds: settings.safetyBufferSeconds,
        maxAutoWaitSeconds: settings.maxAutoWaitSeconds,
        stateStore: this.cache,
      });
  }

  updatePoesessid(poesessid: string | null): void {
    this.settings.poesessid = poesessid?.trim() || null;
  }

  beginOp(): void {
    this.activeOps += 1;
  }

  endOp(): void {
    this.activeOps = Math.max(0, this.activeOps - 1);
    if (this.closeRequested && this.activeOps === 0) {
      this.closeNow();
    }
  }

  isClosed(): boolean {
    return this.closed;
  }

  close(): void {
    this.closeRequested = true;
    if (this.activeOps === 0) {
      this.closeNow();
    }
  }

  forceClose(): void {
    this.closeRequested = true;
    this.closeNow();
  }

  private closeNow(): void {
    if (this.closed) return;
    this.closed = true;
    this.cache.close();
  }

  buildSearchUrl(league: string, queryId: string): string {
    return `${this.settings.baseUrl}/trade2/search/${encodeURIComponent(this.settings.realm)}/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}`;
  }

  private buildHeaders(hasBody: boolean): Record<string, string> {
    const h: Record<string, string> = {
      "User-Agent": this.settings.userAgent,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      Referer: `${this.settings.baseUrl}/trade2/search/${this.settings.realm}`,
      Origin: this.settings.baseUrl,
    };
    if (hasBody) {
      h["Content-Type"] = "application/json";
    }
    h["X-Requested-With"] = "XMLHttpRequest";
    if (this.settings.poesessid) {
      h.Cookie = `POESESSID=${this.settings.poesessid}`;
    }
    return h;
  }

  private async requestJson(
    group: "data" | "search" | "fetch" | "whisper",
    method: "GET" | "POST",
    urlPath: string,
    opts: { params?: Record<string, string>; body?: unknown } = {},
  ): Promise<Record<string, unknown>> {
    try {
      await this.rateLimiter.acquire(group);
    } catch (err) {
      if (err instanceof RateLimitCooldownError) {
        throw new TradeAPIError(err.message, {
          statusCode: 429,
          errorCode: "local_rate_limit_cooldown",
          retryAfterSeconds: err.waitSeconds,
        });
      }
      throw err;
    }

    const url = new URL(`${this.settings.baseUrl}${urlPath}`);
    if (opts.params) {
      for (const [k, v] of Object.entries(opts.params)) {
        url.searchParams.set(k, v);
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.settings.requestTimeoutMs);
    let resp: Response;
    try {
      resp = await fetch(url, {
        method,
        headers: this.buildHeaders(opts.body !== undefined),
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      throw new TradeAPIError(`请求国服市集网络失败 (${msg})`);
    } finally {
      clearTimeout(timer);
    }

    await this.rateLimiter.recordResponse(group, resp.status, resp.headers);

    if (resp.status === 429) {
      const rl = this.rateLimiter.status();
      const cooldown = Number(rl.global_cooldown_remaining_seconds || 0);
      throw new TradeAPIError(
        `国服市集返回 429（触发限流），已进入保护冷却约 ${cooldown.toFixed(1)} 秒。`,
        { statusCode: 429, errorCode: "remote_rate_limited", retryAfterSeconds: cooldown },
      );
    }
    if (resp.status === 401 || resp.status === 403) {
      throw new TradeAPIError(
        `国服市集返回 HTTP ${resp.status}：可能是 POESESSID 已过期、未配置或触发风控校验，请在设置中更新 POESESSID。`,
        { statusCode: resp.status, errorCode: "auth_or_waf_blocked" },
      );
    }
    if (resp.status === 404) {
      throw new TradeAPIError(
        `国服市集返回 HTTP 404：目标接口、赛季名或查询 ID 不存在/已过期 (${urlPath})。`,
        { statusCode: 404, errorCode: "not_found" },
      );
    }

    const rawText = await resp.text();
    if (resp.status >= 400) {
      let detail = "";
      try {
        const parsed = JSON.parse(rawText) as { error?: { message?: string; code?: string | number } };
        detail = parsed?.error?.message
          ? ` - ${parsed.error.message} (code=${parsed.error.code ?? ""})`
          : ` - ${rawText.slice(0, 200)}`;
      } catch {
        detail = ` - ${rawText.slice(0, 200)}`;
      }
      throw new TradeAPIError(`国服市集请求失败 HTTP ${resp.status}${detail}`, {
        statusCode: resp.status,
        errorCode: "http_error",
      });
    }

    let data: unknown;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new TradeAPIError(
        "国服市集返回了非 JSON 内容（可能是登录跳转页或风控页面，请检查 POESESSID 是否有效）。",
        { statusCode: resp.status, errorCode: "non_json_response" },
      );
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new TradeAPIError("国服市集返回结构异常", { statusCode: resp.status });
    }
    const obj = data as Record<string, unknown>;
    if (obj.error) {
      const errObj = obj.error as { message?: string };
      throw new TradeAPIError(`国服市集业务错误: ${errObj.message ?? String(obj.error)}`, {
        statusCode: resp.status,
        errorCode: "api_error",
      });
    }
    return obj;
  }

  async getData(name: "leagues" | "items" | "stats" | "filters"): Promise<Record<string, unknown>> {
    this.beginOp();
    try {
      return await this.requestJson("data", "GET", `/api/trade2/data/${name}`);
    } finally {
      this.endOp();
    }
  }

  async search(
    league: string,
    payload: Record<string, unknown>,
    useCache = true,
  ): Promise<Record<string, unknown> & { _cached: boolean; _fetched_at: number }> {
    this.beginOp();
    try {
      const cacheKey = makeCacheKey({ league, realm: this.settings.realm, payload });
      if (useCache && this.settings.searchCacheTtlSeconds > 0) {
        const hit = this.cache.get<Record<string, unknown>>("search", cacheKey);
        if (hit) {
          return { ...hit.value, _cached: true, _fetched_at: hit.createdAt };
        }
      }
      const urlPath = `/api/trade2/search/${encodeURIComponent(this.settings.realm)}/${encodeURIComponent(league)}`;
      const data = await this.requestJson("search", "POST", urlPath, { body: payload });
      const now = Date.now() / 1000;
      this.cache.set("search", cacheKey, data, this.settings.searchCacheTtlSeconds);
      return { ...data, _cached: false, _fetched_at: now };
    } finally {
      this.endOp();
    }
  }

  async fetch(
    queryId: string,
    itemIds: string[],
    opts: { realm?: string; useCache?: boolean } = {},
  ): Promise<{
    result: Record<string, unknown>[];
    _cached_count: number;
    _fetched_count: number;
    _fetched_at: number;
  }> {
    if (itemIds.length === 0) {
      return { result: [], _cached_count: 0, _fetched_count: 0, _fetched_at: Date.now() / 1000 };
    }
    this.beginOp();
    try {
      const effectiveRealm = opts.realm || this.settings.realm;
      const useCache = opts.useCache ?? true;
      const targetIds = Array.from(new Set(itemIds)).slice(0, this.settings.maxFetchItems);

      const resolved = new Map<string, Record<string, unknown>>();
      const missing: string[] = [];
      let cachedCount = 0;

      if (useCache && this.settings.fetchCacheTtlSeconds > 0) {
        for (const id of targetIds) {
          const key = makeCacheKey({ realm: effectiveRealm, id });
          const hit = this.cache.get<Record<string, unknown>>("fetch_item", key);
          if (hit) {
            resolved.set(id, hit.value);
            cachedCount += 1;
          } else {
            missing.push(id);
          }
        }
      } else {
        missing.push(...targetIds);
      }

      let fetchedCount = 0;
      for (let i = 0; i < missing.length; i += TradeClient.FETCH_BATCH_SIZE) {
        const batch = missing.slice(i, i + TradeClient.FETCH_BATCH_SIZE);
        const joined = batch.map((x) => encodeURIComponent(x)).join(",");
        const data = await this.requestJson("fetch", "GET", `/api/trade2/fetch/${joined}`, {
          params: { query: queryId, realm: effectiveRealm },
        });
        const entries = Array.isArray(data.result) ? (data.result as Record<string, unknown>[]) : [];
        for (const entry of entries) {
          if (entry && typeof entry === "object" && entry.id) {
            const eid = String(entry.id);
            resolved.set(eid, entry);
            const key = makeCacheKey({ realm: effectiveRealm, id: eid });
            this.cache.set("fetch_item", key, entry, this.settings.fetchCacheTtlSeconds);
            fetchedCount += 1;
          }
        }
      }

      const ordered = targetIds
        .map((id) => resolved.get(id))
        .filter((x): x is Record<string, unknown> => Boolean(x));

      return {
        result: ordered,
        _cached_count: cachedCount,
        _fetched_count: fetchedCount,
        _fetched_at: Date.now() / 1000,
      };
    } finally {
      this.endOp();
    }
  }

  /**
   * Sends a Travel-to-Hideout (hideout_token) or Direct-Whisper (whisper_token)
   * request to the official CN Trade2 /api/trade2/whisper endpoint.
   */
  async whisper(
    token: string,
    opts: { continueAction?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    const cleanToken = token.trim();
    if (!cleanToken) {
      throw new TradeAPIError("缺少有效的市集交互凭证（token）。", {
        statusCode: 400,
        errorCode: "invalid_token",
      });
    }
    const payload: Record<string, unknown> = { token: cleanToken };
    if (opts.continueAction) {
      payload.continue = true;
    }
    this.beginOp();
    try {
      return await this.requestJson("whisper", "POST", "/api/trade2/whisper", { body: payload });
    } finally {
      this.endOp();
    }
  }
}
