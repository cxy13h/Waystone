/**
 * Local validation and normalization for CN PoE2 Trade2 search payloads (0 network cost).
 */

import type { TradeDictionary } from "./tradeDictionary";

const ALLOWED_STAT_GROUP_TYPES = new Set(["and", "not", "count", "weight", "if", "weighted_sum"]);
const COMMON_SORT_VALUES = new Set(["asc", "desc"]);
const EXTRA_STATUS_OPTIONS = new Set(["any", "online", "onlineleague", "securable"]);

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  payload: Record<string, unknown>;
}

export function validateSearchPayload(
  dictionary: TradeDictionary,
  query: unknown,
  opts: { league?: string | null; sort?: Record<string, unknown> | null } = {},
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!query || typeof query !== "object" || Array.isArray(query)) {
    return { valid: false, errors: ["query 必须是 JSON 对象。"], warnings: [], payload: {} };
  }

  const q = structuredClone(query) as Record<string, unknown>;

  if (opts.league !== undefined && opts.league !== null) {
    if (!opts.league.trim()) {
      errors.push("league 不能为空。");
    } else if (!dictionary.hasLeague(opts.league)) {
      const available = dictionary.listLeagues().map((x) => x.id);
      errors.push(`未知赛季 '${opts.league}'，当前可选赛季: ${JSON.stringify(available)}`);
    }
  }

  const schemaMap = dictionary.getFilterSchemaMap();
  const statusOptions = schemaMap.status_filters?.status?.optionIds ?? new Set<string>();

  if (!q.status || typeof q.status !== "object" || Array.isArray(q.status)) {
    const def = statusOptions.has("securable") ? "securable" : "any";
    q.status = { option: def };
    warnings.push(`未指定 query.status，已默认设置为 {"option": "${def}"}。`);
  } else {
    const opt = (q.status as Record<string, unknown>).option;
    if (opt === null || opt === undefined) {
      errors.push("query.status.option 不能为空。");
    } else {
      const optStr = String(opt);
      if (!statusOptions.has(optStr)) {
        if (EXTRA_STATUS_OPTIONS.has(optStr)) {
          warnings.push(
            `status='${optStr}' 不在国服 filters.json 声明列表 ${JSON.stringify([...statusOptions])} 中，将按原值透传。`,
          );
        } else {
          const allOpts = [...new Set([...statusOptions, ...EXTRA_STATUS_OPTIONS])].sort();
          errors.push(`无效的 status.option='${optStr}'，可选值: ${JSON.stringify(allOpts)}`);
        }
      }
    }
  }

  let itemType: unknown = q.type;
  let itemName: unknown = q.name;
  if (itemType && typeof itemType === "object") itemType = (itemType as Record<string, unknown>).option;
  if (itemName && typeof itemName === "object") itemName = (itemName as Record<string, unknown>).option;
  if (itemType && !dictionary.hasItem({ itemType: String(itemType) })) {
    warnings.push(`未在字典中精确匹配到 type='${String(itemType)}'，建议先核对物品字典。`);
  }
  if (itemName && !dictionary.hasItem({ itemName: String(itemName) })) {
    warnings.push(`未在字典中精确匹配到 name='${String(itemName)}'，建议先核对物品字典。`);
  }

  if (q.stats === undefined || q.stats === null) {
    q.stats = [{ type: "and", filters: [] }];
  } else if (!Array.isArray(q.stats)) {
    errors.push("query.stats 必须是数组。");
  } else {
    q.stats.forEach((grp, gi) => {
      if (!grp || typeof grp !== "object" || Array.isArray(grp)) {
        errors.push(`query.stats[${gi}] 必须是对象。`);
        return;
      }
      const g = grp as Record<string, unknown>;
      const gtype = String(g.type ?? "");
      if (!ALLOWED_STAT_GROUP_TYPES.has(gtype)) {
        errors.push(`query.stats[${gi}].type='${gtype}' 非法。`);
      }
      if ((gtype === "count" || gtype === "weight" || gtype === "weighted_sum") && "value" in g) {
        const gval = g.value;
        if (!gval || typeof gval !== "object" || Array.isArray(gval)) {
          errors.push(`query.stats[${gi}].value 必须是对象（如 {"min": 2}）。`);
        } else {
          const gv = gval as Record<string, unknown>;
          for (const k of ["min", "max"]) {
            if (gv[k] !== undefined && gv[k] !== null && typeof gv[k] !== "number") {
              errors.push(`query.stats[${gi}].value.${k} 必须是数字。`);
            }
          }
        }
      }
      if (!Array.isArray(g.filters)) {
        errors.push(`query.stats[${gi}] 缺少 filters 数组。`);
        return;
      }
      g.filters.forEach((flt, fi) => {
        if (!flt || typeof flt !== "object" || Array.isArray(flt)) {
          errors.push(`query.stats[${gi}].filters[${fi}] 必须是对象。`);
          return;
        }
        const f = flt as Record<string, unknown>;
        if (!f.id || typeof f.id !== "string") {
          errors.push(`query.stats[${gi}].filters[${fi}].id 缺失或不是字符串。`);
          return;
        }
        if (!dictionary.getStatById(f.id)) {
          errors.push(`未知词缀 ID '${f.id}'（stats[${gi}].filters[${fi}]），请先查询词缀字典。`);
        }
        if (f.value !== undefined && f.value !== null) {
          if (typeof f.value !== "object" || Array.isArray(f.value)) {
            errors.push(`stats[${gi}].filters[${fi}].value 必须是对象。`);
          } else {
            const fv = f.value as Record<string, unknown>;
            for (const k of ["min", "max", "weight"]) {
              if (fv[k] !== undefined && fv[k] !== null && typeof fv[k] !== "number") {
                errors.push(`stats[${gi}].filters[${fi}].value.${k} 必须是数字。`);
              }
            }
          }
        }
      });
    });
  }

  if (q.filters !== undefined && q.filters !== null) {
    if (typeof q.filters !== "object" || Array.isArray(q.filters)) {
      errors.push("query.filters 必须是对象。");
    } else {
      for (const [secId, secObj] of Object.entries(q.filters as Record<string, unknown>)) {
        if (!(secId in schemaMap)) {
          errors.push(`未知筛选分组 '${secId}'，合法分组: ${JSON.stringify(Object.keys(schemaMap).sort())}`);
          continue;
        }
        if (!secObj || typeof secObj !== "object" || Array.isArray(secObj)) {
          errors.push(`query.filters.${secId} 必须是对象。`);
          continue;
        }
        const inner = (secObj as Record<string, unknown>).filters;
        if (inner === undefined || inner === null) continue;
        if (typeof inner !== "object" || Array.isArray(inner)) {
          errors.push(`query.filters.${secId}.filters 必须是对象。`);
          continue;
        }
        const secFields = schemaMap[secId];
        for (const [fid, fval] of Object.entries(inner as Record<string, unknown>)) {
          if (!(fid in secFields)) {
            errors.push(
              `未知筛选字段 '${secId}.${fid}'，可选字段: ${JSON.stringify(Object.keys(secFields).sort())}`,
            );
            continue;
          }
          if (!fval || typeof fval !== "object" || Array.isArray(fval)) {
            errors.push(`query.filters.${secId}.filters.${fid} 必须是对象。`);
            continue;
          }
          const fv = fval as Record<string, unknown>;
          const meta = secFields[fid];
          if (fv.option !== undefined && fv.option !== null) {
            const optStr = String(fv.option);
            if (meta.optionIds && !meta.optionIds.has(optStr)) {
              errors.push(
                `筛选字段 '${secId}.${fid}' 的 option='${optStr}' 非法，可选值: ${JSON.stringify([...meta.optionIds].sort())}`,
              );
            }
          }
          for (const nk of ["min", "max"]) {
            if (fv[nk] !== undefined && fv[nk] !== null && typeof fv[nk] !== "number") {
              errors.push(`筛选字段 '${secId}.${fid}.${nk}' 必须是数字。`);
            }
          }
        }
      }
    }
  }

  const normalizedSort: Record<string, unknown> = opts.sort
    ? structuredClone(opts.sort)
    : { price: "asc" };
  if (typeof normalizedSort !== "object" || Array.isArray(normalizedSort) || Object.keys(normalizedSort).length === 0) {
    errors.push('sort 必须是非空 JSON 对象（如 {"price": "asc"}）。');
  } else {
    for (const [sk, sv] of Object.entries(normalizedSort)) {
      if (!COMMON_SORT_VALUES.has(String(sv))) {
        errors.push(`sort.${sk}='${String(sv)}' 非法，仅支持 'asc' 或 'desc'。`);
      }
      if (sk.startsWith("stat.")) {
        const sid = sk.slice("stat.".length);
        if (!dictionary.getStatById(sid)) {
          errors.push(`sort 字段引用的词缀 ID '${sid}' 不存在。`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    payload: { query: q, sort: normalizedSort },
  };
}
