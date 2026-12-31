import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type {
  VoiceWorkerInitConfig,
  VoiceWorkerUpdateConfig,
  WorkerInMessage,
  WorkerOutMessage,
} from './types';

// Minimal runtime types so we don't depend on sherpa-onnx-node shipping .d.ts files
interface OnlineStreamLike {
  acceptWaveform: (obj: { samples: Float32Array; sampleRate: number }) => void;
  inputFinished: () => void;
}

interface KeywordSpotterLike {
  createStream: () => OnlineStreamLike;
  isReady: (stream: OnlineStreamLike) => boolean;
  decode: (stream: OnlineStreamLike) => void;
  reset: (stream: OnlineStreamLike) => void;
  getResult: (stream: OnlineStreamLike) => { keyword?: string };
}

interface OnlineRecognizerLike {
  createStream: () => OnlineStreamLike;
  isReady: (stream: OnlineStreamLike) => boolean;
  decode: (stream: OnlineStreamLike) => void;
  isEndpoint: (stream: OnlineStreamLike) => boolean;
  reset: (stream: OnlineStreamLike) => void;
  getResult: (stream: OnlineStreamLike) => { text?: string };
}

interface VadLike {
  acceptWaveform: (samples: Float32Array) => void;
  isDetected: () => boolean;
  isEmpty: () => boolean;
  front: (enableExternalBuffer?: boolean) => { start: number; samples: Float32Array };
  pop: () => void;
  reset: () => void;
}

interface SherpaOnnxModule {
  KeywordSpotter: new (cfg: Record<string, unknown>) => KeywordSpotterLike;
  OnlineRecognizer: new (cfg: Record<string, unknown>) => OnlineRecognizerLike;
  Vad: new (cfg: Record<string, unknown>, bufferSizeInSeconds: number) => VadLike;
}

const SAMPLE_RATE = 16000;
const VAD_WINDOW = 512;
const VAD_THRESHOLD = 0.62;
const VAD_MIN_SPEECH_SEC = 0.22;
const VAD_MIN_SILENCE_SEC = 0.45;
const PRE_ROLL_MAX_SAMPLES = Math.round(SAMPLE_RATE * 0.48);
const NO_SPEECH_TIMEOUT_MS = 8000;
const MAX_UTTERANCE_MS = 30_000;

const parentPort = (process as unknown as {
  parentPort?: {
    on: (event: 'message', listener: (ev: { data: unknown }) => void) => void;
    postMessage: (msg: WorkerOutMessage) => void;
  };
}).parentPort;

function send(msg: WorkerOutMessage): void {
  parentPort?.postMessage(msg);
}

function loadSherpa(runtimeDir: string | null): SherpaOnnxModule {
  const req = createRequire(__filename);
  const candidates: string[] = [];
  if (runtimeDir) {
    candidates.push(join(runtimeDir, 'node_modules', 'sherpa-onnx-node'));
  }
  candidates.push('sherpa-onnx-node');

  let lastErr: unknown = null;
  for (const cand of candidates) {
    if (cand !== 'sherpa-onnx-node' && !existsSync(cand)) continue;
    try {
      return req(cand) as SherpaOnnxModule;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `Failed to load sherpa-onnx-node: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`
  );
}

function normalizeTranscript(raw: string): string {
  return raw
    .replace(/\s+([，。！？；：、,.!?;:])/g, '$1')
    .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2')
    .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

let sherpa: SherpaOnnxModule | null = null;
let config: VoiceWorkerInitConfig | null = null;

let kws: KeywordSpotterLike | null = null;
let kwsStream: OnlineStreamLike | null = null;

let asr: OnlineRecognizerLike | null = null;
let asrStream: OnlineStreamLike | null = null;

let vad: VadLike | null = null;
let vadPending = new Float32Array(0);
let preRollChunks: Float32Array[] = [];
let preRollSamples = 0;

let mode: 'standby' | 'listening' | 'paused' = 'paused';
let cooldownUntil = 0;
let listenStartedAt = 0;
let lastSpeechAt = 0;
let hasSpeech = false;
let lastPartialText = '';
let listenTimer: NodeJS.Timeout | null = null;

function stopListenTimer(): void {
  if (listenTimer) {
    clearInterval(listenTimer);
    listenTimer = null;
  }
}

function checkListeningTimers(): void {
  if (mode !== 'listening') return;
  const now = Date.now();
  const silenceLimitMs = config?.silenceDurationMs ?? 1100;
  const elapsedSilence = now - lastSpeechAt;

  if (hasSpeech && lastPartialText) {
    if (elapsedSilence >= silenceLimitMs) {
      finalizeUtterance();
      return;
    }
  }
  if (hasSpeech && !lastPartialText && elapsedSilence >= Math.max(2500, silenceLimitMs * 2)) {
    enterStandby(500);
    send({ type: 'timeout' });
    return;
  }
  if (!hasSpeech && now - listenStartedAt >= NO_SPEECH_TIMEOUT_MS) {
    enterStandby(500);
    send({ type: 'timeout' });
    return;
  }
  if (now - listenStartedAt >= MAX_UTTERANCE_MS) {
    finalizeUtterance();
  }
}

function buildKws(cfg: VoiceWorkerInitConfig): void {
  if (!sherpa) return;
  const kwsDir = join(cfg.modelDir, 'kws');
  kws = new sherpa.KeywordSpotter({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(kwsDir, 'encoder.int8.onnx'),
        decoder: join(kwsDir, 'decoder.onnx'),
        joiner: join(kwsDir, 'joiner.int8.onnx'),
      },
      tokens: join(kwsDir, 'tokens.txt'),
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    maxActivePaths: 4,
    numTrailingBlanks: 1,
    keywordsScore: cfg.keywordsScore,
    keywordsThreshold: cfg.keywordsThreshold,
    keywordsFile: cfg.keywordsFile,
  });
  kwsStream = kws.createStream();
}

function buildAsr(cfg: VoiceWorkerInitConfig): void {
  if (!sherpa) return;
  const asrDir = join(cfg.modelDir, 'asr');
  const useHotwords =
    cfg.hotwordsEnabled && Boolean(cfg.hotwordsFile) && existsSync(cfg.hotwordsFile!);

  const recConfig: Record<string, unknown> = {
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(asrDir, 'encoder.int8.onnx'),
        decoder: join(asrDir, 'decoder.onnx'),
        joiner: join(asrDir, 'joiner.int8.onnx'),
      },
      tokens: join(asrDir, 'tokens.txt'),
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
      modelType: 'zipformer2',
    },
    decodingMethod: useHotwords ? 'modified_beam_search' : 'greedy_search',
    enableEndpoint: 1,
    rule1MinTrailingSilence: Math.max(1.2, cfg.silenceDurationMs / 1000 + 0.4),
    rule2MinTrailingSilence: Math.max(0.6, cfg.silenceDurationMs / 1000),
    rule3MinUtteranceLength: 28,
  };

  if (useHotwords) {
    recConfig.maxActivePaths = 4;
    recConfig.hotwordsFile = cfg.hotwordsFile;
    recConfig.hotwordsScore = cfg.hotwordsScore;
  }

  asr = new sherpa.OnlineRecognizer(recConfig);
  asrStream = asr.createStream();
}

function buildVad(cfg: VoiceWorkerInitConfig): void {
  if (!sherpa) return;
  const vadModel = join(cfg.modelDir, 'silero_vad.int8.onnx');
  if (!existsSync(vadModel)) {
    vad = null;
    return;
  }
  vad = new sherpa.Vad(
    {
      sileroVad: {
        model: vadModel,
        threshold: VAD_THRESHOLD,
        minSilenceDuration: VAD_MIN_SILENCE_SEC,
        minSpeechDuration: VAD_MIN_SPEECH_SEC,
        windowSize: VAD_WINDOW,
        maxSpeechDuration: 30,
      },
      sampleRate: SAMPLE_RATE,
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    30
  );
  vadPending = new Float32Array(0);
}

function clearPreRoll(): void {
  preRollChunks = [];
  preRollSamples = 0;
}

function pushPreRoll(samples: Float32Array): void {
  preRollChunks.push(samples);
  preRollSamples += samples.length;
  while (preRollSamples > PRE_ROLL_MAX_SAMPLES && preRollChunks.length > 1) {
    const dropped = preRollChunks.shift()!;
    preRollSamples -= dropped.length;
  }
}

function flushPreRollToAsr(): void {
  if (!asrStream || preRollChunks.length === 0) return;
  for (const chunk of preRollChunks) {
    asrStream.acceptWaveform({ samples: chunk, sampleRate: SAMPLE_RATE });
  }
  clearPreRoll();
}

function enterStandby(cooldownMs = 0): void {
  stopListenTimer();
  mode = 'standby';
  cooldownUntil = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
  if (kws && kwsStream) {
    kws.reset(kwsStream);
  }
  hasSpeech = false;
  lastPartialText = '';
  vadPending = new Float32Array(0);
  clearPreRoll();
  vad?.reset();
}

function enterListening(): void {
  stopListenTimer();
  mode = 'listening';
  const now = Date.now();
  listenStartedAt = now;
  lastSpeechAt = now;
  hasSpeech = false;
  lastPartialText = '';
  vadPending = new Float32Array(0);
  clearPreRoll();
  vad?.reset();
  if (asr) {
    asrStream = asr.createStream();
  }
  listenTimer = setInterval(checkListeningTimers, 160);
}

function finalizeUtterance(): void {
  stopListenTimer();
  if (!asr || !asrStream) {
    enterStandby(500);
    return;
  }
  // Feed 1.0s tail silence (matches X-ASR reference) so the last syllable flushes cleanly
  asrStream.acceptWaveform({
    samples: new Float32Array(SAMPLE_RATE),
    sampleRate: SAMPLE_RATE,
  });
  asrStream.inputFinished();
  while (asr.isReady(asrStream)) {
    asr.decode(asrStream);
  }
  const finalRaw = asr.getResult(asrStream)?.text ?? '';
  const finalText = normalizeTranscript(finalRaw);
  mode = 'paused';
  asrStream = asr.createStream();
  vad?.reset();
  vadPending = new Float32Array(0);
  clearPreRoll();
  send({ type: 'final', text: finalText });
}

function feedVad(samples: Float32Array): boolean {
  if (!vad) return false;
  const merged = new Float32Array(vadPending.length + samples.length);
  merged.set(vadPending, 0);
  merged.set(samples, vadPending.length);

  let speechActive = false;
  let offset = 0;
  while (offset + VAD_WINDOW <= merged.length) {
    const frame = merged.subarray(offset, offset + VAD_WINDOW);
    vad.acceptWaveform(frame);
    if (vad.isDetected()) {
      speechActive = true;
    }
    while (!vad.isEmpty()) {
      // Disable external buffers for Electron compatibility
      vad.front(false);
      vad.pop();
    }
    offset += VAD_WINDOW;
  }
  vadPending = merged.slice(offset);
  return speechActive;
}

function handleAudio(samples: Float32Array): void {
  if (!samples || samples.length === 0 || mode === 'paused') return;
  const now = Date.now();

  if (mode === 'standby') {
    if (now < cooldownUntil) return;
    if (!kws || !kwsStream) return;
    kwsStream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
    while (kws.isReady(kwsStream)) {
      kws.decode(kwsStream);
      const res = kws.getResult(kwsStream);
      const kw = (res?.keyword ?? '').trim();
      if (kw) {
        kws.reset(kwsStream);
        enterListening();
        send({ type: 'wake', keyword: kw });
        return;
      }
    }
    return;
  }

  // Listening mode: gate ASR onset behind Silero VAD (with 480ms pre-roll)
  // so distant office chatter, clicks, and hum don't trigger phantom transcripts.
  if (!asr || !asrStream) return;
  const vadAvailable = vad !== null;
  const vadSpeech = vadAvailable ? feedVad(samples) : false;

  if (vadAvailable && !hasSpeech) {
    pushPreRoll(samples);
    if (!vadSpeech) {
      if (now - listenStartedAt >= NO_SPEECH_TIMEOUT_MS) {
        enterStandby(500);
        send({ type: 'timeout' });
      }
      return;
    }
    hasSpeech = true;
    lastSpeechAt = now;
    flushPreRollToAsr();
  } else {
    if (vadSpeech) {
      hasSpeech = true;
      lastSpeechAt = now;
    }
    asrStream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
  }

  while (asr.isReady(asrStream)) {
    asr.decode(asrStream);
  }

  const partial = normalizeTranscript(asr.getResult(asrStream)?.text ?? '');
  if (partial && partial !== lastPartialText) {
    lastPartialText = partial;
    if (!vadAvailable) {
      hasSpeech = true;
      lastSpeechAt = now;
    }
    send({ type: 'partial', text: partial });
  }

  const silenceLimitMs = config?.silenceDurationMs ?? 1100;
  const endpointHit = asr.isEndpoint(asrStream);
  const elapsedSilence = now - lastSpeechAt;

  if (hasSpeech && lastPartialText) {
    if (elapsedSilence >= silenceLimitMs || (endpointHit && elapsedSilence >= Math.min(650, silenceLimitMs))) {
      finalizeUtterance();
      return;
    }
  }

  if (!hasSpeech && now - listenStartedAt >= NO_SPEECH_TIMEOUT_MS) {
    enterStandby(500);
    send({ type: 'timeout' });
    return;
  }

  if (now - listenStartedAt >= MAX_UTTERANCE_MS) {
    finalizeUtterance();
  }
}

function handleInit(cfg: VoiceWorkerInitConfig): void {
  try {
    config = cfg;
    sherpa = loadSherpa(cfg.runtimeDir);
    buildKws(cfg);
    buildAsr(cfg);
    buildVad(cfg);
    enterStandby(0);
    send({ type: 'ready' });
  } catch (err) {
    send({
      type: 'error',
      fatal: true,
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

function handleUpdateConfig(patch: VoiceWorkerUpdateConfig): void {
  if (!config || !sherpa) return;
  const prev = config;
  const next: VoiceWorkerInitConfig = { ...prev, ...patch };
  config = next;

  try {
    const kwsChanged =
      next.keywordsFile !== prev.keywordsFile ||
      next.keywordsScore !== prev.keywordsScore ||
      next.keywordsThreshold !== prev.keywordsThreshold;
    if (kwsChanged) {
      buildKws(next);
    }

    const asrChanged =
      next.hotwordsEnabled !== prev.hotwordsEnabled ||
      next.hotwordsFile !== prev.hotwordsFile ||
      next.hotwordsScore !== prev.hotwordsScore ||
      next.silenceDurationMs !== prev.silenceDurationMs;
    if (asrChanged) {
      buildAsr(next);
    }
    send({ type: 'ready' });
  } catch (err) {
    send({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

parentPort?.on('message', (ev) => {
  const msg = ev.data as WorkerInMessage | undefined;
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'init':
      handleInit(msg.config);
      break;
    case 'updateConfig':
      handleUpdateConfig(msg.config);
      break;
    case 'audio':
      if (msg.samples instanceof Float32Array) {
        handleAudio(msg.samples);
      } else if (ArrayBuffer.isView(msg.samples)) {
        const view = msg.samples as ArrayBufferView;
        const copy = new Float32Array(
          view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)
        );
        handleAudio(copy);
      }
      break;
    case 'setMode':
      if (msg.mode === 'standby') {
        enterStandby(msg.cooldownMs ?? 0);
      } else if (msg.mode === 'listening') {
        enterListening();
      } else {
        stopListenTimer();
        mode = 'paused';
      }
      break;
    case 'shutdown':
      stopListenTimer();
      mode = 'paused';
      kws = null;
      kwsStream = null;
      asr = null;
      asrStream = null;
      vad = null;
      process.exit(0);
  }
});
