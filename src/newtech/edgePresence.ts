// Zero-Latency On-Device Edge Presence Engine (15 FPS local optical centroid & hand-wave detector)
// Runs 100% locally in the browser with 0ms cloud latency so Zohar & Yuki physically
// track your real movement across the room and wave back when you wave at your webcam!

export const edgePresence = {
  active: false,
  gazeX: 0, // -1 (left) .. +1 (right)
  gazeY: 0, // -1 (down) .. +1 (up)
  energy: 0,
};

export class EdgePresenceTracker {
  private canvas: HTMLCanvasElement;
  private prevLuma: Uint8Array | null = null;
  private timer: number | null = null;
  private waveSignFlips = 0;
  private lastVxSign = 0;
  private lastCentroidX = 0;
  private lastWaveAt = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 48;
    this.canvas.height = 36;
  }

  start(params: {
    getVideo: () => HTMLVideoElement | null;
    onWaveGesture: () => void;
  }): void {
    this.stop();
    edgePresence.active = true;

    this.timer = window.setInterval(() => {
      const video = params.getVideo();
      if (!video || video.readyState < 2) {
        edgePresence.energy *= 0.85;
        return;
      }

      const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, 48, 36);
      const rgba = ctx.getImageData(0, 0, 48, 36).data;
      const luma = new Uint8Array(48 * 36);

      let weightSum = 0;
      let sumX = 0;
      let sumY = 0;

      for (let y = 0; y < 36; y += 1) {
        for (let x = 0; x < 48; x += 1) {
          const idx = y * 48 + x;
          const j = idx * 4;
          const lum = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
          luma[idx] = lum;
          if (this.prevLuma) {
            const diff = Math.abs(lum - this.prevLuma[idx]);
            if (diff > 22) {
              weightSum += diff;
              // Mirror X so moving right on selfie camera shifts gaze right naturally
              sumX += (1 - x / 47) * diff;
              sumY += (1 - y / 35) * diff;
            }
          }
        }
      }
      this.prevLuma = luma;

      const normalizedEnergy = Math.min(1, weightSum / 26000);
      edgePresence.energy += (normalizedEnergy - edgePresence.energy) * 0.35;

      if (weightSum > 2200) {
        const cx = (sumX / weightSum) * 2 - 1; // -1..1
        const cy = (sumY / weightSum) * 2 - 1; // -1..1
        edgePresence.gazeX += (cx - edgePresence.gazeX) * 0.22;
        edgePresence.gazeY += (cy - edgePresence.gazeY) * 0.22;

        // Hand-wave oscillation detector: rapid left-right centroid reversals in upper frame
        const vx = cx - this.lastCentroidX;
        this.lastCentroidX = cx;
        if (Math.abs(vx) > 0.14 && cy > -0.15) {
          const sign = vx > 0 ? 1 : -1;
          if (this.lastVxSign !== 0 && sign !== this.lastVxSign) {
            this.waveSignFlips += 1;
          }
          this.lastVxSign = sign;
          const now = performance.now();
          if (this.waveSignFlips >= 3 && now - this.lastWaveAt > 4500) {
            this.waveSignFlips = 0;
            this.lastWaveAt = now;
            params.onWaveGesture();
          }
        } else {
          this.waveSignFlips = Math.max(0, this.waveSignFlips - 0.15);
        }
      }
    }, 66); // ~15 FPS local edge inference
  }

  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.prevLuma = null;
    this.waveSignFlips = 0;
    edgePresence.active = false;
    edgePresence.gazeX = 0;
    edgePresence.gazeY = 0;
    edgePresence.energy = 0;
  }
}
