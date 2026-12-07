// Live-Stream Reactive Visual Change Detector:
// Watches the live camera or screen <video> continuously without manual screenshots,
// computes lightweight pixel scene-change delta, and triggers reactive AI commentary
// with the fresh live JPEG frame whenever something notable happens on screen!

export class LiveStreamObserver {
  private diffCanvas: HTMLCanvasElement;
  private captureCanvas: HTMLCanvasElement;
  private prevPixels: Uint8ClampedArray | null = null;
  private timer: number | null = null;
  private lastTriggerAt = 0;

  constructor() {
    this.diffCanvas = document.createElement('canvas');
    this.diffCanvas.width = 64;
    this.diffCanvas.height = 36;
    this.captureCanvas = document.createElement('canvas');
  }

  /** Captures the current live video frame as a compact JPEG base64 string. */
  captureFrame(video: HTMLVideoElement | null): string | null {
    if (!video || video.readyState < 2 || video.videoWidth === 0) return null;
    const maxW = 768;
    const scale = Math.min(1, maxW / video.videoWidth);
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    if (this.captureCanvas.width !== w || this.captureCanvas.height !== h) {
      this.captureCanvas.width = w;
      this.captureCanvas.height = h;
    }
    const ctx = this.captureCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = this.captureCanvas.toDataURL('image/jpeg', 0.72);
    return dataUrl.split(',')[1] ?? null;
  }

  /** Computes average normalized pixel change (0..1) since the previous sample. */
  private computeDelta(video: HTMLVideoElement): number {
    const ctx = this.diffCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 0;
    ctx.drawImage(video, 0, 0, 64, 36);
    const pixels = ctx.getImageData(0, 0, 64, 36).data;

    if (!this.prevPixels) {
      this.prevPixels = new Uint8ClampedArray(pixels);
      return 0;
    }

    let diffSum = 0;
    const count = pixels.length / 4;
    for (let i = 0; i < pixels.length; i += 4) {
      const dr = Math.abs(pixels[i] - this.prevPixels[i]);
      const dg = Math.abs(pixels[i + 1] - this.prevPixels[i + 1]);
      const db = Math.abs(pixels[i + 2] - this.prevPixels[i + 2]);
      diffSum += (dr + dg + db) / (3 * 255);
    }

    this.prevPixels.set(pixels);
    return diffSum / count;
  }

  start(params: {
    getVideo: () => HTMLVideoElement | null;
    isEnabled: () => boolean;
    onSceneChange: (frameBase64: string, changeIntensity: number) => void;
    cooldownMs?: number;
  }): void {
    this.stop();
    const cooldown = params.cooldownMs ?? 14000;

    this.timer = window.setInterval(() => {
      if (!params.isEnabled()) return;
      const video = params.getVideo();
      if (!video || video.readyState < 2) return;

      const delta = this.computeDelta(video);
      const now = Date.now();
      // React when a clear visual change happens on camera or screen (> 8.5% frame shift)
      if (delta >= 0.085 && now - this.lastTriggerAt >= cooldown) {
        const frame = this.captureFrame(video);
        if (frame) {
          this.lastTriggerAt = now;
          params.onSceneChange(frame, delta);
        }
      }
    }, 2200);
  }

  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.prevPixels = null;
  }
}
