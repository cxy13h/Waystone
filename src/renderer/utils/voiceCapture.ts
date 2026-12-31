export interface VoiceCaptureCallbacks {
  onAudio: (samples: Float32Array) => void;
  onLevel?: (rms: number) => void;
  onError: (message: string | null) => void;
}

function mapMicError(err: unknown): string {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return '麦克风权限被拒绝';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '未检测到可用麦克风';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '麦克风被其他程序占用';
  }
  return `麦克风启动失败：${err instanceof Error ? err.message : String(err)}`;
}

export class VoiceCaptureController {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private running = false;
  private currentDeviceId: string | null = null;
  private startSeq = 0;

  constructor(private readonly callbacks: VoiceCaptureCallbacks) {}

  public async start(deviceId = ''): Promise<void> {
    const normalized = deviceId.trim();
    if (this.running && this.currentDeviceId === normalized) return;

    const seq = ++this.startSeq;
    this.stopInternal();

    try {
      const audioConstraints: MediaTrackConstraints = {
        channelCount: 1,
        sampleRate: { ideal: 16000 },
        echoCancellation: true,
        noiseSuppression: true,
        // Disable AGC so Chromium doesn't amplify distant office chatter/keyboard noise during quiet gaps
        autoGainControl: false,
      };
      if (normalized) {
        audioConstraints.deviceId = { exact: normalized };
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      if (seq !== this.startSeq) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const ctx = new AudioContext({ sampleRate: 16000 });
      const workletUrl = new URL('./voice-worklet.js', window.location.href).toString();
      await ctx.audioWorklet.addModule(workletUrl);
      if (seq !== this.startSeq) {
        stream.getTracks().forEach((t) => t.stop());
        await ctx.close().catch(() => {});
        return;
      }

      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'waystone-voice-processor');
      // Connect through a zero-gain node so Chromium keeps pulling audio without playing back mic input
      const sink = ctx.createGain();
      sink.gain.value = 0;

      node.port.onmessage = (ev: MessageEvent<{ samples: Float32Array; rms: number }>) => {
        const data = ev.data;
        if (!data) return;
        this.callbacks.onAudio(data.samples);
        this.callbacks.onLevel?.(data.rms);
      };

      source.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);

      this.stream = stream;
      this.ctx = ctx;
      this.source = source;
      this.node = node;
      this.running = true;
      this.currentDeviceId = normalized;
      this.callbacks.onError(null);
    } catch (err) {
      if (seq !== this.startSeq) return;
      this.stopInternal();
      this.callbacks.onError(mapMicError(err));
    }
  }

  public stop(): void {
    this.startSeq += 1;
    this.stopInternal();
  }

  private stopInternal(): void {
    this.running = false;
    this.currentDeviceId = null;
    try {
      this.node?.port.close();
      this.node?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.source?.disconnect();
    } catch {
      // ignore
    }
    this.stream?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
    }
    this.node = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;
  }
}
