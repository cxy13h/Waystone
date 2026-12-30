/**
 * Maps internal MCP tool calls to brief, player-friendly Chinese step labels
 * and concise human-readable details (preserving exact execution order while
 * shielding players from tool names, JSON payloads, and technical IDs).
 */

export interface ActivityMeta {
  group: string;
  runningLabel: string;
  doneLabel: string;
}

const TOOL_ACTIVITY_MAP: Record<string, ActivityMeta> = {
  kb_get_catalog: {
    group: "kb",
    runningLabel: "查看资料目录",
    doneLabel: "查看资料目录",
  },
  kb_browse_category: {
    group: "kb",
    runningLabel: "浏览资料分类",
    doneLabel: "浏览资料分类",
  },
  kb_search_entities: {
    group: "kb",
    runningLabel: "查阅游戏资料",
    doneLabel: "查阅游戏资料",
  },
  kb_get_entity_detail: {
    group: "kb",
    runningLabel: "查阅条目详情",
    doneLabel: "查阅条目详情",
  },
  kb_get_entities_batch: {
    group: "kb",
    runningLabel: "批量查阅条目详情",
    doneLabel: "批量查阅条目详情",
  },
  kb_lookup_keywords: {
    group: "kb",
    runningLabel: "查阅机制说明",
    doneLabel: "查阅机制说明",
  },
  kb_search_wiki: {
    group: "wiki",
    runningLabel: "检索百科与更新记录",
    doneLabel: "检索百科与更新记录",
  },
  kb_get_wiki_doc: {
    group: "wiki",
    runningLabel: "阅读百科正文",
    doneLabel: "阅读百科正文",
  },
  kb_search_bilingual_stats: {
    group: "affix",
    runningLabel: "核对词缀与译名",
    doneLabel: "核对词缀与译名",
  },
  kb_search_mods: {
    group: "affix",
    runningLabel: "检索装备词缀",
    doneLabel: "检索装备词缀",
  },
  kb_get_mod_pool: {
    group: "affix",
    runningLabel: "查看装备词缀池",
    doneLabel: "查看装备词缀池",
  },
  trade_search_stats: {
    group: "affix",
    runningLabel: "核对市集词缀",
    doneLabel: "核对市集词缀",
  },
  trade_search_items_dict: {
    group: "affix",
    runningLabel: "核对市集物品",
    doneLabel: "核对市集物品",
  },
  trade_get_filters: {
    group: "prep",
    runningLabel: "确认筛选选项",
    doneLabel: "确认筛选选项",
  },
  trade_parse_item_text: {
    group: "parse",
    runningLabel: "解析装备文本",
    doneLabel: "解析装备文本",
  },
  trade_list_leagues: {
    group: "prep",
    runningLabel: "确认可用赛季",
    doneLabel: "确认可用赛季",
  },
  trade_validate_query: {
    group: "prep",
    runningLabel: "整理筛选条件",
    doneLabel: "整理筛选条件",
  },
  trade_get_rate_limit_status: {
    group: "prep",
    runningLabel: "检查市集状态",
    doneLabel: "检查市集状态",
  },
  trade_search_market: {
    group: "market",
    runningLabel: "检索国服市集",
    doneLabel: "检索国服市集",
  },
  trade_fetch_listings: {
    group: "market",
    runningLabel: "获取装备详情",
    doneLabel: "获取装备详情",
  },
  trade_sync_dictionary: {
    group: "sync",
    runningLabel: "更新本地词典",
    doneLabel: "更新本地词典",
  },
  kb_sync_sources: {
    group: "sync",
    runningLabel: "更新本地资料库",
    doneLabel: "更新本地资料库",
  },
};

const DEFAULT_ACTIVITY: ActivityMeta = {
  group: "general",
  runningLabel: "查询资料",
  doneLabel: "查询资料",
};

const ENTITY_TYPE_LABELS: Record<string, string> = {
  passive: "天赋",
  skill_gem: "技能宝石",
  skill: "技能",
  unique: "传奇暗金",
  base_item: "装备底材",
  ascendancy: "升华",
  class: "职业",
  keyword: "机制词条",
  buff: "状态效果",
  augment: "符文与灵魂核心",
  world_area: "区域地图",
};

const FILTER_SECTION_LABELS: Record<string, string> = {
  status_filters: "交易状态",
  type_filters: "物品类别与稀有度",
  equipment_filters: "装备面板数值",
  req_filters: "装备需求",
  map_filters: "地图与引路石",
  misc_filters: "物品等级与特殊属性",
  trade_filters: "价格与交易方式",
};

function clip(raw: string, max = 36): string {
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s) return "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function asStr(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function cleanWikiTitle(raw: string): string {
  return raw.replace(/^wiki:/i, "").replace(/_/g, " ").trim();
}

export function getToolActivityMeta(toolName: string): ActivityMeta {
  return TOOL_ACTIVITY_MAP[toolName] ?? DEFAULT_ACTIVITY;
}

/**
 * Extracts a short, player-readable hint from tool arguments (never leaks IDs/JSON).
 */
export function summarizeToolStartDetail(
  toolName: string,
  args: Record<string, unknown>,
): string | undefined {
  switch (toolName) {
    case "kb_search_entities":
    case "kb_search_bilingual_stats":
    case "kb_search_mods":
    case "kb_search_wiki":
    case "trade_search_stats":
    case "trade_search_items_dict": {
      const q = asStr(args.query);
      return q ? clip(q) : undefined;
    }
    case "kb_lookup_keywords": {
      if (Array.isArray(args.terms)) {
        const terms = args.terms.filter((t): t is string => typeof t === "string" && t.trim().length > 0);
        if (terms.length > 0) return clip(terms.slice(0, 4).join("、"));
      }
      return undefined;
    }
    case "kb_get_mod_pool": {
      const target = asStr(args.item_class_or_base);
      return target ? clip(target) : undefined;
    }
    case "kb_browse_category": {
      const et = asStr(args.entity_type);
      const label = ENTITY_TYPE_LABELS[et] ?? "";
      const cat = asStr(args.category);
      const parts = [label, cat].filter(Boolean);
      return parts.length > 0 ? clip(parts.join(" · ")) : undefined;
    }
    case "kb_get_entities_batch": {
      if (Array.isArray(args.canonical_ids) && args.canonical_ids.length > 0) {
        return `${args.canonical_ids.length} 项`;
      }
      return undefined;
    }
    case "kb_get_wiki_doc": {
      const title = cleanWikiTitle(asStr(args.doc_id_or_title));
      const sec = asStr(args.section);
      const parts = [title, sec].filter(Boolean);
      return parts.length > 0 ? clip(parts.join(" · ")) : undefined;
    }
    case "trade_get_filters": {
      const sec = asStr(args.section);
      return sec ? (FILTER_SECTION_LABELS[sec] ?? undefined) : "全部条件";
    }
    case "trade_validate_query":
    case "trade_search_market": {
      const league = asStr(args.league);
      return league ? clip(league) : undefined;
    }
    case "trade_fetch_listings": {
      if (Array.isArray(args.item_ids) && args.item_ids.length > 0) {
        return `${args.item_ids.length} 件`;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Refines the step detail after completion with concise player-readable outcome info.
 */
export function summarizeToolDoneDetail(
  toolName: string,
  args: Record<string, unknown>,
  rawOutput: string,
): string | undefined {
  const startDetail = summarizeToolStartDetail(toolName, args);
  let parsed: Record<string, unknown> | null = null;
  try {
    const obj = JSON.parse(rawOutput);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      parsed = obj as Record<string, unknown>;
    }
  } catch {
    return startDetail;
  }
  if (!parsed) return startDetail;

  switch (toolName) {
    case "trade_search_market": {
      if (parsed.ok) {
        const league = asStr(parsed.league) || startDetail;
        const total = typeof parsed.total === "number" ? parsed.total : null;
        const fetched = typeof parsed.fetched_count === "number" ? parsed.fetched_count : null;
        const parts: string[] = [];
        if (league) parts.push(league);
        if (total !== null) {
          parts.push(
            total === 0
              ? "暂无匹配"
              : fetched && fetched > 0
                ? `匹配 ${total.toLocaleString("zh-CN")} 件（取前 ${fetched} 件）`
                : `匹配 ${total.toLocaleString("zh-CN")} 件`,
          );
        }
        return clip(parts.join(" · "), 44);
      }
      if (parsed.stage === "validation") return "条件需调整";
      if (parsed.error_code === "local_rate_limit_cooldown" || parsed.error_code === "remote_rate_limited") {
        return "请求过频，已触发保护";
      }
      if (parsed.error_code === "auth_or_waf_blocked") return "市集登录态需更新";
      return startDetail ? `${startDetail} · 查询未成功` : "查询未成功";
    }
    case "trade_fetch_listings": {
      const fetched = typeof parsed.fetched_count === "number" ? parsed.fetched_count : null;
      return fetched !== null ? `已获取 ${fetched} 件` : startDetail;
    }
    case "trade_parse_item_text": {
      const name = asStr(parsed.name);
      const typeLine = asStr(parsed.type_line);
      const label = [name, typeLine].filter(Boolean).join(" ");
      return label ? clip(label) : startDetail;
    }
    case "kb_get_entity_detail": {
      const nameCn = asStr(parsed.name_cn);
      const nameEn = asStr(parsed.name_en);
      const label = nameCn || nameEn;
      return label ? clip(label) : startDetail;
    }
    case "kb_get_wiki_doc": {
      const title = asStr(parsed.title);
      const matched = asStr(parsed.matched_section);
      const parts = [title, matched].filter(Boolean);
      return parts.length > 0 ? clip(parts.join(" · "), 42) : startDetail;
    }
    case "trade_validate_query": {
      if (parsed.ok === false) return "需修正筛选条件";
      return startDetail ? `${startDetail} · 通过` : "条件有效";
    }
    default:
      return startDetail;
  }
}
