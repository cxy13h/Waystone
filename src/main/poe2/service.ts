import { tool } from 'ai';
import { z } from 'zod';
import { KnowledgeStore } from './knowledgeStore';
import { TradeAPIError, TradeClient } from './tradeClient';
import { TradeDictionary } from './tradeDictionary';
import { parseItemText } from './tradeItemParser';
import { summarizeListing, summarizePrices } from './tradePresenter';
import { validateSearchPayload } from './tradeQueryBuilder';
import { buildKnowledgeSettings, buildTradeSettings, type TradeSettings } from './types';

function formatTs(ts?: number | null): string | null {
  if (!ts) return null;
  const d = new Date(ts * 1000 + 8 * 3600 * 1000);
  return `${d.toISOString().slice(0, 19)}+08:00`;
}

function isJwtExpired(token: string, skewSeconds = 15): boolean {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return false;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      exp?: number;
    };
    if (typeof payload.exp !== 'number') return false;
    return Date.now() / 1000 >= payload.exp - skewSeconds;
  } catch {
    return false;
  }
}

export class Poe2Service {
  private readonly kbStore: KnowledgeStore;
  private tradeCfg: TradeSettings;
  private dictionary: TradeDictionary;
  private tradeClient: TradeClient;
  private retiredClients: Set<TradeClient> = new Set();

  constructor(poesessid?: string | null) {
    const kbCfg = buildKnowledgeSettings();
    this.kbStore = new KnowledgeStore(kbCfg);
    this.tradeCfg = buildTradeSettings(poesessid);
    this.dictionary = new TradeDictionary(this.tradeCfg);
    this.tradeClient = new TradeClient(this.tradeCfg);
  }

  public reloadTradeConfig(poesessid?: string | null): void {
    const nextCfg = buildTradeSettings(poesessid);
    const sameEndpoints =
      nextCfg.httpCacheDbPath === this.tradeCfg.httpCacheDbPath &&
      nextCfg.dictDbPath === this.tradeCfg.dictDbPath &&
      nextCfg.seedDictDbPath === this.tradeCfg.seedDictDbPath &&
      nextCfg.dictCacheDir === this.tradeCfg.dictCacheDir &&
      nextCfg.seedDictCacheDir === this.tradeCfg.seedDictCacheDir &&
      nextCfg.baseUrl === this.tradeCfg.baseUrl &&
      nextCfg.realm === this.tradeCfg.realm;

    if (sameEndpoints) {
      // Update auth token in place so in-flight requests and rate limiter state remain intact
      this.tradeCfg = nextCfg;
      this.tradeClient.updatePoesessid(nextCfg.poesessid);
      return;
    }

    const oldClient = this.tradeClient;
    const oldDict = this.dictionary;
    this.tradeCfg = nextCfg;
    this.dictionary = new TradeDictionary(this.tradeCfg);
    this.tradeClient = new TradeClient(this.tradeCfg);

    oldDict.close();
    oldClient.close();
    if (!oldClient.isClosed()) {
      this.retiredClients.add(oldClient);
    }
    for (const retired of this.retiredClients) {
      if (retired.isClosed()) {
        this.retiredClients.delete(retired);
      }
    }
  }

  public close(): void {
    this.tradeClient.forceClose();
    for (const retired of this.retiredClients) {
      retired.forceClose();
    }
    this.retiredClients.clear();
    this.dictionary.close();
    this.kbStore.close();
  }

  private ensureKbReady(): void {
    if (!this.kbStore.isBuilt()) {
      throw new Error('本地 PoE2 知识库未就绪（data/poe2_knowledge.sqlite）。');
    }
  }

  private async ensureDictReady(): Promise<void> {
    if (!this.dictionary.isBuilt()) {
      if (this.dictionary.rawFilesExist()) {
        this.dictionary.rebuildFromCache();
      } else {
        await this.dictionary.sync(this.tradeClient, false);
      }
    }
  }

  private wrapTradeError(err: unknown): Record<string, unknown> {
    if (err instanceof TradeAPIError) {
      return {
        ok: false,
        error: err.message,
        error_code: err.errorCode,
        status_code: err.statusCode,
        retry_after_seconds: err.retryAfterSeconds,
        rate_limit: this.tradeClient.rateLimiter.status(),
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  public async whisper(input: {
    token?: string;
    mode: 'hideout' | 'whisper';
    itemId?: string | null;
    queryId?: string | null;
  }): Promise<{ ok: boolean; mode: 'hideout' | 'whisper'; token?: string; message: string }> {
    const mode = input.mode === 'whisper' ? 'whisper' : 'hideout';
    const client = this.tradeClient;
    const cfg = this.tradeCfg;
    if (!cfg.poesessid) {
      return {
        ok: false,
        mode,
        message: '请先在设置中填写 POESESSID',
      };
    }

    let activeToken = (input.token || '').trim();
    const itemId = (input.itemId || '').trim();
    const queryId = (input.queryId || '').trim();

    const refreshToken = async (): Promise<string | null> => {
      if (!itemId || !queryId) return null;
      const fetched = await client.fetch(queryId, [itemId], {
        realm: cfg.realm,
        useCache: false,
      });
      const entry = fetched.result[0] as { listing?: Record<string, unknown> } | undefined;
      if (!entry?.listing) return null;
      const fresh = mode === 'hideout' ? entry.listing.hideout_token : entry.listing.whisper_token;
      return typeof fresh === 'string' && fresh ? fresh : null;
    };

    client.beginOp();
    try {
      if (!activeToken || isJwtExpired(activeToken)) {
        const refreshed = await refreshToken();
        if (refreshed) {
          activeToken = refreshed;
        } else if (!activeToken) {
          return { ok: false, mode, message: '该商品可能已售出或下架' };
        }
      }

      let resp: Record<string, unknown>;
      try {
        resp = await client.whisper(activeToken);
      } catch (firstErr) {
        if (
          firstErr instanceof TradeAPIError &&
          (firstErr.statusCode === 400 || firstErr.statusCode === 404) &&
          itemId &&
          queryId
        ) {
          const refreshed = await refreshToken();
          if (!refreshed) {
            return { ok: false, mode, message: '该商品可能已售出或下架' };
          }
          activeToken = refreshed;
          resp = await client.whisper(activeToken);
        } else {
          throw firstErr;
        }
      }

      if (resp.continue === true) {
        resp = await client.whisper(activeToken, { continueAction: true });
      }

      return {
        ok: true,
        mode,
        token: activeToken,
        message: mode === 'hideout' ? '已发送前往藏身处指令' : '已发送游戏内私聊',
      };
    } catch (err) {
      if (err instanceof TradeAPIError) {
        if (err.errorCode === 'auth_or_waf_blocked' || err.errorCode === 'non_json_response') {
          return { ok: false, mode, message: 'POESESSID 已失效，请在设置中更新' };
        }
        if (
          err.errorCode === 'local_rate_limit_cooldown' ||
          err.errorCode === 'remote_rate_limited'
        ) {
          const sec = err.retryAfterSeconds ? Math.ceil(err.retryAfterSeconds) : 5;
          return { ok: false, mode, message: `操作过于频繁，请 ${sec} 秒后再试` };
        }
        if (err.errorCode === 'not_found') {
          return { ok: false, mode, message: '该商品可能已售出或下架' };
        }
        return { ok: false, mode, message: err.message };
      }
      return { ok: false, mode, message: '发送失败，请确认游戏已登录' };
    } finally {
      client.endOp();
    }
  }

  public createTools(opts: { defaultLeague: string }) {
    const { defaultLeague } = opts;
    const queryLeagues = new Map<string, string>();

    return {
      // =====================================================================
      // Knowledge Base Tools (11, local SQLite + FTS5, 0 rate limit)
      // =====================================================================
      kb_get_catalog: tool({
        description:
          '[Level 0 总览] 获取 PoE2 知识库版本号、数据源、实体统计、职业与升华列表、词缀域、mod_pool 与 wiki_docs 目录。',
        inputSchema: z.object({}),
        execute: async () => {
          this.ensureKbReady();
          return { ok: true, ...this.kbStore.getCatalog() };
        },
      }),

      kb_browse_category: tool({
        description: '[Level 1 枚举浏览] 按 entity_type / subtype / category 确定性分页列出实体。',
        inputSchema: z.object({
          entity_type: z.string().describe('实体类型，如 passive/skill_gem/unique/base_item/ascendancy/buff/augment'),
          category: z.string().optional().nullable(),
          subtype: z.string().optional().nullable(),
          offset: z.number().int().optional(),
          limit: z.number().int().optional(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          return {
            ok: true,
            ...this.kbStore.browseCategory(args.entity_type, {
              category: args.category ?? null,
              subtype: args.subtype ?? null,
              offset: args.offset ?? 0,
              limit: args.limit ?? 80,
            }),
          };
        },
      }),

      kb_search_entities: tool({
        description:
          '[Level 1 检索] 英文/国服简中/台服繁中三语检索 PoE2 实体及国服/台服物品索引，返回 canonical_id 供 Level 2 展开。',
        inputSchema: z.object({
          query: z.string(),
          entity_types: z.array(z.string()).optional().nullable(),
          category: z.string().optional().nullable(),
          limit: z.number().int().optional(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          return {
            ok: true,
            ...this.kbStore.searchEntities(args.query, {
              entityTypes: args.entity_types ?? null,
              category: args.category ?? null,
              limit: args.limit ?? 40,
            }),
          };
        },
      }),

      kb_search_bilingual_stats: tool({
        description:
          '[Level 1 三语对齐] 检索国际服英文 ↔ 国服简中 ↔ 台服繁中按 exact stat_id 一一对应的官方词缀译名对照。',
        inputSchema: z.object({
          query: z.string(),
          group: z.string().optional().nullable(),
          limit: z.number().int().optional(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          return {
            ok: true,
            ...this.kbStore.searchBilingualStats(args.query, {
              group: args.group ?? null,
              limit: args.limit ?? 40,
            }),
          };
        },
      }),

      kb_search_mods: tool({
        description:
          '[Level 1 词缀库] 检索全部 RePoE2 词缀（支持 domain/generation_type/tag/max_req_level 过滤），含数值区间与资格标签。',
        inputSchema: z.object({
          query: z.string(),
          domain: z.string().optional().nullable(),
          generation_type: z.string().optional().nullable(),
          tag: z.string().optional().nullable(),
          max_req_level: z.number().int().optional().nullable(),
          limit: z.number().int().optional(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          return {
            ok: true,
            ...this.kbStore.searchMods(args.query, {
              domain: args.domain ?? null,
              generationType: args.generation_type ?? null,
              tag: args.tag ?? null,
              maxReqLevel: args.max_req_level ?? null,
              limit: args.limit ?? 50,
            }),
          };
        },
      }),

      kb_get_mod_pool: tool({
        description:
          '[Level 1/2 词缀池] 查看指定物品类别（如 Bows、Body Armours、Boots）或底材名对应的完整前/后缀词缀池及需求等级。',
        inputSchema: z.object({
          item_class_or_base: z.string(),
          generation_type: z.string().optional().nullable(),
          group: z.string().optional().nullable(),
          limit: z.number().int().optional(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          const res = this.kbStore.getModPool(args.item_class_or_base, {
            generationType: args.generation_type ?? null,
            group: args.group ?? null,
            limit: args.limit ?? 160,
          });
          return { ok: Boolean(res.found), ...res };
        },
      }),

      kb_get_entity_detail: tool({
        description:
          '[Level 2 完整详情] 按 canonical_id 展开完整结构化记录及关联对象（技能成长、升华节点、暗金完整词缀等）。',
        inputSchema: z.object({
          canonical_id: z.string(),
          include_related: z.boolean().optional(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          const ent = this.kbStore.getEntityDetail(
            args.canonical_id,
            args.include_related ?? true
          );
          if (!ent) return { ok: false, error: `未找到 canonical_id='${args.canonical_id}'` };
          return { ok: true, ...ent };
        },
      }),

      kb_get_entities_batch: tool({
        description: '[Level 2 批量展开] 一次性拉取多个 canonical_id 的完整实体记录。',
        inputSchema: z.object({
          canonical_ids: z.array(z.string()),
          include_related: z.boolean().optional(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          return {
            ok: true,
            ...this.kbStore.getEntitiesBatch(args.canonical_ids, args.include_related ?? false),
          };
        },
      }),

      kb_lookup_keywords: tool({
        description: '[Level 2 机制解释] 批量展开 PoE2 官方关键字弹窗（keywords）与 Buff/Debuff 定义。',
        inputSchema: z.object({
          terms: z.array(z.string()),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          return { ok: true, ...this.kbStore.lookupKeywords(args.terms) };
        },
      }),

      kb_search_wiki: tool({
        description:
          '[Level 1 Wiki 检索] 检索 poe2wiki.net（CC BY-NC-SA 3.0）文档，doc_type 可选 mechanics/ailment/crafting/ascendancy/endgame/boss/currency/buff/debuff/league/quest/patch_note/version/guide。',
        inputSchema: z.object({
          query: z.string().optional(),
          doc_type: z.string().optional().nullable(),
          limit: z.number().int().optional(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          return {
            ok: true,
            ...this.kbStore.searchWiki(args.query ?? '', {
              docType: args.doc_type ?? null,
              limit: args.limit ?? 40,
            }),
          };
        },
      }),

      kb_get_wiki_doc: tool({
        description:
          '[Level 2 Wiki 原文] 按 doc_id（如 wiki:Shock、wiki:Version_1.0.1）或标题获取完整正文与来源 URL；大补丁页优先传 section。',
        inputSchema: z.object({
          doc_id_or_title: z.string(),
          section: z.string().optional().nullable(),
        }),
        execute: async (args) => {
          this.ensureKbReady();
          const doc = this.kbStore.getWikiDoc(args.doc_id_or_title, args.section ?? null);
          if (!doc) return { ok: false, error: `未找到 Wiki 文档 '${args.doc_id_or_title}'` };
          return { ok: true, ...doc };
        },
      }),

      // =====================================================================
      // CN Trade2 Market Tools (10)
      // =====================================================================
      trade_list_leagues: tool({
        description: '列出国服市集可用赛季（仅在准备查价/找装备时调用，纯知识咨询勿调）。',
        inputSchema: z.object({}),
        execute: async () => {
          await this.ensureDictReady();
          const meta = this.dictionary.getMeta();
          const syncedAt = meta.synced_at ? Number.parseFloat(meta.synced_at) : null;
          return {
            ok: true,
            realm: this.tradeCfg.realm,
            default_league: defaultLeague,
            leagues: this.dictionary.listLeagues(),
            dictionary_synced_at: formatTs(syncedAt),
            dictionary_stale: this.dictionary.isStale(),
          };
        },
      }),

      trade_search_stats: tool({
        description: '在本地国服字典检索词缀 stat_id（支持中文模糊搜索与常见同义词）。',
        inputSchema: z.object({
          query: z.string(),
          group: z.string().optional().nullable(),
          limit: z.number().int().optional(),
        }),
        execute: async (args) => {
          await this.ensureDictReady();
          const results = this.dictionary.searchStats(args.query, {
            group: args.group ?? null,
            limit: args.limit ?? 30,
          });
          return { ok: true, query: args.query, count: results.length, results };
        },
      }),

      trade_search_items_dict: tool({
        description: '在本地国服字典检索物品底材、暗金、宝石、通货等（返回 category、type、name）。',
        inputSchema: z.object({
          query: z.string(),
          category: z.string().optional().nullable(),
          unique_only: z.boolean().optional(),
          limit: z.number().int().optional(),
        }),
        execute: async (args) => {
          await this.ensureDictReady();
          const results = this.dictionary.searchItems(args.query, {
            category: args.category ?? null,
            uniqueOnly: args.unique_only ?? false,
            limit: args.limit ?? 30,
          });
          return { ok: true, query: args.query, count: results.length, results };
        },
      }),

      trade_get_filters: tool({
        description: '查看国服 Trade2 合法的筛选分组与枚举选项（不传 section 返回全部）。',
        inputSchema: z.object({
          section: z.string().optional().nullable(),
        }),
        execute: async (args) => {
          await this.ensureDictReady();
          const filters = this.dictionary.getFilters(args.section ?? null);
          if (args.section && Object.keys(filters).length === 0) {
            return {
              ok: false,
              error: `未知筛选分组 '${args.section}'`,
              available_sections: Object.keys(this.dictionary.getFilters()).sort(),
            };
          }
          return { ok: true, filters };
        },
      }),

      trade_validate_query: tool({
        description:
          '本地校验 Trade2 搜索 payload（0 网络消耗，正式查市集前必调；纯知识咨询禁调）。',
        inputSchema: z.object({
          query: z.record(z.string(), z.unknown()),
          league: z.string().optional().nullable(),
          sort: z.record(z.string(), z.unknown()).optional().nullable(),
        }),
        execute: async (args) => {
          await this.ensureDictReady();
          const res = validateSearchPayload(this.dictionary, args.query, {
            league: args.league ?? null,
            sort: args.sort ?? null,
          });
          return { ok: res.valid, ...res };
        },
      }),

      trade_search_market: tool({
        description: `执行国服市集检索（仅限明确查价/估价/找在售装备时调用；默认赛季 ${defaultLeague}，默认 status=securable 立即购买）。多抗性/多属性需求优先使用 stats 的 count/weight 组；建议先经 trade_validate_query 校验，0 结果最多放宽 1~2 次，遇限流或鉴权错误勿原地重试。返回 query_id、league、total、价格统计、前 fetch_limit 条完整挂单（含交互 token）与后续待翻页 next_item_ids。`,
        inputSchema: z.object({
          league: z.string().optional().describe(`目标赛季，默认 ${defaultLeague}`),
          query: z.record(z.string(), z.unknown()),
          sort: z.record(z.string(), z.unknown()).optional().nullable(),
          fetch_limit: z.number().int().optional(),
          compute_metrics: z.boolean().optional(),
          use_cache: z.boolean().optional(),
        }),
        execute: async (args) => {
          await this.ensureDictReady();
          const targetLeague = args.league?.trim() || defaultLeague;
          const check = validateSearchPayload(this.dictionary, args.query, {
            league: targetLeague,
            sort: args.sort ?? null,
          });
          if (!check.valid) {
            return {
              ok: false,
              stage: 'validation',
              errors: check.errors,
              warnings: check.warnings,
            };
          }

          const clampedFetch = Math.min(
            this.tradeCfg.maxFetchItems,
            Math.max(0, args.fetch_limit ?? 10)
          );
          const computeMetrics = args.compute_metrics ?? true;
          const useCache = args.use_cache ?? true;

          let searchResp: Record<string, unknown> & { _cached: boolean; _fetched_at: number };
          try {
            searchResp = await this.tradeClient.search(targetLeague, check.payload, useCache);
          } catch (err) {
            return { stage: 'search', ...this.wrapTradeError(err) };
          }

          const queryId = String(searchResp.id || '');
          const allIds = Array.isArray(searchResp.result) ? searchResp.result.map(String) : [];
          const total = typeof searchResp.total === 'number' ? searchResp.total : allIds.length;
          if (queryId) {
            queryLeagues.set(queryId, targetLeague);
          }
          const marketUrl = queryId ? this.tradeClient.buildSearchUrl(targetLeague, queryId) : null;

          let items: ReturnType<typeof summarizeListing>[] = [];
          let fetchCached = 0;
          let fetchLive = 0;
          let fetchWarning: string | undefined;

          if (queryId && allIds.length > 0 && clampedFetch > 0) {
            try {
              const fetchResp = await this.tradeClient.fetch(queryId, allIds.slice(0, clampedFetch), {
                realm: this.tradeCfg.realm,
                useCache,
              });
              fetchCached = fetchResp._cached_count;
              fetchLive = fetchResp._fetched_count;
              items = fetchResp.result.map((e) => summarizeListing(e, computeMetrics));
            } catch (err) {
              fetchWarning = err instanceof Error ? err.message : String(err);
            }
          }

          const priceSummary = summarizePrices(items);
          const fetchedAt = formatTs(searchResp._fetched_at);

          const hasInstantBuy = items.some((it) => it.seller.method === 'psapi');
          const out: Record<string, unknown> = {
            ok: true,
            league: targetLeague,
            query_id: queryId,
            total,
            returned_ids_count: allIds.length,
            fetched_count: items.length,
            market_url: marketUrl,
            search_cached: searchResp._cached,
            fetch_cache_hits: fetchCached,
            fetch_live_items: fetchLive,
            fetched_at: fetchedAt,
            warnings: check.warnings,
            price_summary: priceSummary,
            items,
            rate_limit: this.tradeClient.rateLimiter.status(),
          };
          if (hasInstantBuy) {
            out.method_note = 'method="psapi" 表示游戏内一口价托管直购，卖家离线亦可直接购买。';
          }
          if (allIds.length > clampedFetch) {
            out.next_item_ids = allIds.slice(clampedFetch);
          }
          if (fetchWarning) out.fetch_warning = fetchWarning;
          return out;
        },
      }),

      trade_fetch_listings: tool({
        description:
          '基于已有 query_id 翻页拉取更多挂单详情（单次最多 10-20 条），返回完整挂单数据（含交互 token）。跨轮次翻页时建议一并传入原检索的 league。',
        inputSchema: z.object({
          query_id: z.string(),
          item_ids: z.array(z.string()),
          league: z
            .string()
            .optional()
            .describe('可选，原查询所属赛季；跨轮次翻页建议显式传入'),
          compute_metrics: z.boolean().optional(),
          use_cache: z.boolean().optional(),
        }),
        execute: async (args) => {
          const queryId = args.query_id.trim();
          if (!queryId || args.item_ids.length === 0) {
            return { ok: false, error: 'query_id 和 item_ids 不能为空' };
          }
          const targetLeague = args.league?.trim() || queryLeagues.get(queryId) || defaultLeague;
          try {
            const resp = await this.tradeClient.fetch(queryId, args.item_ids, {
              realm: this.tradeCfg.realm,
              useCache: args.use_cache ?? true,
            });
            const items = resp.result.map((e) =>
              summarizeListing(e, args.compute_metrics ?? true)
            );
            const priceSummary = summarizePrices(items);
            const fetchedAt = formatTs(resp._fetched_at);

            return {
              ok: true,
              league: targetLeague,
              query_id: queryId,
              market_url: this.tradeClient.buildSearchUrl(targetLeague, queryId),
              fetched_count: items.length,
              fetched_at: fetchedAt,
              price_summary: priceSummary,
              items,
              rate_limit: this.tradeClient.rateLimiter.status(),
            };
          } catch (err) {
            return this.wrapTradeError(err);
          }
        },
      }),

      trade_parse_item_text: tool({
        description: '纯本地解析游戏内 Ctrl+C 复制的 PoE2 装备文本（中/英文）。',
        inputSchema: z.object({
          text: z.string(),
        }),
        execute: async (args) => {
          const parsed = parseItemText(args.text);
          return { ok: !parsed.error, ...parsed };
        },
      }),

      trade_get_rate_limit_status: tool({
        description: '查看国服市集限流状态与缓存统计（不含密钥）。',
        inputSchema: z.object({}),
        execute: async () => ({
          ok: true,
          has_poesessid: Boolean(this.tradeCfg.poesessid),
          rate_limit: this.tradeClient.rateLimiter.status(),
          cache: this.tradeClient.cache.stats(),
          dictionary_built: this.dictionary.isBuilt(),
          dictionary_stale: this.dictionary.isStale(),
        }),
      }),

      trade_sync_dictionary: tool({
        description: '同步国服 Trade2 静态字典到本地 SQLite（仅在过期或用户明确要求时调用）。',
        inputSchema: z.object({
          force: z.boolean().optional(),
        }),
        execute: async (args) => {
          try {
            const res = await this.dictionary.sync(this.tradeClient, args.force ?? false);
            return { ok: true, ...res, rate_limit: this.tradeClient.rateLimiter.status() };
          } catch (err) {
            return this.wrapTradeError(err);
          }
        },
      }),
    };
  }
}
