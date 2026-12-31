import { safeStorage } from 'electron';
import type {
  ConnectionTestResult,
  PublicSettings,
  StoredSettings,
  UpdateSettingsInput,
} from '../shared/types';
import { maskApiKey, normalizeBaseUrl } from '../shared/utils';

export const DEFAULT_LEAGUE = '瓦尔克拉斯征服者';
export const DEFAULT_WAKE_WORDS = '你好卢门';

export const DEFAULT_VOICE_PREFERENCES = {
  enabled: true,
  wakeWords: DEFAULT_WAKE_WORDS,
  keywordsThreshold: 0.35,
  keywordsScore: 1.5,
  silenceDurationMs: 1100,
  confirmDelayMs: 1500,
  hotwordsEnabled: true,
  hotwordsScore: 1.5,
  deviceId: '',
};

export interface EffectiveConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  poesessid: string;
  defaultLeague: string;
}

export const DEFAULT_STORED_SETTINGS: StoredSettings = {
  baseUrl: '',
  model: '',
  apiKeyEncrypted: undefined,
  poesessidEncrypted: undefined,
  defaultLeague: DEFAULT_LEAGUE,
  island: {
    offsetXRatio: 0.5,
    visible: true,
  },
  voice: { ...DEFAULT_VOICE_PREFERENCES },
};

function encryptSecret(plain: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(plain).toString('base64');
  }
  return Buffer.from(plain, 'utf8').toString('base64');
}

function decryptSecret(encoded?: string): string {
  if (!encoded) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
    }
    return Buffer.from(encoded, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

export function applySettingsPatch(
  current: StoredSettings,
  patch: UpdateSettingsInput
): StoredSettings {
  const next: StoredSettings = {
    ...current,
    island: { ...current.island },
    voice: { ...current.voice },
  };

  if (patch.baseUrl !== undefined) {
    const val = patch.baseUrl.trim();
    next.baseUrl = val ? normalizeBaseUrl(val) : '';
  }
  if (patch.model !== undefined) {
    next.model = patch.model.trim();
  }
  if (patch.clearApiKey) {
    next.apiKeyEncrypted = undefined;
  } else if (patch.apiKey !== undefined) {
    const trimmed = patch.apiKey.trim();
    if (trimmed) {
      next.apiKeyEncrypted = encryptSecret(trimmed);
    }
  }
  if (patch.clearPoesessid) {
    next.poesessidEncrypted = undefined;
  } else if (patch.poesessid !== undefined) {
    const trimmed = patch.poesessid.trim();
    if (trimmed) {
      next.poesessidEncrypted = encryptSecret(trimmed);
    }
  }
  if (patch.defaultLeague !== undefined) {
    next.defaultLeague = patch.defaultLeague.trim() || DEFAULT_LEAGUE;
  }
  if (patch.island) {
    if (
      typeof patch.island.offsetXRatio === 'number' &&
      Number.isFinite(patch.island.offsetXRatio)
    ) {
      next.island.offsetXRatio = Math.min(0.88, Math.max(0.12, patch.island.offsetXRatio));
    }
    if (typeof patch.island.visible === 'boolean') {
      next.island.visible = patch.island.visible;
    }
  }
  if (patch.voice) {
    const v = patch.voice;
    if (typeof v.enabled === 'boolean') {
      next.voice.enabled = v.enabled;
    }
    if (typeof v.wakeWords === 'string') {
      next.voice.wakeWords = v.wakeWords.trim() || DEFAULT_WAKE_WORDS;
    }
    if (typeof v.keywordsThreshold === 'number' && Number.isFinite(v.keywordsThreshold)) {
      next.voice.keywordsThreshold = Math.min(0.9, Math.max(0.05, v.keywordsThreshold));
    }
    if (typeof v.keywordsScore === 'number' && Number.isFinite(v.keywordsScore)) {
      next.voice.keywordsScore = Math.min(4.0, Math.max(0.5, v.keywordsScore));
    }
    if (typeof v.silenceDurationMs === 'number' && Number.isFinite(v.silenceDurationMs)) {
      next.voice.silenceDurationMs = Math.min(3500, Math.max(500, Math.round(v.silenceDurationMs)));
    }
    if (typeof v.confirmDelayMs === 'number' && Number.isFinite(v.confirmDelayMs)) {
      next.voice.confirmDelayMs = Math.min(5000, Math.max(0, Math.round(v.confirmDelayMs)));
    }
    if (typeof v.hotwordsEnabled === 'boolean') {
      next.voice.hotwordsEnabled = v.hotwordsEnabled;
    }
    if (typeof v.hotwordsScore === 'number' && Number.isFinite(v.hotwordsScore)) {
      next.voice.hotwordsScore = Math.min(4.0, Math.max(0.5, v.hotwordsScore));
    }
    if (typeof v.deviceId === 'string') {
      next.voice.deviceId = v.deviceId.trim();
    }
  }

  return next;
}

export function resolveEffectiveConfig(stored: StoredSettings): EffectiveConfig {
  return {
    baseUrl: normalizeBaseUrl(stored.baseUrl || ''),
    model: (stored.model || '').trim(),
    apiKey: decryptSecret(stored.apiKeyEncrypted).trim(),
    poesessid: decryptSecret(stored.poesessidEncrypted).trim(),
    defaultLeague: (stored.defaultLeague || DEFAULT_LEAGUE).trim() || DEFAULT_LEAGUE,
  };
}

export function toPublicSettings(stored: StoredSettings): PublicSettings {
  const effective = resolveEffectiveConfig(stored);
  return {
    baseUrl: effective.baseUrl,
    model: effective.model,
    apiKeyMasked: maskApiKey(effective.apiKey),
    apiKeyConfigured: Boolean(effective.apiKey),
    poesessidMasked: maskApiKey(effective.poesessid),
    poesessidConfigured: Boolean(effective.poesessid),
    defaultLeague: effective.defaultLeague,
    island: { ...stored.island },
    voice: { ...stored.voice },
  };
}

export async function testApiConnection(
  stored: StoredSettings,
  draft?: { baseUrl?: string; model?: string; apiKey?: string }
): Promise<ConnectionTestResult> {
  const eff = resolveEffectiveConfig(stored);
  const baseUrl = normalizeBaseUrl(draft?.baseUrl?.trim() || eff.baseUrl);
  const model = (draft?.model?.trim() || eff.model).trim();
  const apiKey = (draft?.apiKey?.trim() || eff.apiKey).trim();

  if (!baseUrl || !model || !apiKey) {
    return {
      ok: false,
      latencyMs: 0,
      message: '请填写 BASE_URL、MODEL 与 API_KEY',
    };
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 4,
        stream: false,
      }),
      signal: controller.signal,
    });

    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      let detail = '';
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        detail = body?.error?.message || '';
      } catch {
        detail = (await res.text().catch(() => '')).slice(0, 140);
      }
      return {
        ok: false,
        latencyMs,
        message: `HTTP ${res.status}${detail ? ` · ${detail}` : ''}`,
      };
    }

    return {
      ok: true,
      latencyMs,
      message: `连接成功 · ${latencyMs}ms`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      latencyMs,
      message: isAbort
        ? '连接超时'
        : `${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
