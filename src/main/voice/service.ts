import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, utilityProcess, type UtilityProcess } from 'electron';
import type { AgentEngine } from '../agent';
import type { AppStore } from '../store';
import type { WindowManager } from '../windows';
import { buildHotwordsFile } from './hotwords';
import { compileKeywordsFile } from './keywords';
import type { WorkerInMessage, WorkerOutMessage } from './types';

const REQUIRED_MODEL_FILES = [
  'kws/encoder.int8.onnx',
  'kws/decoder.onnx',
  'kws/joiner.int8.onnx',
  'kws/tokens.txt',
  'kws/en.phone',
  'asr/encoder.int8.onnx',
  'asr/decoder.onnx',
  'asr/joiner.int8.onnx',
  'asr/tokens.txt',
  'asr/bpe.vocab',
];

const CANCEL_PHRASES = new Set(['取消', '算了', '没事了', '不用了', '关闭', '退出', 'cancel']);

function resolveModelDir(): string | null {
  const candidates = [
    resolve(app.getAppPath(), 'data', 'voice_models'),
    resolve(process.cwd(), 'data', 'voice_models'),
    resolve(process.resourcesPath || '', 'data', 'voice_models'),
  ];
  for (const dir of candidates) {
    if (!dir) continue;
    const ok = REQUIRED_MODEL_FILES.every((rel) => {
      const p = join(dir, rel);
      return existsSync(p) && statSync(p).size > 0;
    });
    if (ok) return dir;
  }
  return null;
}

function resolveRuntimeDir(): string | null {
  const packaged = resolve(process.resourcesPath || '', 'voice_runtime');
  if (packaged && existsSync(join(packaged, 'node_modules', 'sherpa-onnx-node'))) {
    return packaged;
  }
  return null;
}

function resolveTradeDictPath(): string | null {
  const candidates = [
    join(app.getPath('userData'), 'trade2_dict.sqlite'),
    resolve(app.getAppPath(), 'data', 'trade2_dict.sqlite'),
    resolve(process.cwd(), 'data', 'trade2_dict.sqlite'),
    resolve(process.resourcesPath || '', 'data', 'trade2_dict.sqlite'),
  ];
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  return null;
}

function stripPunctuationForCheck(text: string): string {
  return text.replace(/[\s，。！？；：、,.!?;:~—…"'“”‘’()（）[\]【】]/g, '').trim();
}

export class VoiceService {
  private worker: UtilityProcess | null = null;
  private modelDir: string | null = null;
  private runtimeDir: string | null = null;
  private voiceDataDir: string;
  private keywordsPath: string;
  private hotwordsPath: string;
  private hotwordCount = 0;
  private confirmTimer: NodeJS.Timeout | null = null;
  private pendingText = '';
  private workerReady = false;
  private disposed = false;
  private activeSource: 'kws' | 'manual' = 'kws';
  private activeWakeLabel = '';
  private lastPrefsKey = '';

  constructor(
    private readonly store: AppStore,
    private readonly windows: WindowManager,
    private readonly agent: AgentEngine
  ) {
    this.voiceDataDir = join(app.getPath('userData'), 'voice');
    mkdirSync(this.voiceDataDir, { recursive: true });
    this.keywordsPath = join(this.voiceDataDir, 'keywords.txt');
    this.hotwordsPath = join(this.voiceDataDir, 'hotwords.txt');
  }

  public init(): void {
    const prefs = this.store.getSettings().voice;
    this.activeWakeLabel = prefs.wakeWords;
    if (!prefs.enabled) {
      this.store.setVoiceState({
        phase: 'disabled',
        enabled: false,
        wakeWordLabel: prefs.wakeWords,
        confirmDurationMs: prefs.confirmDelayMs,
        errorMessage: undefined,
      });
      return;
    }
    this.startWorker();
  }

  public onSettingsChanged(): void {
    const prefs = this.store.getSettings().voice;
    this.activeWakeLabel = prefs.wakeWords;
    if (!prefs.enabled) {
      this.clearConfirmTimer();
      this.pendingText = '';
      this.stopWorker();
      this.store.setVoiceState({
        phase: 'disabled',
        enabled: false,
        partialText: '',
        finalText: '',
        confirmEndsAt: null,
        confirmDurationMs: prefs.confirmDelayMs,
        wakeWordLabel: prefs.wakeWords,
        errorMessage: undefined,
      });
      return;
    }

    const prefsKey = JSON.stringify({
      wakeWords: prefs.wakeWords,
      keywordsThreshold: prefs.keywordsThreshold,
      keywordsScore: prefs.keywordsScore,
      hotwordsEnabled: prefs.hotwordsEnabled,
      hotwordsScore: prefs.hotwordsScore,
      silenceDurationMs: prefs.silenceDurationMs,
    });

    if (!this.worker || !this.workerReady) {
      this.startWorker();
      return;
    }

    if (prefsKey === this.lastPrefsKey) {
      this.store.setVoiceState({
        enabled: true,
        confirmDurationMs: prefs.confirmDelayMs,
        wakeWordLabel: prefs.wakeWords,
      });
      return;
    }

    this.lastPrefsKey = prefsKey;
    try {
      const kwPath = this.compileKeywords();
      const hwPath = this.ensureHotwords();
      this.postToWorker({
        type: 'updateConfig',
        config: {
          keywordsFile: kwPath,
          keywordsScore: prefs.keywordsScore,
          keywordsThreshold: prefs.keywordsThreshold,
          hotwordsFile: hwPath,
          hotwordsEnabled: prefs.hotwordsEnabled,
          hotwordsScore: prefs.hotwordsScore,
          silenceDurationMs: prefs.silenceDurationMs,
        },
      });
      this.store.setVoiceState({
        enabled: true,
        confirmDurationMs: prefs.confirmDelayMs,
        wakeWordLabel: this.activeWakeLabel,
        hotwordCount: this.hotwordCount,
        errorMessage: undefined,
      });
    } catch (err) {
      this.store.setVoiceState({
        phase: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  }

  public pushAudio(samples: Float32Array): void {
    if (!this.worker || !this.workerReady) return;
    const phase = this.store.getVoiceState().phase;
    if (phase !== 'standby' && phase !== 'listening') return;
    this.postToWorker({ type: 'audio', samples });
  }

  public startManualListening(): void {
    const prefs = this.store.getSettings().voice;
    if (!prefs.enabled) {
      this.store.setVoiceState({
        phase: 'error',
        errorMessage: '请先在设置 → 语音中开启语音唤醒',
      });
      return;
    }
    if (!this.worker || !this.workerReady) {
      this.startWorker();
      return;
    }
    if (this.store.isCommandBarRunning()) {
      return;
    }
    this.clearConfirmTimer();
    this.pendingText = '';
    if (this.store.getCommandBarState().phase !== 'idle') {
      this.store.resetCommandBar();
    }
    this.activeSource = 'manual';
    this.postToWorker({ type: 'setMode', mode: 'listening' });
    this.store.setVoiceState({
      phase: 'listening',
      partialText: '',
      finalText: '',
      confirmEndsAt: null,
      errorMessage: undefined,
      source: 'manual',
    });
    if (!this.store.isIslandExpanded()) {
      this.windows.expandIslandInactive();
    }
  }

  public cancel(): void {
    this.clearConfirmTimer();
    this.pendingText = '';
    const prefs = this.store.getSettings().voice;
    if (this.worker && this.workerReady && prefs.enabled) {
      this.postToWorker({ type: 'setMode', mode: 'standby', cooldownMs: 650 });
      this.store.setVoiceState({
        phase: 'standby',
        partialText: '',
        finalText: '',
        confirmEndsAt: null,
        errorMessage: undefined,
      });
    } else {
      this.store.setVoiceState({
        phase: prefs.enabled ? 'error' : 'disabled',
        partialText: '',
        finalText: '',
        confirmEndsAt: null,
      });
    }
    if (!this.store.isCommandBarRunning()) {
      this.windows.collapseIsland();
    }
  }

  public confirmNow(): void {
    if (this.store.getVoiceState().phase !== 'confirming') return;
    this.submitPendingText();
  }

  public reportMicError(message: string | null): void {
    const prefs = this.store.getSettings().voice;
    if (!prefs.enabled) return;
    if (message) {
      this.clearConfirmTimer();
      this.pendingText = '';
      this.store.setVoiceState({
        phase: 'error',
        errorMessage: message,
        partialText: '',
        finalText: '',
        confirmEndsAt: null,
      });
    } else if (this.workerReady && this.store.getVoiceState().phase === 'error') {
      this.postToWorker({ type: 'setMode', mode: 'standby', cooldownMs: 400 });
      this.store.setVoiceState({
        phase: 'standby',
        errorMessage: undefined,
      });
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearConfirmTimer();
    this.stopWorker();
  }

  private clearConfirmTimer(): void {
    if (this.confirmTimer) {
      clearTimeout(this.confirmTimer);
      this.confirmTimer = null;
    }
  }

  private compileKeywords(): string {
    if (!this.modelDir) {
      throw new Error('语音模型未找到');
    }
    const prefs = this.store.getSettings().voice;
    const res = compileKeywordsFile({
      rawWakeWords: prefs.wakeWords,
      tokensPath: join(this.modelDir, 'kws', 'tokens.txt'),
      enPhonePath: join(this.modelDir, 'kws', 'en.phone'),
      outPath: this.keywordsPath,
    });
    if (res.entries.length === 0) {
      const reason = res.skipped[0]?.reason ?? '请检查唤醒词设置';
      throw new Error(`无有效唤醒词：${reason}`);
    }
    this.activeWakeLabel = res.entries.join(' / ');
    return this.keywordsPath;
  }

  private ensureHotwords(): string | null {
    if (!this.modelDir) return null;
    const bpeVocabPath = join(this.modelDir, 'asr', 'bpe.vocab');
    if (!existsSync(bpeVocabPath)) return null;
    const built = buildHotwordsFile({
      bpeVocabPath,
      tradeDictDbPath: resolveTradeDictPath(),
      outPath: this.hotwordsPath,
    });
    this.hotwordCount = built.count;
    return built.count > 0 ? built.outPath : null;
  }

  private startWorker(): void {
    this.stopWorker();
    const prefs = this.store.getSettings().voice;
    const modelDir = resolveModelDir();
    if (!modelDir) {
      this.store.setVoiceState({
        phase: 'error',
        enabled: prefs.enabled,
        modelReady: false,
        errorMessage: '语音模型未就绪（请先运行 npm run setup:voice）',
        wakeWordLabel: prefs.wakeWords,
      });
      return;
    }
    this.modelDir = modelDir;
    this.runtimeDir = resolveRuntimeDir();

    let kwPath: string;
    let hwPath: string | null = null;
    try {
      kwPath = this.compileKeywords();
      hwPath = this.ensureHotwords();
    } catch (err) {
      this.store.setVoiceState({
        phase: 'error',
        enabled: prefs.enabled,
        modelReady: true,
        errorMessage: err instanceof Error ? err.message : String(err),
        wakeWordLabel: prefs.wakeWords,
      });
      return;
    }

    const workerEntry = resolve(__dirname, 'voice-worker.cjs');
    if (!existsSync(workerEntry)) {
      this.store.setVoiceState({
        phase: 'error',
        enabled: prefs.enabled,
        modelReady: true,
        errorMessage: '语音工作进程缺失，请重新构建项目',
      });
      return;
    }

    this.store.setVoiceState({
      phase: 'initializing',
      enabled: true,
      modelReady: true,
      wakeWordLabel: this.activeWakeLabel,
      confirmDurationMs: prefs.confirmDelayMs,
      hotwordCount: this.hotwordCount,
      errorMessage: undefined,
    });

    const child = utilityProcess.fork(workerEntry, [], {
      serviceName: 'Lumen Voice Engine',
      stdio: 'pipe',
    });

    child.stdout?.on('data', (chunk) => {
      process.stdout.write(`[voice] ${chunk.toString()}`);
    });
    child.stderr?.on('data', (chunk) => {
      process.stderr.write(`[voice] ${chunk.toString()}`);
    });

    child.on('message', (data: unknown) => {
      this.handleWorkerMessage(data as WorkerOutMessage);
    });

    child.on('exit', (code) => {
      if (this.worker === child) {
        this.worker = null;
        this.workerReady = false;
      }
      if (!this.disposed && code !== 0 && this.store.getSettings().voice.enabled) {
        this.store.setVoiceState({
          phase: 'error',
          errorMessage: `语音引擎异常退出 (code ${code})`,
        });
      }
    });

    this.worker = child;
    this.lastPrefsKey = JSON.stringify({
      wakeWords: prefs.wakeWords,
      keywordsThreshold: prefs.keywordsThreshold,
      keywordsScore: prefs.keywordsScore,
      hotwordsEnabled: prefs.hotwordsEnabled,
      hotwordsScore: prefs.hotwordsScore,
      silenceDurationMs: prefs.silenceDurationMs,
    });

    this.postToWorker({
      type: 'init',
      config: {
        modelDir,
        runtimeDir: this.runtimeDir,
        keywordsFile: kwPath,
        keywordsScore: prefs.keywordsScore,
        keywordsThreshold: prefs.keywordsThreshold,
        hotwordsFile: hwPath,
        hotwordsEnabled: prefs.hotwordsEnabled,
        hotwordsScore: prefs.hotwordsScore,
        silenceDurationMs: prefs.silenceDurationMs,
      },
    });
  }

  private stopWorker(): void {
    const child = this.worker;
    this.worker = null;
    this.workerReady = false;
    if (!child) return;
    try {
      child.postMessage({ type: 'shutdown' } satisfies WorkerInMessage);
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }, 150);
  }

  private postToWorker(msg: WorkerInMessage): void {
    try {
      this.worker?.postMessage(msg);
    } catch (err) {
      console.error('[voice] postMessage failed:', err);
    }
  }

  private handleWorkerMessage(msg: WorkerOutMessage): void {
    if (!msg || typeof msg !== 'object') return;
    const prefs = this.store.getSettings().voice;

    switch (msg.type) {
      case 'ready': {
        this.workerReady = true;
        if (!prefs.enabled) return;
        const currentPhase = this.store.getVoiceState().phase;
        if (currentPhase === 'initializing' || currentPhase === 'error') {
          this.store.setVoiceState({
            phase: 'standby',
            modelReady: true,
            errorMessage: undefined,
            wakeWordLabel: this.activeWakeLabel,
            hotwordCount: this.hotwordCount,
          });
        }
        break;
      }

      case 'error': {
        console.error('[voice] worker error:', msg.message);
        this.clearConfirmTimer();
        this.pendingText = '';
        this.store.setVoiceState({
          phase: 'error',
          errorMessage: msg.message,
          partialText: '',
          finalText: '',
          confirmEndsAt: null,
        });
        break;
      }

      case 'wake': {
        if (!prefs.enabled || this.store.isCommandBarRunning()) {
          this.postToWorker({ type: 'setMode', mode: 'standby', cooldownMs: 800 });
          return;
        }
        this.clearConfirmTimer();
        this.pendingText = '';
        if (this.store.getCommandBarState().phase !== 'idle') {
          this.store.resetCommandBar();
        }
        this.activeSource = 'kws';
        this.store.setVoiceState({
          phase: 'listening',
          partialText: '',
          finalText: '',
          confirmEndsAt: null,
          lastKeyword: msg.keyword.replace(/_/g, ' '),
          source: 'kws',
        });
        this.windows.expandIslandInactive();
        break;
      }

      case 'partial': {
        if (this.store.getVoiceState().phase === 'listening') {
          this.store.setVoiceState({ partialText: msg.text });
        }
        break;
      }

      case 'final': {
        const cleaned = msg.text.trim();
        const bare = stripPunctuationForCheck(cleaned);
        if (!bare || CANCEL_PHRASES.has(bare.toLowerCase())) {
          this.cancel();
          return;
        }
        this.pendingText = cleaned;
        if (prefs.confirmDelayMs <= 0) {
          this.submitPendingText();
          return;
        }
        const endsAt = Date.now() + prefs.confirmDelayMs;
        this.store.setVoiceState({
          phase: 'confirming',
          partialText: cleaned,
          finalText: cleaned,
          confirmEndsAt: endsAt,
          confirmDurationMs: prefs.confirmDelayMs,
          source: this.activeSource,
        });
        this.clearConfirmTimer();
        this.confirmTimer = setTimeout(() => {
          this.confirmTimer = null;
          this.submitPendingText();
        }, prefs.confirmDelayMs);
        break;
      }

      case 'timeout': {
        if (this.store.getVoiceState().phase === 'listening') {
          this.cancel();
        }
        break;
      }
    }
  }

  private submitPendingText(): void {
    this.clearConfirmTimer();
    const text = this.pendingText.trim();
    this.pendingText = '';
    const prefs = this.store.getSettings().voice;
    if (this.worker && this.workerReady && prefs.enabled) {
      this.postToWorker({ type: 'setMode', mode: 'standby', cooldownMs: 700 });
      this.store.setVoiceState({
        phase: 'standby',
        partialText: '',
        finalText: '',
        confirmEndsAt: null,
      });
    }
    if (!text || this.store.isCommandBarRunning()) {
      if (!this.store.isCommandBarRunning()) {
        this.windows.collapseIsland();
      }
      return;
    }
    this.windows.setIslandTall(false);
    this.agent.startTurn(null, text, 'command_bar', []);
  }
}
