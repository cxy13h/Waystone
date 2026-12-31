const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SIZE = 1024;

/**
 * Downsamples live microphone input to 16 kHz mono Float32Array chunks
 * using box-averaging (simple anti-alias) and streams them to the renderer.
 */
class WaystoneVoiceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_SAMPLE_RATE;
    this.outBuf = new Float32Array(CHUNK_SIZE);
    this.outPos = 0;
    this.accSum = 0;
    this.accCount = 0;
    this.phase = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const chan = input[0];
    if (!chan || chan.length === 0) return true;

    if (Math.abs(this.ratio - 1) < 1e-4) {
      for (let i = 0; i < chan.length; i++) {
        this.pushSample(chan[i]);
      }
      return true;
    }

    for (let i = 0; i < chan.length; i++) {
      this.accSum += chan[i];
      this.accCount += 1;
      this.phase += 1;
      if (this.phase >= this.ratio) {
        this.pushSample(this.accSum / this.accCount);
        this.accSum = 0;
        this.accCount = 0;
        this.phase -= this.ratio;
      }
    }
    return true;
  }

  pushSample(value) {
    this.outBuf[this.outPos++] = value;
    if (this.outPos >= CHUNK_SIZE) {
      let sumSq = 0;
      for (let i = 0; i < CHUNK_SIZE; i++) {
        const v = this.outBuf[i];
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / CHUNK_SIZE);
      const copy = new Float32Array(this.outBuf);
      this.port.postMessage({ samples: copy, rms }, [copy.buffer]);
      this.outPos = 0;
    }
  }
}

registerProcessor('waystone-voice-processor', WaystoneVoiceProcessor);
