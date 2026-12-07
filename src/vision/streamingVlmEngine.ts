// True 1–8 FPS StreamingVLM / Temporal Video Vision Engine.
// - Continuously samples camera or screen share at up to 8 FPS into a rolling ring buffer.
// - Computes real-time optical frame-delta to detect motion bursts and scene cuts.
// - Streams raw 8 FPS frames directly to a dedicated StreamingVLM / vLLM GPU server
//   over WebSocket when configured, OR feeds chronological multi-frame bursts (4-6 frames)
//   into Gemini multimodal vision & Gemini Live so Animate understands MOTION over time!

export type VisionSource = 'none' | 'camera' | 'screen';
export type VisualEventType = 'idle' | 'steady_motion' | 'motion_burst' | 'scene_cut';
export type GpuVlmState = 'disconnected' | 'connecting' | 'streaming' | 'error';

export interface BufferedFrame {
  ts: number;
  base64: string;
  delta: number;
}

export interface VisionTelemetry {
  source: VisionSource;
  targetFps: number;
  actualFps: number;
  bufferDepth: number;
  motionScore: number; // 0..1
  eventType: VisualEventType;
  gpuVlmState: GpuVlmState;
  gpuVlmDetail: string;
  currentUnderstanding: string;
}

export const INITIAL_VISION_TELEMETRY: VisionTelemetry = {
  source: 'none',
  targetFps: 4,
  actualFps: 0,
  bufferDepth: 0,
  motionScore: 0,
  eventType: 'idle',
  gpuVlmState: 'disconnected',
  gpuVlmDetail: 'Browser 8 FPS ring buffer ready',
  currentUnderstanding: 'Vision standby — turn on Camera or Screen Share',
};

export class StreamingVlmEngine {
  private videoEl: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private captureCanvas: HTMLCanvasElement;
  private diffCanvas: HTMLCanvasElement;
  private prevLuma: Uint8Array | null = null;

  private ringBuffer: BufferedFrame[] = [];
  private readonly maxBufferFrames = 24;
  private targetFps = 4; // configurable up to 8 FPS
  private timer: number | null = null;
  private source: VisionSource = 'none';
  private facing: 'user' | 'environment' = 'user';

  private capturedCountWindow = 0;
  private lastFpsSampleAt = performance.now();
  private actualFps = 0;
  private lastEventTriggerAt = 0;
  private lastLiveFrameAt = 0;

  // Dedicated GPU StreamingVLM / vLLM WebSocket link
  private vlmWs: WebSocket | null = null;
  private gpuVlmState: GpuVlmState = 'disconnected';
  private gpuVlmDetail = 'Browser 8 FPS ring buffer ready';

  // Callbacks
  private onTelemetry?: (t: VisionTelemetry) => void;
  private onVisualEvent?: (event: VisualEventType, frames: string[]) => void;
  private onLiveFrame?: (base64Jpeg: string) => void;
  private onGpuVlmMessage?: (sceneUnderstanding: string, reaction?: string) => void;
  private onStreamEnded?: () => void;
  private autoReactEnabled = true;
  private currentUnderstanding = INITIAL_VISION_TELEMETRY.currentUnderstanding;

  constructor() {
    this.captureCanvas = document.createElement('canvas');
    this.diffCanvas = document.createElement('canvas');
    this.diffCanvas.width = 64;
    this.diffCanvas.height = 36;
  }

  configure(handlers: {
    onTelemetry?: (t: VisionTelemetry) => void;
    onVisualEvent?: (event: VisualEventType, frames: string[]) => void;
    onLiveFrame?: (base64Jpeg: string) => void;
    onGpuVlmMessage?: (sceneUnderstanding: string, reaction?: string) => void;
    onStreamEnded?: () => void;
  }): void {
    this.onTelemetry = handlers.onTelemetry;
    this.onVisualEvent = handlers.onVisualEvent;
    this.onLiveFrame = handlers.onLiveFrame;
    this.onGpuVlmMessage = handlers.onGpuVlmMessage;
    this.onStreamEnded = handlers.onStreamEnded;
  }

  setTargetFps(fps: number): void {
    this.targetFps = Math.max(1, Math.min(8, fps));
    if (this.timer !== null) {
      this.restartCaptureLoop();
    }
    this.emitTelemetry(0, 'idle');
  }

  setAutoReact(enabled: boolean): void {
    this.autoReactEnabled = enabled;
  }

  setUnderstanding(text: string): void {
    this.currentUnderstanding = text;
    this.emitTelemetry(0, 'idle');
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.videoEl;
  }

  getSource(): VisionSource {
    return this.source;
  }

  /**
   * Returns up to `count` chronologically ordered frames spanning the recent
   * 8 FPS rolling window so the AI perceives actual motion and change over time!
   */
  getTemporalBurst(count = 5): string[] {
    const buf = this.ringBuffer;
    if (buf.length === 0) return [];
    if (buf.length <= count) return buf.map((f) => f.base64);

    const picked: string[] = [];
    const span = buf.length - 1;
    for (let i = 0; i < count; i += 1) {
      const idx = Math.round((i / (count - 1)) * span);
      picked.push(buf[idx].base64);
    }
    return picked;
  }

  /** Connects to an external GPU StreamingVLM / vLLM WebSocket server (up to 8 FPS). */
  connectGpuVlm(wsUrl: string): void {
    this.disconnectGpuVlm();
    const url = wsUrl.trim();
    if (!/^wss?:\/\//i.test(url)) {
      this.gpuVlmState = 'error';
      this.gpuVlmDetail = 'Enter a valid ws:// or wss:// StreamingVLM GPU URL.';
      this.emitTelemetry(0, 'idle');
      return;
    }

    this.gpuVlmState = 'connecting';
    this.gpuVlmDetail = 'Connecting to StreamingVLM GPU server…';
    this.emitTelemetry(0, 'idle');

    try {
      const ws = new WebSocket(url);
      this.vlmWs = ws;

      ws.onopen = () => {
        this.gpuVlmState = 'streaming';
        this.gpuVlmDetail = `Connected to StreamingVLM GPU (${this.targetFps} FPS)`;
        ws.send(JSON.stringify({ type: 'config', fps: this.targetFps }));
        this.emitTelemetry(0, 'idle');
      };

      ws.onmessage = (evt) => {
        try {
          const data = JSON.parse(String(evt.data)) as {
            sceneUnderstanding?: string;
            understanding?: string;
            reply?: string;
            reaction?: string;
          };
          const scene = (data.sceneUnderstanding || data.understanding || '').trim();
          const reaction = (data.reply || data.reaction || '').trim() || undefined;
          if (scene) {
            this.currentUnderstanding = scene;
            this.onGpuVlmMessage?.(scene, reaction);
            this.emitTelemetry(0, 'steady_motion');
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        this.gpuVlmState = 'error';
        this.gpuVlmDetail = 'Could not reach StreamingVLM GPU WebSocket.';
        this.emitTelemetry(0, 'idle');
      };

      ws.onclose = () => {
        this.vlmWs = null;
        if (this.gpuVlmState !== 'error') {
          this.gpuVlmState = 'disconnected';
          this.gpuVlmDetail = 'StreamingVLM GPU disconnected';
        }
        this.emitTelemetry(0, 'idle');
      };
    } catch (err) {
      this.gpuVlmState = 'error';
      this.gpuVlmDetail = err instanceof Error ? err.message : 'WebSocket open failed';
      this.emitTelemetry(0, 'idle');
    }
  }

  disconnectGpuVlm(): void {
    if (this.vlmWs) {
      this.vlmWs.onclose = null;
      this.vlmWs.close();
      this.vlmWs = null;
    }
    this.gpuVlmState = 'disconnected';
    this.gpuVlmDetail = 'Browser 8 FPS ring buffer ready';
    this.emitTelemetry(0, 'idle');
  }

  async startCamera(facing: 'user' | 'environment' = this.facing): Promise<HTMLVideoElement> {
    this.stopMedia();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera capture is not supported in this browser.');
    }
    this.facing = facing;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    return this.attachStream(stream, 'camera');
  }

  async flipCamera(): Promise<HTMLVideoElement> {
    return this.startCamera(this.facing === 'user' ? 'environment' : 'user');
  }

  async startScreen(): Promise<HTMLVideoElement> {
    this.stopMedia();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Screen sharing is not supported on this device/browser.');
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 15, max: 30 }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    return this.attachStream(stream, 'screen');
  }

  private async attachStream(stream: MediaStream, source: VisionSource): Promise<HTMLVideoElement> {
    this.stream = stream;
    this.source = source;
    this.ringBuffer = [];
    this.prevLuma = null;

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    await video.play();
    this.videoEl = video;

    const [track] = stream.getVideoTracks();
    if (track) {
      track.onended = () => {
        this.stopMedia();
        this.onStreamEnded?.();
      };
    }

    this.currentUnderstanding =
      source === 'screen'
        ? `Watching live screen at ${this.targetFps} FPS…`
        : `Watching live camera at ${this.targetFps} FPS…`;
    this.restartCaptureLoop();
    this.emitTelemetry(0, 'idle');
    return video;
  }

  private restartCaptureLoop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    const intervalMs = Math.max(125, Math.round(1000 / this.targetFps));
    this.timer = window.setInterval(() => this.sampleTick(), intervalMs);
  }

  private sampleTick(): void {
    const video = this.videoEl;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return;

    // 1. Compute fast 64x36 grayscale motion delta
    const dCtx = this.diffCanvas.getContext('2d', { willReadFrequently: true });
    let delta = 0;
    if (dCtx) {
      dCtx.drawImage(video, 0, 0, 64, 36);
      const rgba = dCtx.getImageData(0, 0, 64, 36).data;
      const count = 64 * 36;
      const luma = new Uint8Array(count);
      let diffSum = 0;
      for (let i = 0; i < count; i += 1) {
        const j = i * 4;
        const y = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
        luma[i] = y;
        if (this.prevLuma) {
          diffSum += Math.abs(y - this.prevLuma[i]);
        }
      }
      if (this.prevLuma) {
        delta = diffSum / (count * 255);
      }
      this.prevLuma = luma;
    }

    // 2. Encode compact JPEG frame into the rolling temporal ring buffer
    const maxW = this.targetFps >= 6 ? 512 : 640;
    const scale = Math.min(1, maxW / video.videoWidth);
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    if (this.captureCanvas.width !== w || this.captureCanvas.height !== h) {
      this.captureCanvas.width = w;
      this.captureCanvas.height = h;
    }
    const cCtx = this.captureCanvas.getContext('2d');
    if (!cCtx) return;
    cCtx.drawImage(video, 0, 0, w, h);
    const dataUrl = this.captureCanvas.toDataURL('image/jpeg', 0.68);
    const base64 = dataUrl.split(',')[1];
    if (!base64) return;

    const now = performance.now();
    this.ringBuffer.push({ ts: now, base64, delta });
    if (this.ringBuffer.length > this.maxBufferFrames) {
      this.ringBuffer.shift();
    }

    // Track real measured capture FPS
    this.capturedCountWindow += 1;
    if (now - this.lastFpsSampleAt >= 1000) {
      this.actualFps = Math.round((this.capturedCountWindow * 1000) / (now - this.lastFpsSampleAt));
      this.capturedCountWindow = 0;
      this.lastFpsSampleAt = now;
    }

    // 3. Stream raw 8 FPS frames directly to dedicated GPU StreamingVLM server if connected!
    if (this.vlmWs && this.vlmWs.readyState === WebSocket.OPEN) {
      this.vlmWs.send(
        JSON.stringify({
          type: 'frame',
          ts: Date.now(),
          delta: Number(delta.toFixed(4)),
          mimeType: 'image/jpeg',
          data: base64,
        }),
      );
    }

    // 4. Stream paced 1.5 FPS frames into Gemini Live voice/video WebSocket if live
    if (this.onLiveFrame && now - this.lastLiveFrameAt >= 660) {
      this.lastLiveFrameAt = now;
      this.onLiveFrame(base64);
    }

    // 5. Classify temporal visual event (Scene Cut vs Motion Burst vs Steady)
    let eventType: VisualEventType = 'idle';
    if (delta >= 0.14) eventType = 'scene_cut';
    else if (delta >= 0.065) eventType = 'motion_burst';
    else if (delta >= 0.02) eventType = 'steady_motion';

    // Trigger multi-frame temporal understanding automatically when something notable happens!
    const hasGpuVlm = this.vlmWs?.readyState === WebSocket.OPEN;
    if (
      !hasGpuVlm &&
      this.autoReactEnabled &&
      (eventType === 'scene_cut' || eventType === 'motion_burst') &&
      this.ringBuffer.length >= 3 &&
      now - this.lastEventTriggerAt >= 11000
    ) {
      this.lastEventTriggerAt = now;
      const frames = this.getTemporalBurst(5);
      this.onVisualEvent?.(eventType, frames);
    }

    this.emitTelemetry(delta, eventType);
  }

  private emitTelemetry(motionScore: number, eventType: VisualEventType): void {
    this.onTelemetry?.({
      source: this.source,
      targetFps: this.targetFps,
      actualFps: this.source === 'none' ? 0 : this.actualFps || this.targetFps,
      bufferDepth: this.ringBuffer.length,
      motionScore: Math.min(1, motionScore * 4),
      eventType,
      gpuVlmState: this.gpuVlmState,
      gpuVlmDetail: this.gpuVlmDetail,
      currentUnderstanding: this.currentUnderstanding,
    });
  }

  stopMedia(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.ringBuffer = [];
    this.prevLuma = null;
    this.source = 'none';
    this.actualFps = 0;
    this.currentUnderstanding = INITIAL_VISION_TELEMETRY.currentUnderstanding;
    this.emitTelemetry(0, 'idle');
  }

  dispose(): void {
    this.stopMedia();
    this.disconnectGpuVlm();
  }
}
