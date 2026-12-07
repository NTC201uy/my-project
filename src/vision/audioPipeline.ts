// Real-time 16kHz PCM mic streamer, 24kHz PCM gapless playback with 60fps
// AnalyserNode lip-sync amplitude, and HRTF 3D spatial soundscape engine.

import type { WeatherTheme } from '../world/pbrAndSky';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function downsampleToInt16(input: Float32Array, inRate: number, targetRate: number): Int16Array {
  if (inRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inRate / targetRate;
  const len = Math.floor(input.length / ratio);
  const out = new Int16Array(len);
  let offset = 0;
  for (let i = 0; i < len; i += 1) {
    const next = Math.min(input.length, Math.round((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = offset; j < next; j += 1) {
      sum += input[j];
      count += 1;
    }
    const clamped = Math.max(-1, Math.min(1, count > 0 ? sum / count : 0));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offset = next;
  }
  return out;
}

export class MicStreamer {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;

  async start(onPcmBase64: (base64: string) => void): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.processor = this.ctx.createScriptProcessor(2048, 1, 1);
    const rate = this.ctx.sampleRate;

    this.processor.onaudioprocess = (event) => {
      const pcm16 = downsampleToInt16(event.inputBuffer.getChannelData(0), rate, 16000);
      onPcmBase64(bytesToBase64(new Uint8Array(pcm16.buffer)));
    };

    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.source.connect(this.processor);
    this.processor.connect(mute);
    mute.connect(this.ctx.destination);
  }

  stop(): void {
    this.processor?.disconnect();
    this.source?.disconnect();
    this.processor = null;
    this.source = null;
    this.stream?.getTracks().forEach((t) => t.stop());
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
  private active = new Set<AudioBufferSourceNode>();
  private nextTime = 0;
  private playing = false;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(onSpeakingChange?: (speaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
  }

  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 24000 });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.65;
      this.analyser.connect(this.ctx.destination);
      this.timeData = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  unlock(): void {
    this.ensureCtx();
  }

  enqueuePcm24k(base64: string): void {
    const ctx = this.ensureCtx();
    const bytes = base64ToBytes(base64);
    const samples = Math.floor(bytes.byteLength / 2);
    if (samples === 0) return;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const floats = new Float32Array(samples);
    for (let i = 0; i < samples; i += 1) floats[i] = view.getInt16(i * 2, true) / 32768;

    const buf = ctx.createBuffer(1, samples, 24000);
    buf.copyToChannel(floats, 0);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.analyser ?? ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.01, this.nextTime);
    this.nextTime = startAt + buf.duration;

    this.active.add(src);
    if (!this.playing) {
      this.playing = true;
      this.onSpeakingChange?.(true);
    }

    src.onended = () => {
      this.active.delete(src);
      if (this.active.size === 0 && this.playing) {
        this.playing = false;
        this.onSpeakingChange?.(false);
      }
    };
    src.start(startAt);
  }

  interrupt(): void {
    for (const src of this.active) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    this.active.clear();
    this.nextTime = this.ctx ? this.ctx.currentTime : 0;
    if (this.playing) {
      this.playing = false;
      this.onSpeakingChange?.(false);
    }
  }

  getAmplitude(): number {
    if (!this.playing || !this.analyser || !this.timeData) return 0;
    this.analyser.getByteTimeDomainData(this.timeData);
    let sumSq = 0;
    for (let i = 0; i < this.timeData.length; i += 1) {
      const c = (this.timeData[i] - 128) / 128;
      sumSq += c * c;
    }
    return Math.min(1, Math.sqrt(sumSq / this.timeData.length) * 4.5);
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

class SpatialSoundscape {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private rain: GainNode | null = null;
  private enabled = false;

  private init(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.32 : 0;
      this.master.connect(this.ctx.destination);

      const droneGain = this.ctx.createGain();
      droneGain.gain.value = 0.08;
      droneGain.connect(this.master);

      const o1 = this.ctx.createOscillator();
      const o2 = this.ctx.createOscillator();
      o1.type = 'sine';
      o2.type = 'triangle';
      o1.frequency.value = 65.41;
      o2.frequency.value = 98.0;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 230;
      o1.connect(lp);
      o2.connect(lp);
      lp.connect(droneGain);
      o1.start();
      o2.start();

      const size = this.ctx.sampleRate * 2;
      const nb = this.ctx.createBuffer(1, size, this.ctx.sampleRate);
      const data = nb.getChannelData(0);
      for (let i = 0; i < size; i += 1) data[i] = Math.random() * 2 - 1;
      const ns = this.ctx.createBufferSource();
      ns.buffer = nb;
      ns.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400;
      bp.Q.value = 0.7;
      this.rain = this.ctx.createGain();
      this.rain.gain.value = 0;
      ns.connect(bp);
      bp.connect(this.rain);
      this.rain.connect(this.master);
      ns.start();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) {
      const ctx = this.init();
      this.master?.gain.setTargetAtTime(0.32, ctx.currentTime, 0.15);
    } else if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    }
  }

  setWeather(weather: WeatherTheme): void {
    if (!this.ctx || !this.rain) return;
    this.rain.gain.setTargetAtTime(weather === 'neon_rain' ? 0.14 : 0, this.ctx.currentTime, 0.35);
  }

  playFootstep(x: number, z: number): void {
    if (!this.enabled) return;
    const ctx = this.init();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const pan = ctx.createPanner();
    pan.panningModel = 'HRTF';
    pan.positionX.value = x;
    pan.positionZ.value = z;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155 + Math.random() * 35, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(55, ctx.currentTime + 0.06);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.07);
    osc.connect(gain);
    gain.connect(pan);
    pan.connect(this.master!);
    osc.start();
    osc.stop(ctx.currentTime + 0.075);
  }

  playChime(freq = 540): void {
    if (!this.enabled) return;
    const ctx = this.init();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.5, now + 0.25);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(gain);
    gain.connect(this.master!);
    osc.start();
    osc.stop(now + 0.34);
  }
}

export const spatialAudio = new SpatialSoundscape();
