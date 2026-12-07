// Continuous camera and screen video stream manager.
// Feeds a real-time <video> element for the 3D holographic Vision Screen
// AND streams continuous JPEG frames directly into Gemini Live.

export type VisionSource = 'none' | 'camera' | 'screen';

export class VideoStreamManager {
  private videoEl: HTMLVideoElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private stream: MediaStream | null = null;
  private timer: number | null = null;
  private source: VisionSource = 'none';
  private facing: 'user' | 'environment' = 'user';
  private frameCallback: ((base64Jpeg: string) => void) | null = null;
  private onEndedCallback: (() => void) | null = null;
  private fps = 1.5;

  getVideoElement(): HTMLVideoElement | null {
    return this.videoEl;
  }

  getSource(): VisionSource {
    return this.source;
  }

  getFacing(): 'user' | 'environment' {
    return this.facing;
  }

  setFrameCallback(cb: ((base64Jpeg: string) => void) | null): void {
    this.frameCallback = cb;
  }

  setFps(fps: number): void {
    this.fps = Math.max(0.5, Math.min(4, fps));
    if (this.timer !== null) {
      this.restartFrameLoop();
    }
  }

  async startCamera(facing: 'user' | 'environment' = this.facing, onEnded?: () => void): Promise<HTMLVideoElement> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera access is not available in this browser.');
    }
    this.facing = facing;
    this.onEndedCallback = onEnded ?? null;

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    return this.attachStream(stream, 'camera');
  }

  async flipCamera(onEnded?: () => void): Promise<HTMLVideoElement> {
    const next = this.facing === 'user' ? 'environment' : 'user';
    return this.startCamera(next, onEnded);
  }

  async startScreen(onEnded?: () => void): Promise<HTMLVideoElement> {
    this.stop();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Screen sharing is not supported on this device/browser.');
    }
    this.onEndedCallback = onEnded ?? null;

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 15, max: 30 },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    return this.attachStream(stream, 'screen');
  }

  private async attachStream(stream: MediaStream, source: VisionSource): Promise<HTMLVideoElement> {
    this.stream = stream;
    this.source = source;

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    await video.play();

    this.videoEl = video;
    this.canvasEl = document.createElement('canvas');

    const [videoTrack] = stream.getVideoTracks();
    if (videoTrack) {
      videoTrack.onended = () => {
        const cb = this.onEndedCallback;
        this.stop();
        cb?.();
      };
    }

    this.restartFrameLoop();
    return video;
  }

  private restartFrameLoop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    const intervalMs = Math.round(1000 / this.fps);
    this.timer = window.setInterval(() => {
      this.captureAndEmitFrame();
    }, intervalMs);
  }

  private captureAndEmitFrame(): void {
    if (!this.frameCallback || !this.videoEl || !this.canvasEl) return;
    if (this.videoEl.readyState < 2 || this.videoEl.videoWidth === 0) return;

    const maxW = 768;
    const scale = Math.min(1, maxW / this.videoEl.videoWidth);
    const width = Math.max(1, Math.round(this.videoEl.videoWidth * scale));
    const height = Math.max(1, Math.round(this.videoEl.videoHeight * scale));

    if (this.canvasEl.width !== width || this.canvasEl.height !== height) {
      this.canvasEl.width = width;
      this.canvasEl.height = height;
    }

    const ctx = this.canvasEl.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(this.videoEl, 0, 0, width, height);
    const dataUrl = this.canvasEl.toDataURL('image/jpeg', 0.72);
    const base64 = dataUrl.split(',')[1];
    if (base64) {
      this.frameCallback(base64);
    }
  }

  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.canvasEl = null;
    this.source = 'none';
    this.onEndedCallback = null;
  }
}
