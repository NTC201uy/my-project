import type { WeatherTheme } from '../world/AtmosphereSky';

/**
 * 3D Spatial Web Audio Engine:
 * - Synthesizes gentle ambient sanctuary hum & soft rain (zero audio file downloads)
 * - Plays crisp directional footsteps, pickup chimes, and dimensional portal sounds
 * - Supports HRTF 3D audio spatialization synced to Yuki's & Zohar's positions
 */
class SpatialAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private enabled = false;

  isEnabled(): boolean {
    return this.enabled;
  }

  private ensureInit(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.enabled ? 0.35 : 0;
      this.masterGain.connect(this.ctx.destination);

      // Warm subtle sanctuary pad drone (2 detuned sine oscillators)
      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.08;
      this.ambientGain.connect(this.masterGain);

      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = 'sine';
      osc2.type = 'triangle';
      osc1.frequency.value = 65.41; // C2
      osc2.frequency.value = 98.0; // G2
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 240;
      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(this.ambientGain);
      osc1.start();
      osc2.start();

      // Filtered white noise for Neon Rain weather
      const bufferSize = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const out = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i += 1) {
        out[i] = Math.random() * 2 - 1;
      }
      const noiseSrc = this.ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      noiseSrc.loop = true;
      const rainFilter = this.ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 1400;
      rainFilter.Q.value = 0.7;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0;
      noiseSrc.connect(rainFilter);
      rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.masterGain);
      noiseSrc.start();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) {
      const ctx = this.ensureInit();
      this.masterGain?.gain.setTargetAtTime(0.35, ctx.currentTime, 0.15);
    } else if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    }
  }

  setWeather(weather: WeatherTheme): void {
    if (!this.ctx || !this.rainGain) return;
    const target = weather === 'neon_rain' ? 0.14 : 0;
    this.rainGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.4);
  }

  /** Soft metallic glass footstep tap positioned in 3D space. */
  playFootstep(x: number, z: number): void {
    if (!this.enabled) return;
    const ctx = this.ensureInit();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.positionX.value = x;
    panner.positionY.value = 0;
    panner.positionZ.value = z;

    osc.type = 'sine';
    osc.frequency.setValueAtTime(160 + Math.random() * 40, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(55, ctx.currentTime + 0.06);

    gain.gain.setValueAtTime(0.16, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.07);

    osc.connect(gain);
    gain.connect(panner);
    panner.connect(this.masterGain!);
    osc.start();
    osc.stop(ctx.currentTime + 0.075);
  }

  /** Resonant sci-fi chime when an external MCP AI enters or an object is grabbed. */
  playChime(freq = 523.25): void {
    if (!this.enabled) return;
    const ctx = this.ensureInit();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.5, now + 0.28);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.36);
  }
}

export const spatialAudio = new SpatialAudioEngine();
