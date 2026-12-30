/**
 * Adaptive, header-aware, persisted rate limiter for Tencent CN Trade2 API.
 */

import type { PersistentCache } from "./tradeCache";

export class RateLimitCooldownError extends Error {
  readonly waitSeconds: number;
  readonly group: string;
  readonly policy: string | null;

  constructor(message: string, waitSeconds: number, group: string, policy: string | null = null) {
    super(message);
    this.name = "RateLimitCooldownError";
    this.waitSeconds = Math.round(waitSeconds * 100) / 100;
    this.group = group;
    this.policy = policy;
  }
}

export interface RateWindowRule {
  max_hits: number;
  window_seconds: number;
  penalty_seconds: number;
}

export interface RateWindowState {
  current_hits: number;
  window_seconds: number;
  active_penalty_seconds: number;
}

export interface PolicySnapshot {
  policy: string;
  rules: Record<string, RateWindowRule[]>;
  states: Record<string, RateWindowState[]>;
  updated_at: number;
  cooldown_until: number;
}

function parseTriplets(raw: string | null | undefined): Array<[number, number, number]> {
  if (!raw) return [];
  const out: Array<[number, number, number]> = [];
  for (const part of raw.split(",")) {
    const pieces = part.trim().split(":").map((p) => p.trim());
    if (pieces.length !== 3) continue;
    const a = Number.parseInt(pieces[0], 10);
    const b = Number.parseInt(pieces[1], 10);
    const c = Number.parseInt(pieces[2], 10);
    if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) {
      out.push([a, b, c]);
    }
  }
  return out;
}

function normalizeHeaders(headers: Headers | Record<string, string>): Record<string, string> {
  const lower: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((v, k) => {
      lower[k.toLowerCase()] = v;
    });
  } else {
    for (const [k, v] of Object.entries(headers)) {
      lower[k.toLowerCase()] = v;
    }
  }
  return lower;
}

export function parseRateLimitHeaders(
  headers: Headers | Record<string, string>,
  now?: number,
): PolicySnapshot | null {
  const lower = normalizeHeaders(headers);
  const policy = (lower["x-rate-limit-policy"] || "").trim();
  const rulesRaw = (lower["x-rate-limit-rules"] || "").trim();
  if (!policy && !rulesRaw) return null;

  const ruleNames = rulesRaw
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
  const rules: Record<string, RateWindowRule[]> = {};
  const states: Record<string, RateWindowState[]> = {};

  for (const name of ruleNames) {
    const key = name.toLowerCase();
    const parsedRules = parseTriplets(lower[`x-rate-limit-${key}`]).map(([a, b, c]) => ({
      max_hits: a,
      window_seconds: b,
      penalty_seconds: c,
    }));
    const parsedStates = parseTriplets(lower[`x-rate-limit-${key}-state`]).map(([a, b, c]) => ({
      current_hits: a,
      window_seconds: b,
      active_penalty_seconds: c,
    }));
    if (parsedRules.length > 0) rules[name] = parsedRules;
    if (parsedStates.length > 0) states[name] = parsedStates;
  }

  return {
    policy: policy || "unknown",
    rules,
    states,
    updated_at: now ?? Date.now() / 1000,
    cooldown_until: 0,
  };
}

export function parseRetryAfter(headers: Headers | Record<string, string>): number | null {
  const lower = normalizeHeaders(headers);
  const raw = lower["retry-after"];
  if (!raw) return null;
  const n = Number.parseFloat(raw.trim());
  return Number.isFinite(n) ? Math.max(0, n) : null;
}

const DEFAULT_FALLBACK_RULES: Record<string, RateWindowRule[]> = {
  data: [{ max_hits: 8, window_seconds: 60, penalty_seconds: 0 }],
  search: [
    { max_hits: 4, window_seconds: 10, penalty_seconds: 0 },
    { max_hits: 12, window_seconds: 60, penalty_seconds: 0 },
  ],
  fetch: [
    { max_hits: 6, window_seconds: 10, penalty_seconds: 0 },
    { max_hits: 18, window_seconds: 60, penalty_seconds: 0 },
  ],
  whisper: [
    { max_hits: 5, window_seconds: 10, penalty_seconds: 0 },
    { max_hits: 15, window_seconds: 60, penalty_seconds: 0 },
  ],
};

const DEFAULT_GROUP_MIN_INTERVAL: Record<string, number> = {
  data: 2.0,
  search: 2.5,
  fetch: 1.5,
  whisper: 1.0,
};

const STATE_KEY = "trade2_rate_limiter_v1";

interface PersistedState {
  last_global_request_at?: number;
  last_group_request_at?: Record<string, number>;
  group_to_policy?: Record<string, string>;
  global_cooldown_until?: number;
  consecutive_429?: number;
  policies?: Record<string, PolicySnapshot>;
  group_history?: Record<string, number[]>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class TradeRateLimiter {
  readonly minRequestIntervalSeconds: number;
  readonly safetyBufferSeconds: number;
  readonly maxAutoWaitSeconds: number;
  private readonly stateStore: PersistentCache | null;

  private lastGlobalRequestAt = 0;
  private lastGroupRequestAt: Record<string, number> = {};
  private groupHistory: Record<string, number[]> = {};
  private groupToPolicy: Record<string, string> = {};
  private policies: Record<string, PolicySnapshot> = {};
  private globalCooldownUntil = 0;
  private consecutive429 = 0;
  private mutex: Promise<void> = Promise.resolve();

  constructor(options: {
    minRequestIntervalSeconds?: number;
    safetyBufferSeconds?: number;
    maxAutoWaitSeconds?: number;
    stateStore?: PersistentCache | null;
  } = {}) {
    this.minRequestIntervalSeconds = options.minRequestIntervalSeconds ?? 1.5;
    this.safetyBufferSeconds = options.safetyBufferSeconds ?? 1.0;
    this.maxAutoWaitSeconds = options.maxAutoWaitSeconds ?? 15.0;
    this.stateStore = options.stateStore ?? null;
    this.loadState();
  }

  private withLock<T>(fn: () => Promise<T> | T): Promise<T> {
    const prev = this.mutex;
    let release!: () => void;
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    return prev.then(fn).finally(() => release());
  }

  private loadState(): void {
    if (!this.stateStore) return;
    const data = this.stateStore.getState<PersistedState>(STATE_KEY);
    if (!data || typeof data !== "object") return;
    this.lastGlobalRequestAt = Number(data.last_global_request_at || 0);
    this.lastGroupRequestAt = { ...(data.last_group_request_at || {}) };
    this.groupToPolicy = { ...(data.group_to_policy || {}) };
    this.globalCooldownUntil = Number(data.global_cooldown_until || 0);
    this.consecutive429 = Number(data.consecutive_429 || 0);
    this.policies = { ...(data.policies || {}) };
    const now = Date.now() / 1000;
    for (const [g, list] of Object.entries(data.group_history || {})) {
      this.groupHistory[g] = list.map(Number).filter((ts) => now - ts <= 3600);
    }
  }

  private persistState(): void {
    if (!this.stateStore) return;
    const now = Date.now() / 1000;
    const trimmedHistory: Record<string, number[]> = {};
    for (const [g, arr] of Object.entries(this.groupHistory)) {
      trimmedHistory[g] = arr.filter((ts) => now - ts <= 3600);
    }
    this.stateStore.setState(STATE_KEY, {
      last_global_request_at: this.lastGlobalRequestAt,
      last_group_request_at: this.lastGroupRequestAt,
      group_to_policy: this.groupToPolicy,
      global_cooldown_until: this.globalCooldownUntil,
      consecutive_429: this.consecutive429,
      policies: this.policies,
      group_history: trimmedHistory,
    });
  }

  private pruneHistory(group: string, now: number): number[] {
    const arr = this.groupHistory[group] ?? (this.groupHistory[group] = []);
    let maxWindow = 60;
    for (const r of DEFAULT_FALLBACK_RULES[group] || []) {
      maxWindow = Math.max(maxWindow, r.window_seconds);
    }
    const pName = this.groupToPolicy[group];
    if (pName && this.policies[pName]) {
      for (const rl of Object.values(this.policies[pName].rules)) {
        for (const r of rl) maxWindow = Math.max(maxWindow, r.window_seconds);
      }
    }
    const cutoff = now - maxWindow - this.safetyBufferSeconds;
    while (arr.length > 0 && arr[0] < cutoff) arr.shift();
    return arr;
  }

  computeRequiredWait(
    group: string,
    now?: number,
  ): { wait: number; reason: string | null; policy: string | null } {
    const ts = now ?? Date.now() / 1000;
    let wait = 0;
    let reason: string | null = null;
    const policyName = this.groupToPolicy[group] ?? null;

    if (this.globalCooldownUntil > ts) {
      const c = this.globalCooldownUntil - ts;
      if (c > wait) {
        wait = c;
        reason = "429 全局冷却中";
      }
    }

    const globalNext = this.lastGlobalRequestAt + this.minRequestIntervalSeconds;
    if (globalNext > ts) {
      const c = globalNext - ts;
      if (c > wait) {
        wait = c;
        reason = "全局最小请求间隔";
      }
    }

    const groupInterval = Math.max(
      this.minRequestIntervalSeconds,
      DEFAULT_GROUP_MIN_INTERVAL[group] ?? 1.5,
    );
    const groupNext = (this.lastGroupRequestAt[group] ?? 0) + groupInterval;
    if (groupNext > ts) {
      const c = groupNext - ts;
      if (c > wait) {
        wait = c;
        reason = `${group} 接口最小间隔`;
      }
    }

    const dq = this.pruneHistory(group, ts);
    for (const rule of DEFAULT_FALLBACK_RULES[group] || []) {
      const recent = dq.filter((t) => ts - t < rule.window_seconds);
      if (recent.length >= rule.max_hits) {
        const c = recent[0] + rule.window_seconds - ts + this.safetyBufferSeconds;
        if (c > wait) {
          wait = c;
          reason = `本地保护窗口 (${rule.max_hits}/${rule.window_seconds}s)`;
        }
      }
    }

    if (policyName && this.policies[policyName]) {
      const snap = this.policies[policyName];
      if (snap.cooldown_until > ts) {
        const c = snap.cooldown_until - ts;
        if (c > wait) {
          wait = c;
          reason = `服务端策略 ${policyName} 罚时冷却`;
        }
      }
      const elapsed = Math.max(0, ts - snap.updated_at);
      for (const [ruleName, ruleList] of Object.entries(snap.rules)) {
        const stateList = snap.states[ruleName] || [];
        const stateByWin = new Map(stateList.map((s) => [s.window_seconds, s]));
        for (const r of ruleList) {
          const st = stateByWin.get(r.window_seconds);
          if (!st) continue;
          if (st.active_penalty_seconds > 0) {
            const rem = st.active_penalty_seconds - elapsed + this.safetyBufferSeconds;
            if (rem > wait) {
              wait = rem;
              reason = `服务端规则 ${ruleName} 罚时中 (${r.window_seconds}s)`;
            }
            continue;
          }
          const threshold = r.max_hits >= 2 ? r.max_hits - 1 : r.max_hits;
          if (st.current_hits >= threshold) {
            const windowExpiry = r.window_seconds + this.safetyBufferSeconds;
            if (elapsed >= windowExpiry) {
              continue;
            }
            const recent = dq.filter((t) => ts - t < r.window_seconds);
            const rem =
              recent.length > 0
                ? Math.max(0, recent[0] + windowExpiry - ts)
                : Math.max(0, windowExpiry - elapsed);
            if (rem > wait) {
              wait = rem;
              reason = `逼近服务端限流 ${ruleName} (${st.current_hits}/${r.max_hits} per ${r.window_seconds}s)`;
            }
          }
        }
      }
    }

    return { wait, reason, policy: policyName };
  }

  async acquire(group: string): Promise<number> {
    let sleptTotal = 0;
    while (true) {
      const decision = await this.withLock(() => {
        const now = Date.now() / 1000;
        const { wait, reason, policy } = this.computeRequiredWait(group, now);
        if (wait <= 0) {
          this.lastGlobalRequestAt = now;
          this.lastGroupRequestAt[group] = now;
          (this.groupHistory[group] ??= []).push(now);
          this.persistState();
          return { granted: true as const, wait: 0, reason: null, policy };
        }
        if (sleptTotal + wait > this.maxAutoWaitSeconds) {
          throw new RateLimitCooldownError(
            `已触发限流保护（${reason || group}），请等待约 ${wait.toFixed(1)} 秒后再试。`,
            wait,
            group,
            policy,
          );
        }
        return { granted: false as const, wait, reason, policy };
      });
      if (decision.granted) return sleptTotal;
      await sleep(Math.ceil(decision.wait * 1000));
      sleptTotal += decision.wait;
    }
  }

  async recordResponse(
    group: string,
    statusCode: number,
    headers: Headers | Record<string, string>,
  ): Promise<void> {
    await this.withLock(() => {
      const now = Date.now() / 1000;
      const snap = parseRateLimitHeaders(headers, now);
      if (snap) {
        const prev = this.policies[snap.policy];
        if (prev && prev.cooldown_until > now) {
          snap.cooldown_until = prev.cooldown_until;
        }
        let maxPenalty = 0;
        for (const sl of Object.values(snap.states)) {
          for (const s of sl) maxPenalty = Math.max(maxPenalty, s.active_penalty_seconds);
        }
        if (maxPenalty > 0) {
          snap.cooldown_until = Math.max(
            snap.cooldown_until,
            now + maxPenalty + this.safetyBufferSeconds,
          );
        }
        this.policies[snap.policy] = snap;
        this.groupToPolicy[group] = snap.policy;
      }

      if (statusCode === 429) {
        this.consecutive429 += 1;
        let retryAfter = parseRetryAfter(headers);
        if (retryAfter === null) {
          const ladder = [60, 120, 300, 600, 900];
          retryAfter = ladder[Math.min(this.consecutive429 - 1, ladder.length - 1)];
        }
        const cooldownUntil = now + retryAfter + this.safetyBufferSeconds;
        this.globalCooldownUntil = Math.max(this.globalCooldownUntil, cooldownUntil);
        const pName = this.groupToPolicy[group];
        if (pName && this.policies[pName]) {
          this.policies[pName].cooldown_until = Math.max(
            this.policies[pName].cooldown_until,
            cooldownUntil,
          );
        }
      } else if (statusCode >= 200 && statusCode < 400) {
        this.consecutive429 = 0;
      }

      this.persistState();
    });
  }

  status(): Record<string, unknown> {
    const now = Date.now() / 1000;
    const groups: Record<string, unknown> = {};
    for (const group of ["data", "search", "fetch", "whisper"]) {
      const { wait, reason, policy } = this.computeRequiredWait(group, now);
      const recent60 = (this.groupHistory[group] || []).filter((t) => now - t < 60).length;
      groups[group] = {
        wait_seconds: Math.round(wait * 100) / 100,
        reason,
        policy,
        requests_last_60s: recent60,
      };
    }
    const policiesOut: Record<string, unknown> = {};
    for (const [name, p] of Object.entries(this.policies)) {
      const rulesFmt: Record<string, string[]> = {};
      for (const [rn, rl] of Object.entries(p.rules)) {
        rulesFmt[rn] = rl.map((r) => `${r.max_hits}:${r.window_seconds}:${r.penalty_seconds}`);
      }
      const statesFmt: Record<string, string[]> = {};
      for (const [sn, sl] of Object.entries(p.states)) {
        statesFmt[sn] = sl.map((s) => `${s.current_hits}:${s.window_seconds}:${s.active_penalty_seconds}`);
      }
      policiesOut[name] = {
        age_seconds: Math.round(Math.max(0, now - p.updated_at) * 10) / 10,
        cooldown_remaining_seconds: Math.round(Math.max(0, p.cooldown_until - now) * 100) / 100,
        rules: rulesFmt,
        states: statesFmt,
      };
    }

    return {
      global_cooldown_remaining_seconds:
        Math.round(Math.max(0, this.globalCooldownUntil - now) * 100) / 100,
      consecutive_429: this.consecutive429,
      min_request_interval_seconds: this.minRequestIntervalSeconds,
      max_auto_wait_seconds: this.maxAutoWaitSeconds,
      groups,
      policies: policiesOut,
    };
  }
}
