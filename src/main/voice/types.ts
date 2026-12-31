export interface VoiceWorkerInitConfig {
  modelDir: string;
  runtimeDir: string | null;
  keywordsFile: string;
  keywordsScore: number;
  keywordsThreshold: number;
  hotwordsFile: string | null;
  hotwordsEnabled: boolean;
  hotwordsScore: number;
  silenceDurationMs: number;
}

export interface VoiceWorkerUpdateConfig {
  keywordsFile?: string;
  keywordsScore?: number;
  keywordsThreshold?: number;
  hotwordsFile?: string | null;
  hotwordsEnabled?: boolean;
  hotwordsScore?: number;
  silenceDurationMs?: number;
}

export type WorkerInMessage =
  | { type: 'init'; config: VoiceWorkerInitConfig }
  | { type: 'updateConfig'; config: VoiceWorkerUpdateConfig }
  | { type: 'audio'; samples: Float32Array }
  | { type: 'setMode'; mode: 'standby' | 'listening' | 'paused'; cooldownMs?: number }
  | { type: 'shutdown' };

export type WorkerOutMessage =
  | { type: 'ready' }
  | { type: 'error'; message: string; fatal?: boolean }
  | { type: 'wake'; keyword: string }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  | { type: 'timeout' };
