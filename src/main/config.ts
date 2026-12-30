import { safeStorage } from 'electron';
import type {
  ConnectionTestResult,
  PublicSettings,
  StoredSettings,
  UpdateSettingsInput,
} from '../shared/types';
import { maskApiKey, normalizeBaseUrl } from '../shared/utils';

export interface EffectiveConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export const DEFAULT_STORED_SETTINGS: StoredSettings = {
  baseUrl: '',
  model: '',
  apiKeyEncrypted: undefined,
  dock: {
    side: 'right',
    offsetYRatio: 0.42,
    visible: true,
  },
};

function encryptApiKey(plain: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(plain).toString('base64');
  }
  return Buffer.from(plain, 'utf8').toString('base64');
}

function decryptApiKey(stored: StoredSettings): string {
  if (!stored.apiKeyEncrypted) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(stored.apiKeyEncrypted, 'base64'));
    }
    return Buffer.from(stored.apiKeyEncrypted, 'base64').toString('utf8');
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
    dock: { ...current.dock },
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
      next.apiKeyEncrypted = encryptApiKey(trimmed);
    }
  }
  if (patch.dock) {
    if (patch.dock.side === 'left' || patch.dock.side === 'right') {
      next.dock.side = patch.dock.side;
    }
    if (
      typeof patch.dock.offsetYRatio === 'number' &&
      Number.isFinite(patch.dock.offsetYRatio)
    ) {
      next.dock.offsetYRatio = Math.min(0.88, Math.max(0.08, patch.dock.offsetYRatio));
    }
    if (typeof patch.dock.visible === 'boolean') {
      next.dock.visible = patch.dock.visible;
    }
  }

  return next;
}

export function resolveEffectiveConfig(stored: StoredSettings): EffectiveConfig {
  return {
    baseUrl: normalizeBaseUrl(stored.baseUrl || ''),
    model: (stored.model || '').trim(),
    apiKey: decryptApiKey(stored).trim(),
  };
}

export function toPublicSettings(stored: StoredSettings): PublicSettings {
  const effective = resolveEffectiveConfig(stored);
  return {
    baseUrl: effective.baseUrl,
    model: effective.model,
    apiKeyMasked: maskApiKey(effective.apiKey),
    apiKeyConfigured: Boolean(effective.apiKey),
    dock: { ...stored.dock },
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
