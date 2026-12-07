// Real-time 16kHz PCM microphone capture and 24kHz PCM gapless playback
// with an AnalyserNode feeding live vocal amplitude to the 3D avatar lip sync.

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function downsampleToInt16(input: Float32Array, inputRate: number, targetRate: number): Int16Array {
  if (inputRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / targetRate;
  const newLength = Math.floor(input.length / ratio);
  const out = new Int16Array(newLength);
  let offset = 0;
  for (let i = 0; i < newLength; i += 1) {
    const nextOffset = Math.min(input.length, Math.round((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = offset; j < nextOffset; j += 1) {
      sum += input[j];
      count += 1;
    }
    const avg = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offset = nextOffset;
  }
  return out;
}

export class MicStreamer {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private level = 0;

  async start(onPcmBase64: (base64: string) => void): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.processor = this.ctx.createScriptProcessor(2048, 1, 1);

    const sampleRate = this.ctx.sampleRate;
    this.processor.onaudioprocess = (event) => {
      const channel = event.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < channel.length; i += 1) {
        sumSq += channel[i] * channel[i];
      }
      this.level = Math.min(1, Math.sqrt(sumSq / channel.length) * 5);

      const pcm16 = downsampleToInt16(channel, sampleRate, 16000);
      const bytes = new Uint8Array(pcm16.buffer);
      onPcmBase64(bytesToBase64(bytes));
    };

    // Route through a silent gain node so the processor runs without echoing mic audio.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.source.connect(this.processor);
    this.processor.connect(mute);
    mute.connect(this.ctx.destination);
  }

  getInputLevel(): number {
    return this.level;
  }

  stop(): void {
    this.level = 0;
    this.processor?.disconnect();
    this.source?.disconnect();
    this.processor = null;
    this.source = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

export class LiveAudioPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private timeData: Uint8Array<ArrayBuffer> | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextTime = 0;
  private playing = false;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 24000 });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.65;
      this.analyser.connect(this.ctx.destination);
      this.timeData = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  /** Call during a user click so browsers unlock audio playback immediately. */
  unlock(): void {
    this.ensureContext();
  }

  enqueuePcm24k(base64: string): void {
    const ctx = this.ensureContext();
    const bytes = base64ToBytes(base64);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    if (sampleCount === 0) return;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const floatData = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      floatData[i] = view.getInt16(i * 2, true) / 32768;
    }

    const buffer = ctx.createBuffer(1, sampleCount, 24000);
    buffer.copyToChannel(floatData, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser ?? ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.01, this.nextTime);
    this.nextTime = startAt + buffer.duration;

    this.activeSources.add(source);
    if (!this.playing) {
      this.playing = true;
      this.onSpeakingChange?.(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.playing) {
        this.playing = false;
        this.onSpeakingChange?.(false);
      }
    };

    source.start(startAt);
  }

  /** Immediate barge-in flush when the user interrupts Yuki mid-sentence. */
  interrupt(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    this.nextTime = this.ctx ? this.ctx.currentTime : 0;
    if (this.playing) {
      this.playing = false;
      this.onSpeakingChange?.(false);
    }
  }

  /** Returns live normalized vocal amplitude (0..1) for 60fps 3D lip sync. */
  getAmplitude(): number {
    if (!this.playing || !this.analyser || !this.timeData) return 0;
    this.analyser.getByteTimeDomainData(this.timeData);
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i += 1) {
      const centered = (this.timeData[i] - 128) / 128;
      sumSq += centered * centered;
    }
    const rms = Math.sqrt(sumSq / this.timeData.length);
    return Math.min(1, rms * 4.5);
  }

  dispose(): void {
    this.interrupt();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.analyser = null;
      this.timeData = null;
    }
  }
}
