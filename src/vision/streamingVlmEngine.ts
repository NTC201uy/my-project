// True 1–8 FPS Real-Time ThinkStream + StreamingVLM Engine
// --------------------------------------------------------
// 1. Continuously samples Camera, Screen Share, OR Yuki's 3D First-Person Eye-Cam at up to 8 FPS
//    into a rolling 24-frame temporal ring buffer.
// 2. Computes real-time 64x36 optical frame-delta to detect motion bursts and scene cuts.
// 3. Integrates ECCV 2026 ThinkStream (Watch-Think-Speak + Reasoning-Compressed Streaming Memory):
//      a) Native ThinkStream-3B GPU WebSocket (gpu-vision-server/server.py + ThinkStream repo)
//         with CUDA Graph StreamingWindowInferenceEngine & automatic visual KV eviction
//      b) OpenAI-compatible Streaming VLM SSE (ThinkStream HTTP / vLLM Qwen2.5-VL/Qwen3-VL /
//         OpenRouter / Groq Llama-4-Scout / Ollama) — direct or via /api/vlm-stream
//      c) Native Gemini Multimodal Token Streaming (generateContentStream / /api/vlm-stream)
// 4. Also pipes live frames into Gemini Live bidirectional WebSocket when Live Voice is on.

import { GoogleGenAI } from '@google/genai';
import {
  buildThinkStreamChunkPrompt,
  parseThinkStreamOutput,
  THINKSTREAM_SYSTEM_PROMPT,
  type ThinkStreamPhase,
} from '../../shared/thinkStreamProtocol';
import { DEFAULT_TEXT_MODEL } from '../../shared/zoharPersona';
import { resolveApiUrl } from '../mcp/mcpOAuth';

export type { ThinkStreamPhase };
export type VisionSource = 'none' | 'camera' | 'screen' | 'yuki_eyes';
export type VisualEventType = 'idle' | 'steady_motion' | 'motion_burst' | 'scene_cut';
export type GpuVlmState = 'disconnected' | 'connecting' | 'streaming' | 'error';
export type VlmBackendMode = 'auto' | 'gemini_stream' | 'openai_stream' | 'gpu_ws';

export interface VlmStreamConfig {
  mode: VlmBackendMode;
  continuousStream: boolean;
  streamIntervalMs: number;
  thinkStreamMode: boolean;
  maxThinkTokens: number;
  geminiKey: string;
  geminiModel: string;
  openaiEndpoint: string;
  openaiApiKey: string;
  openaiModel: string;
  backendUrl: string;
}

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
  activeBackend: string;
  isStreamingTokens: boolean;
  latencyMs: number;
  currentUnderstanding: string;
  // ThinkStream Watch-Think-Speak & RCSM telemetry
  thinkStreamActive: boolean;
  thinkPhase: ThinkStreamPhase;
  currentThought: string;
  isSilent: boolean;
  rcsmCount: number;
  chunkIdx: number;
  kvCacheTokens: number;
  windowUsed: number;
  windowMax: number;
}

export const INITIAL_VISION_TELEMETRY: VisionTelemetry = {
  source: 'none',
  targetFps: 4,
  actualFps: 0,
  bufferDepth: 0,
  motionScore: 0,
  eventType: 'idle',
  gpuVlmState: 'disconnected',
  gpuVlmDetail: 'Ready — ThinkStream-3B GPU WS, Gemini Watch-Think-Speak, or OpenAI-compat VLM (vLLM/Qwen-VL/Groq/Ollama)',
  activeBackend: 'Standby',
  isStreamingTokens: false,
  latencyMs: 0,
  currentUnderstanding: 'Vision standby — turn on Camera, Screen Share, or Yuki Eyes',
  thinkStreamActive: true,
  thinkPhase: 'standby',
  currentThought: '',
  isSilent: false,
  rcsmCount: 0,
  chunkIdx: 0,
  kvCacheTokens: 0,
  windowUsed: 0,
  windowMax: 20,
};

export const VLM_PRESETS = [
  {
    id: 'thinkstream_gpu',
    label: 'ThinkStream-3B (Native Repo GPU)',
    mode: 'gpu_ws' as VlmBackendMode,
    endpoint: 'http://127.0.0.1:8008/v1/chat/completions',
    wsUrl: 'ws://127.0.0.1:8008/ws/stream',
    model: 'CASIA-IVA-Lab/ThinkStream-3B',
    hint: 'Runs the bundled ThinkStream repo (ECCV2026 Watch-Think-Speak + RCSM KV eviction) on your CUDA GPU.',
  },
  {
    id: 'gemini',
    label: 'Gemini 2.5 Flash · ThinkStream',
    mode: 'gemini_stream' as VlmBackendMode,
    endpoint: '',
    wsUrl: '',
    model: 'gemini-2.5-flash',
    hint: 'Uses your Gemini API key (or Vercel server key) with ThinkStream Watch-Think-Speak token streaming.',
  },
  {
    id: 'groq',
    label: 'Groq Llama 4 Scout (Ultra-Fast)',
    mode: 'openai_stream' as VlmBackendMode,
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    wsUrl: '',
    model: 'meta-llama/llama-4-scout-17b-16e-instruct',
    hint: 'Sub-second multimodal streaming VLM via Groq.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter Qwen2.5-VL 72B',
    mode: 'openai_stream' as VlmBackendMode,
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    wsUrl: '',
    model: 'qwen/qwen2.5-vl-72b-instruct',
    hint: 'Cloud Qwen2.5-VL streaming VLM via OpenRouter.',
  },
  {
    id: 'vllm',
    label: 'Local vLLM / StreamingVLM (Qwen-VL)',
    mode: 'openai_stream' as VlmBackendMode,
    endpoint: 'http://127.0.0.1:8000/v1/chat/completions',
    wsUrl: '',
    model: 'Qwen/Qwen2.5-VL-7B-Instruct',
    hint: 'Local or remote MIT StreamingVLM / vLLM OpenAI-compatible server.',
  },
  {
    id: 'ollama',
    label: 'Local Ollama (Qwen2.5-VL)',
    mode: 'openai_stream' as VlmBackendMode,
    endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
    wsUrl: '',
    model: 'qwen2.5vl:7b',
    hint: 'Run `ollama run qwen2.5vl:7b` locally for private streaming vision.',
  },
] as const;

export class StreamingVlmEngine {
  private videoEl: HTMLVideoElement | null = null;
  private sourceCanvas: HTMLCanvasElement | null = null;
  private stream: MediaStream | null = null;
  private captureCanvas: HTMLCanvasElement;
  private visionCanvas: HTMLCanvasElement;
  private diffCanvas: HTMLCanvasElement;
  private lastVisionFrameAt = 0;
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
  private lastStreamInferAt = 0;
  private streamInferBusy = false;
  private streamAbort: AbortController | null = null;
  private streamBackoffUntil = 0;
  private recentTimeline: string[] = [];
  // ThinkStream RCSM (Reasoning-Compressed Streaming Memory) state
  private rcsmTraces: string[] = [];
  private pendingThinkQuery: string | null = null;
  private thinkPhase: ThinkStreamPhase = 'standby';
  private currentThought = '';
  private isSilent = false;
  private chunkIdx = 0;
  private kvCacheTokens = 0;
  private windowUsed = 0;
  private windowMax = 20;
  private lastDeltaThinkChunk = -1;
  private latestMotionScore = 0;

  private vlmConfig: VlmStreamConfig = {
    mode: 'auto',
    continuousStream: true,
    streamIntervalMs: 3200,
    thinkStreamMode: true,
    maxThinkTokens: 24,
    geminiKey: '',
    geminiModel: DEFAULT_TEXT_MODEL,
    openaiEndpoint: '',
    openaiApiKey: '',
    openaiModel: 'Qwen/Qwen2.5-VL-7B-Instruct',
    backendUrl: '',
  };

  // Dedicated GPU ThinkStream / StreamingVLM WebSocket link
  private vlmWs: WebSocket | null = null;
  private gpuVlmState: GpuVlmState = 'disconnected';
  private gpuVlmDetail = INITIAL_VISION_TELEMETRY.gpuVlmDetail;
  private activeBackend = 'Standby';
  private isStreamingTokens = false;
  private latencyMs = 0;

  // Callbacks
  private onTelemetry?: (t: VisionTelemetry) => void;
  private onVisualEvent?: (event: VisualEventType, frames: string[]) => void;
  private onLiveFrame?: (base64Jpeg: string) => void;
  private onVisionFrame?: (base64Jpeg: string) => void;
  private onThinkTrace?: (trace: {
    thought: string;
    response: string;
    phase: ThinkStreamPhase;
    isSilent: boolean;
    source: VisionSource;
    eventType: VisualEventType;
    motionScore: number;
    chunkIdx: number;
    fromDelta: boolean;
  }) => void;
  private onStreamObservation?: (
    sceneUnderstanding: string,
    frames: string[],
    meta: {
      eventType: VisualEventType;
      source: VisionSource;
      latencyMs: number;
      backend: string;
      phase: ThinkStreamPhase;
      thought: string;
      isSilent: boolean;
      motionScore: number;
    },
  ) => void;
  private getSpatialContext?: () => string;
  private onStreamEnded?: () => void;
  private autoReactEnabled = true;
  private currentUnderstanding = INITIAL_VISION_TELEMETRY.currentUnderstanding;

  constructor() {
    this.captureCanvas = document.createElement('canvas');
    this.visionCanvas = document.createElement('canvas');
    this.diffCanvas = document.createElement('canvas');
    this.diffCanvas.width = 64;
    this.diffCanvas.height = 36;
  }

  configure(handlers: {
    onTelemetry?: (t: VisionTelemetry) => void;
    onVisualEvent?: (event: VisualEventType, frames: string[]) => void;
    onLiveFrame?: (base64Jpeg: string) => void;
    onVisionFrame?: (base64Jpeg: string) => void;
    onThinkTrace?: (trace: {
      thought: string;
      response: string;
      phase: ThinkStreamPhase;
      isSilent: boolean;
      source: VisionSource;
      eventType: VisualEventType;
      motionScore: number;
      chunkIdx: number;
      fromDelta: boolean;
    }) => void;
    onStreamObservation?: (
      sceneUnderstanding: string,
      frames: string[],
      meta: {
        eventType: VisualEventType;
        source: VisionSource;
        latencyMs: number;
        backend: string;
        phase: ThinkStreamPhase;
        thought: string;
        isSilent: boolean;
        motionScore: number;
      },
    ) => void;
    getSpatialContext?: () => string;
    onStreamEnded?: () => void;
  }): void {
    this.onTelemetry = handlers.onTelemetry;
    this.onVisualEvent = handlers.onVisualEvent;
    this.onLiveFrame = handlers.onLiveFrame;
    this.onVisionFrame = handlers.onVisionFrame;
    this.onThinkTrace = handlers.onThinkTrace;
    this.onStreamObservation = handlers.onStreamObservation;
    this.getSpatialContext = handlers.getSpatialContext;
    this.onStreamEnded = handlers.onStreamEnded;
  }

  updateStreamConfig(partial: Partial<VlmStreamConfig>): void {
    this.vlmConfig = { ...this.vlmConfig, ...partial };
    this.streamBackoffUntil = 0;
    if (this.vlmWs?.readyState === WebSocket.OPEN) {
      this.vlmWs.send(
        JSON.stringify({
          type: 'config',
          fps: this.targetFps,
          source: this.source,
          thinkStreamMode: this.vlmConfig.thinkStreamMode,
          maxThinkTokens: this.vlmConfig.maxThinkTokens,
        }),
      );
    }
  }

  /** Injects a live mid-stream user query into ThinkStream (GPU WS or next Watch-Think-Speak chunk). */
  sendThinkStreamQuery(text: string): void {
    const cleaned = text.trim().slice(0, 400);
    if (!cleaned) return;
    if (this.vlmWs?.readyState === WebSocket.OPEN) {
      this.vlmWs.send(JSON.stringify({ type: 'query', text: cleaned }));
      return;
    }
    this.pendingThinkQuery = cleaned;
    if (this.source !== 'none' && !this.streamInferBusy && this.ringBuffer.length >= 1) {
      void this.runStreamingVlmPass('steady_motion');
    }
  }

  /** Resets ThinkStream's Reasoning-Compressed Streaming Memory (RCSM) and GPU KV cache. */
  resetThinkStreamMemory(): void {
    this.rcsmTraces = [];
    this.recentTimeline = [];
    this.currentThought = '';
    this.isSilent = false;
    this.chunkIdx = 0;
    this.kvCacheTokens = 0;
    this.windowUsed = 0;
    this.lastDeltaThinkChunk = -1;
    this.thinkPhase = this.source === 'none' ? 'standby' : 'watch';
    if (this.vlmWs?.readyState === WebSocket.OPEN) {
      this.vlmWs.send(JSON.stringify({ type: 'reset' }));
    }
    this.emitTelemetry(0, 'idle');
  }

  getRcsmTraces(): string[] {
    return [...this.rcsmTraces];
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

  getSourceCanvas(): HTMLCanvasElement | null {
    return this.sourceCanvas;
  }

  getSource(): VisionSource {
    return this.source;
  }

  /** Returns the single most recent JPEG frame (base64) if available. */
  getLatestFrame(): string | null {
    return this.ringBuffer.length > 0 ? this.ringBuffer[this.ringBuffer.length - 1].base64 : null;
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
        this.activeBackend = 'ThinkStream GPU WS';
        this.thinkPhase = this.source === 'none' ? 'standby' : 'watch';
        this.gpuVlmDetail = `ThinkStream / GPU Vision live at ${this.targetFps} FPS over WebSocket`;
        ws.send(
          JSON.stringify({
            type: 'config',
            fps: this.targetFps,
            source: this.source,
            thinkStreamMode: this.vlmConfig.thinkStreamMode,
            maxThinkTokens: this.vlmConfig.maxThinkTokens,
          }),
        );
        this.emitTelemetry(0, 'idle');
      };

      ws.onmessage = (evt) => {
        try {
          const data = JSON.parse(String(evt.data)) as {
            type?: 'status' | 'delta' | 'final' | 'error';
            phase?: ThinkStreamPhase;
            thought?: string;
            response?: string;
            isSilent?: boolean;
            sceneUnderstanding?: string;
            understanding?: string;
            chunkIdx?: number;
            rcsmCount?: number;
            kvCacheTokens?: number;
            windowUsed?: number;
            windowMax?: number;
            latencyMs?: number;
            backend?: string;
          };

          if (data.backend) this.activeBackend = data.backend;
          if (typeof data.chunkIdx === 'number') this.chunkIdx = data.chunkIdx;
          if (typeof data.kvCacheTokens === 'number') this.kvCacheTokens = data.kvCacheTokens;
          if (typeof data.windowUsed === 'number') this.windowUsed = data.windowUsed;
          if (typeof data.windowMax === 'number') this.windowMax = data.windowMax;

          if (data.type === 'status') {
            if (data.sceneUnderstanding) this.gpuVlmDetail = data.sceneUnderstanding;
            if (data.phase) this.thinkPhase = data.phase;
            if (typeof data.rcsmCount === 'number' && data.rcsmCount === 0) {
              this.rcsmTraces = [];
              this.currentThought = '';
            }
            this.emitTelemetry(0, 'idle');
            return;
          }

          if (data.type === 'error') {
            this.isStreamingTokens = false;
            this.gpuVlmDetail = data.sceneUnderstanding || 'ThinkStream GPU error';
            this.emitTelemetry(0, 'idle');
            return;
          }

          const scene = (data.response || data.sceneUnderstanding || data.understanding || '').trim();
          const thought = (data.thought || '').trim();

          if (data.type === 'delta') {
            this.isStreamingTokens = true;
            if (data.phase) this.thinkPhase = data.phase;
            if (thought) this.currentThought = thought;
            if (scene) this.currentUnderstanding = scene;
            if (
              thought &&
              this.thinkPhase !== 'think' &&
              this.chunkIdx !== this.lastDeltaThinkChunk
            ) {
              this.lastDeltaThinkChunk = this.chunkIdx;
              this.onThinkTrace?.({
                thought,
                response: scene,
                phase: this.thinkPhase,
                isSilent: Boolean(data.isSilent),
                source: this.source,
                eventType: 'steady_motion',
                motionScore: this.latestMotionScore,
                chunkIdx: this.chunkIdx,
                fromDelta: true,
              });
            }
            this.emitTelemetry(0.12, 'steady_motion');
            return;
          }

          // Final ThinkStream Watch-Think-Speak chunk result
          this.isStreamingTokens = false;
          this.latencyMs = data.latencyMs ?? this.latencyMs;
          this.isSilent = Boolean(data.isSilent);
          this.thinkPhase = data.phase ?? (this.isSilent ? 'silent' : scene ? 'speak' : 'watch');

          if (thought) {
            this.currentThought = thought;
            this.rcsmTraces = [...this.rcsmTraces, thought].slice(-20);
          }

          const displayLine = scene || (thought ? `[Silent] ${thought}` : this.currentUnderstanding);
          if (displayLine) {
            this.currentUnderstanding = displayLine;
          }

          if (scene && !this.isSilent) {
            this.recentTimeline = [...this.recentTimeline, scene].slice(-8);
            this.onStreamObservation?.(scene, this.getTemporalBurst(4), {
              eventType: 'steady_motion',
              source: this.source,
              latencyMs: this.latencyMs,
              backend: this.activeBackend,
              phase: this.thinkPhase,
              thought: this.currentThought,
              isSilent: false,
              motionScore: this.latestMotionScore,
            });
          } else if (thought) {
            this.onStreamObservation?.(thought, this.getTemporalBurst(4), {
              eventType: 'idle',
              source: this.source,
              latencyMs: this.latencyMs,
              backend: this.activeBackend,
              phase: this.thinkPhase,
              thought: this.currentThought,
              isSilent: true,
              motionScore: this.latestMotionScore,
            });
          }
          this.emitTelemetry(this.isSilent ? 0.03 : 0.1, this.isSilent ? 'idle' : 'steady_motion');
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
        this.isStreamingTokens = false;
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
    this.gpuVlmDetail = INITIAL_VISION_TELEMETRY.gpuVlmDetail;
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

  /** Attaches Yuki's live 3D First-Person Eye-Cam canvas into the 8 FPS StreamingVLM pipeline! */
  startCanvasStream(canvas: HTMLCanvasElement, source: 'yuki_eyes' = 'yuki_eyes'): void {
    this.stopMedia();
    this.sourceCanvas = canvas;
    this.source = source;
    this.ringBuffer = [];
    this.prevLuma = null;
    this.actualFps = 0;
    this.capturedCountWindow = 0;
    this.lastFpsSampleAt = performance.now();
    this.lastVisionFrameAt = 0;
    this.recentTimeline = [];
    this.rcsmTraces = [];
    this.currentThought = '';
    this.isSilent = false;
    this.chunkIdx = 0;
    this.thinkPhase = 'watch';
    this.streamBackoffUntil = 0;
    this.currentUnderstanding = `Streaming Yuki's 3D first-person eyes at ${this.targetFps} FPS…`;
    if (this.vlmWs?.readyState === WebSocket.OPEN) {
      this.vlmWs.send(
        JSON.stringify({
          type: 'config',
          fps: this.targetFps,
          source,
          thinkStreamMode: this.vlmConfig.thinkStreamMode,
          maxThinkTokens: this.vlmConfig.maxThinkTokens,
        }),
      );
    }
    this.restartCaptureLoop();
    this.emitTelemetry(0, 'idle');
  }

  private async attachStream(stream: MediaStream, source: 'camera' | 'screen'): Promise<HTMLVideoElement> {
    this.stream = stream;
    this.source = source;
    this.ringBuffer = [];
    this.prevLuma = null;
    this.actualFps = 0;
    this.capturedCountWindow = 0;
    this.lastFpsSampleAt = performance.now();
    this.lastVisionFrameAt = 0;
    this.recentTimeline = [];
    this.rcsmTraces = [];
    this.currentThought = '';
    this.isSilent = false;
    this.chunkIdx = 0;
    this.thinkPhase = 'watch';
    this.streamBackoffUntil = 0;

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    await video.play();
    // Screen-share streams can resolve play() before Safari/Chromium exposes frame dimensions.
    // Wait briefly for metadata, but keep a timeout so a stalled capture reports zero FPS instead of hanging.
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeoutId);
          video.removeEventListener('loadedmetadata', finish);
          video.removeEventListener('loadeddata', finish);
          video.removeEventListener('resize', finish);
          resolve();
        };
        const timeoutId = window.setTimeout(finish, 3000);
        video.addEventListener('loadedmetadata', finish);
        video.addEventListener('loadeddata', finish);
        video.addEventListener('resize', finish);
      });
    }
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
        ? `Streaming live screen at ${this.targetFps} FPS…`
        : `Streaming live camera at ${this.targetFps} FPS…`;
    if (this.vlmWs?.readyState === WebSocket.OPEN) {
      this.vlmWs.send(JSON.stringify({ type: 'config', fps: this.targetFps, source }));
    }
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

  /** Triggers an immediate real-time streaming VLM pass over the latest temporal frames. */
  async triggerStreamingPassNow(eventType: VisualEventType = 'steady_motion'): Promise<string | null> {
    if (this.streamInferBusy || this.ringBuffer.length === 0) return null;
    return this.runStreamingVlmPass(eventType);
  }

  private hasOpenAiVlm(): boolean {
    return /^https?:\/\//i.test(this.vlmConfig.openaiEndpoint.trim());
  }

  private async runStreamingVlmPass(eventType: VisualEventType): Promise<string | null> {
    if (this.streamInferBusy) return null;
    const frames = this.getTemporalBurst(4);
    if (frames.length === 0) return null;

    const cfg = this.vlmConfig;
    const thinkMode = cfg.thinkStreamMode;
    const useOpenAi =
      (cfg.mode === 'openai_stream' || (cfg.mode === 'auto' && this.hasOpenAiVlm())) && this.hasOpenAiVlm();
    const hasGeminiKey = Boolean(cfg.geminiKey.trim());
    const activeQuery = this.pendingThinkQuery ?? undefined;
    this.pendingThinkQuery = null;

    this.streamInferBusy = true;
    this.lastStreamInferAt = performance.now();
    this.isStreamingTokens = true;
    this.chunkIdx += 1;
    this.thinkPhase = thinkMode ? 'think' : 'watch';
    this.streamAbort = new AbortController();
    const t0 = performance.now();
    const sourceLabel =
      this.source === 'yuki_eyes'
        ? "Yuki's 3D first-person eyes inside the sanctuary"
        : this.source === 'screen'
          ? "user's live screen share"
          : "user's live camera";
    const spatialCtx = this.getSpatialContext?.() || '';

    try {
      let finalRawText = '';
      let backendName = thinkMode ? 'ThinkStream' : 'StreamingVLM';

      // Path A: Direct browser Gemini Multimodal Token Streaming (zero server hop, ultra-low latency!)
      if (!useOpenAi && hasGeminiKey) {
        const model = cfg.geminiModel.trim() || DEFAULT_TEXT_MODEL;
        backendName = thinkMode ? `ThinkStream · Gemini (${model})` : `Gemini Stream (${model})`;
        this.activeBackend = backendName;
        const ai = new GoogleGenAI({ apiKey: cfg.geminiKey.trim() });
        const recent = this.recentTimeline.slice(-4).map((s) => `- ${s}`).join('\n') || '(stream just started)';
        const prompt = thinkMode
          ? buildThinkStreamChunkPrompt({
              framesCount: frames.length,
              targetFps: this.targetFps,
              sourceLabel,
              rcsmTraces: this.rcsmTraces,
              timeline: this.recentTimeline,
              spatialContext: spatialCtx || undefined,
              userQuery: activeQuery,
              chunkIdx: this.chunkIdx,
            })
          : [
              `Continuous live video stream (${frames.length} ordered frames from ${this.targetFps} FPS buffer, source: ${sourceLabel}).`,
              spatialCtx ? `Observer spatial context: ${spatialCtx}` : '',
              `Recent timeline:\n${recent}`,
              this.source === 'screen'
                ? 'You are a quiet screen-understanding system, not a conversational speaker. Treat the images as chronological frames. Identify the app/page, important visible text, UI state, dialogs/errors, and what changed between frames. Preserve continuity with the recent timeline. Be precise, distinguish legible text from uncertain text, and output a compact factual observation (up to 70 words). Do not address the user or initiate a conversation.'
                : 'In ONE crisp, grounded live sentence (<22 words), describe what is actively visible or changing right now across these frames. No preamble or markdown.',
            ]
              .filter(Boolean)
              .join('\n');

        const parts = [
          ...frames.map((data) => ({ inlineData: { mimeType: 'image/jpeg', data } })),
          { text: prompt },
        ];
        const stream = await ai.models.generateContentStream({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction: thinkMode
              ? THINKSTREAM_SYSTEM_PROMPT
              : 'You are a real-time StreamingVLM vision cortex. Stream one vivid, factual live sentence describing motion, objects, or scene state.',
            temperature: 0.45,
            maxOutputTokens: thinkMode ? 130 : 90,
          },
        });
        for await (const chunk of stream) {
          if (this.streamAbort?.signal.aborted) break;
          const delta = chunk.text ?? '';
          if (delta) {
            finalRawText += delta;
            if (thinkMode) {
              const parsed = parseThinkStreamOutput(finalRawText);
              this.thinkPhase = parsed.phase;
              if (parsed.thought) this.currentThought = parsed.thought;
              if (parsed.response) this.currentUnderstanding = parsed.response;
              else if (parsed.thought) this.currentUnderstanding = parsed.thought;
              if (
                finalRawText.includes('</think>') &&
                parsed.thought &&
                this.chunkIdx !== this.lastDeltaThinkChunk
              ) {
                this.lastDeltaThinkChunk = this.chunkIdx;
                this.onThinkTrace?.({
                  thought: parsed.thought,
                  response: parsed.response,
                  phase: parsed.phase,
                  isSilent: parsed.isSilent,
                  source: this.source,
                  eventType,
                  motionScore: this.latestMotionScore,
                  chunkIdx: this.chunkIdx,
                  fromDelta: true,
                });
              }
            } else {
              this.currentUnderstanding = finalRawText.trim();
            }
            this.emitTelemetry(0.15, eventType);
          }
        }
      } else {
        // Path B: Real SSE Streaming via /api/vlm-stream (OpenAI-compat ThinkStream/vLLM/Groq/OpenRouter/Ollama OR server Gemini!)
        const apiUrl = resolveApiUrl('/api/vlm-stream', cfg.backendUrl);
        let resp: Response | null = null;
        try {
          resp = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: this.streamAbort.signal,
            body: JSON.stringify({
              provider: useOpenAi ? 'openai_compat' : 'gemini',
              endpointUrl: useOpenAi ? cfg.openaiEndpoint.trim() : undefined,
              apiKey: useOpenAi ? cfg.openaiApiKey.trim() : cfg.geminiKey.trim() || undefined,
              model: useOpenAi ? cfg.openaiModel.trim() : cfg.geminiModel.trim() || undefined,
              frames,
              timeline: this.recentTimeline.slice(-5),
              rcsmTraces: this.rcsmTraces.slice(-6),
              thinkStreamMode: thinkMode,
              userQuery: activeQuery,
              chunkIdx: this.chunkIdx,
              sourceLabel,
              yukiContext: spatialCtx || undefined,
            }),
          });
        } catch {
          resp = null;
        }

        // Direct fallback for OpenAI-compatible CORS-enabled endpoints (e.g. ThinkStream local HTTP / Groq / OpenRouter / Ollama)
        if ((!resp || !resp.ok || !(resp.headers.get('content-type') ?? '').includes('text/event-stream')) && useOpenAi) {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (cfg.openaiApiKey.trim() && cfg.openaiApiKey.trim() !== 'EMPTY') {
            headers.Authorization = `Bearer ${cfg.openaiApiKey.trim()}`;
          }
          const directPrompt = thinkMode
            ? buildThinkStreamChunkPrompt({
                framesCount: frames.length,
                targetFps: this.targetFps,
                sourceLabel,
                rcsmTraces: this.rcsmTraces,
                timeline: this.recentTimeline,
                spatialContext: spatialCtx || undefined,
                userQuery: activeQuery,
                chunkIdx: this.chunkIdx,
              })
            : this.source === 'screen'
              ? `Quiet screen-understanding pass over ${frames.length} chronological frames from ${sourceLabel}. ${spatialCtx} Identify the app/page, important readable text, visible controls, dialogs/errors, and meaningful changes between frames. Keep continuity with earlier observations, report uncertainty, and use up to 70 factual words. Do not speak to the user or trigger a chat reply.`
              : `Continuous live feed (${frames.length} ordered frames, source: ${sourceLabel}). ${spatialCtx} Describe what is actively visible or changing right now in one crisp sentence (<22 words).`;
          const direct = await fetch(cfg.openaiEndpoint.trim(), {
            method: 'POST',
            headers,
            signal: this.streamAbort.signal,
            body: JSON.stringify({
              model: cfg.openaiModel.trim() || 'Qwen/Qwen2.5-VL-7B-Instruct',
              stream: true,
              temperature: 0.45,
              max_tokens: thinkMode ? 130 : 90,
              messages: [
                {
                  role: 'system',
                  content: thinkMode
                    ? THINKSTREAM_SYSTEM_PROMPT
                    : 'You are a real-time StreamingVLM perception cortex. Output one crisp live sentence (<22 words).',
                },
                {
                  role: 'user',
                  content: [
                    ...frames.map((b64) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } })),
                    { type: 'text', text: directPrompt },
                  ],
                },
              ],
            }),
          });
          if (!direct.ok || !direct.body) {
            throw new Error(`Streaming VLM HTTP ${direct.status}`);
          }
          backendName = thinkMode
            ? `ThinkStream (${cfg.openaiModel.trim() || 'VLM'})`
            : `StreamingVLM (${cfg.openaiModel.trim() || 'VLM'})`;
          this.activeBackend = backendName;
          const reader = direct.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() ?? '';
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const payload = line.slice(5).trim();
              if (!payload || payload === '[DONE]') continue;
              try {
                const p = JSON.parse(payload) as {
                  choices?: Array<{ delta?: { content?: string } }>;
                };
                const d = p.choices?.[0]?.delta?.content ?? '';
                if (d) {
                  finalRawText += d;
                  if (thinkMode) {
                    const parsed = parseThinkStreamOutput(finalRawText);
                    this.thinkPhase = parsed.phase;
                    if (parsed.thought) this.currentThought = parsed.thought;
                    if (parsed.response) this.currentUnderstanding = parsed.response;
                    else if (parsed.thought) this.currentUnderstanding = parsed.thought;
                    if (
                      finalRawText.includes('</think>') &&
                      parsed.thought &&
                      this.chunkIdx !== this.lastDeltaThinkChunk
                    ) {
                      this.lastDeltaThinkChunk = this.chunkIdx;
                      this.onThinkTrace?.({
                        thought: parsed.thought,
                        response: parsed.response,
                        phase: parsed.phase,
                        isSilent: parsed.isSilent,
                        source: this.source,
                        eventType,
                        motionScore: this.latestMotionScore,
                        chunkIdx: this.chunkIdx,
                        fromDelta: true,
                      });
                    }
                  } else {
                    this.currentUnderstanding = finalRawText.trim();
                  }
                  this.emitTelemetry(0.15, eventType);
                }
              } catch {
                // ignore
              }
            }
          }
        } else if (resp && resp.ok && resp.body && (resp.headers.get('content-type') ?? '').includes('text/event-stream')) {
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() ?? '';
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const payload = line.slice(5).trim();
              if (!payload) continue;
              try {
                const ev = JSON.parse(payload) as {
                  type?: 'delta' | 'done' | 'error';
                  full?: string;
                  phase?: ThinkStreamPhase;
                  thought?: string;
                  response?: string;
                  isSilent?: boolean;
                  summary?: string;
                  backend?: string;
                  error?: string;
                };
                if (ev.type === 'error') {
                  throw new Error(ev.error || 'Streaming VLM error');
                }
                if (ev.type === 'delta') {
                  if (ev.full) finalRawText = ev.full;
                  if (thinkMode) {
                    if (ev.phase) this.thinkPhase = ev.phase;
                    if (ev.thought) this.currentThought = ev.thought;
                    if (ev.response) this.currentUnderstanding = ev.response;
                    else if (ev.summary) this.currentUnderstanding = ev.summary;
                    if (
                      finalRawText.includes('</think>') &&
                      this.currentThought &&
                      this.chunkIdx !== this.lastDeltaThinkChunk
                    ) {
                      this.lastDeltaThinkChunk = this.chunkIdx;
                      this.onThinkTrace?.({
                        thought: this.currentThought,
                        response: ev.response ?? '',
                        phase: this.thinkPhase,
                        isSilent: Boolean(ev.isSilent),
                        source: this.source,
                        eventType,
                        motionScore: this.latestMotionScore,
                        chunkIdx: this.chunkIdx,
                        fromDelta: true,
                      });
                    }
                  } else if (ev.full) {
                    this.currentUnderstanding = ev.full.trim();
                  }
                  this.emitTelemetry(0.15, eventType);
                } else if (ev.type === 'done') {
                  if (ev.full) finalRawText = ev.full;
                  if (ev.backend) backendName = ev.backend;
                }
              } catch (inner) {
                if (inner instanceof Error && inner.message !== 'Unexpected end of JSON input') {
                  throw inner;
                }
              }
            }
          }
        } else {
          // No streaming key/endpoint available yet — back off gently for 20s and show clear status
          this.activeBackend = 'Needs VLM Key';
          this.thinkPhase = 'watch';
          this.streamBackoffUntil = performance.now() + 20_000;
          this.currentUnderstanding =
            'Buffer live — connect ThinkStream GPU WS or add Gemini / VLM key in Settings → 8 FPS VLM';
          return null;
        }
      }

      this.latencyMs = Math.round(performance.now() - t0);
      this.activeBackend = backendName;

      if (thinkMode) {
        const parsed = parseThinkStreamOutput(finalRawText);
        this.thinkPhase = parsed.phase;
        this.isSilent = parsed.isSilent;
        if (parsed.thought) {
          this.currentThought = parsed.thought;
          this.rcsmTraces = [...this.rcsmTraces, parsed.thought].slice(-20);
        }
        const cleaned = parsed.response || parsed.summary;
        if (parsed.response && !parsed.isSilent) {
          this.currentUnderstanding = parsed.response.slice(0, 240);
          this.recentTimeline = [...this.recentTimeline, this.currentUnderstanding].slice(-8);
          this.onStreamObservation?.(this.currentUnderstanding, frames, {
            eventType,
            source: this.source,
            latencyMs: this.latencyMs,
            backend: backendName,
            phase: parsed.phase,
            thought: this.currentThought,
            isSilent: false,
            motionScore: this.latestMotionScore,
          });
        } else if (parsed.thought) {
          this.currentUnderstanding = parsed.isSilent ? `[Silent] ${parsed.thought}` : parsed.thought;
          this.onStreamObservation?.(parsed.thought, frames, {
            eventType,
            source: this.source,
            latencyMs: this.latencyMs,
            backend: backendName,
            phase: parsed.phase,
            thought: this.currentThought,
            isSilent: parsed.isSilent,
            motionScore: this.latestMotionScore,
          });
        }
        return cleaned || null;
      }

      const cleaned = finalRawText.trim().replace(/^["']|["']$/g, '').slice(0, 240);
      this.thinkPhase = cleaned ? 'speak' : 'watch';
      this.isSilent = false;
      if (cleaned) {
        this.currentUnderstanding = cleaned;
        this.recentTimeline = [...this.recentTimeline, cleaned].slice(-8);
        this.onStreamObservation?.(cleaned, frames, {
          eventType,
          source: this.source,
          latencyMs: this.latencyMs,
          backend: backendName,
          phase: 'speak',
          thought: '',
          isSilent: false,
          motionScore: this.latestMotionScore,
        });
      }
      return cleaned || null;
    } catch (err) {
      if (this.streamAbort?.signal.aborted) return null;
      const msg = err instanceof Error ? err.message : 'Streaming VLM unavailable';
      this.activeBackend = 'VLM Paused';
      this.gpuVlmDetail = msg.slice(0, 140);
      this.streamBackoffUntil = performance.now() + 14_000;
      return null;
    } finally {
      this.isStreamingTokens = false;
      this.streamInferBusy = false;
      this.streamAbort = null;
      this.emitTelemetry(0, 'idle');
    }
  }

  private sampleTick(): void {
    let drawSource: CanvasImageSource | null = null;
    let srcW = 0;
    let srcH = 0;

    if (this.source === 'yuki_eyes' && this.sourceCanvas) {
      if (this.sourceCanvas.width === 0 || this.sourceCanvas.height === 0) return;
      drawSource = this.sourceCanvas;
      srcW = this.sourceCanvas.width;
      srcH = this.sourceCanvas.height;
    } else if (this.videoEl && this.videoEl.readyState >= 2 && this.videoEl.videoWidth > 0) {
      drawSource = this.videoEl;
      srcW = this.videoEl.videoWidth;
      srcH = this.videoEl.videoHeight;
    } else {
      return;
    }

    // The captured iPad screen-share track has been verified to arrive 180° inverted.
    // Correct the captured pixels explicitly; do not rely on screen.orientation metadata,
    // which describes the browser/device orientation rather than the display-capture frame.
    const rotateScreen180 = this.source === 'screen';
    const drawOriented = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      ctx.save();
      if (rotateScreen180) {
        ctx.translate(width, height);
        ctx.rotate(Math.PI);
      }
      ctx.drawImage(drawSource!, 0, 0, width, height);
      ctx.restore();
    };

    // 1. Compute fast 64x36 grayscale optical motion delta
    const dCtx = this.diffCanvas.getContext('2d', { willReadFrequently: true });
    let delta = 0;
    if (dCtx) {
      drawOriented(dCtx, 64, 36);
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
    const maxW = this.targetFps >= 6 ? 480 : 600;
    const scale = Math.min(1, maxW / srcW);
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));
    if (this.captureCanvas.width !== w || this.captureCanvas.height !== h) {
      this.captureCanvas.width = w;
      this.captureCanvas.height = h;
    }
    const cCtx = this.captureCanvas.getContext('2d');
    if (!cCtx) return;
    drawOriented(cCtx, w, h);
    const dataUrl = this.captureCanvas.toDataURL('image/jpeg', 0.65);
    const base64 = dataUrl.split(',')[1];
    if (!base64) return;

    const now = performance.now();
    this.latestMotionScore = Math.min(1, delta * 4);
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

    // 3. Stream raw 8 FPS frames directly to dedicated GPU StreamingVLM server if connected
    const hasGpuVlm = this.vlmWs?.readyState === WebSocket.OPEN;
    if (hasGpuVlm && this.vlmWs) {
      this.vlmWs.send(
        JSON.stringify({
          type: 'frame',
          source: this.source,
          ts: Date.now(),
          delta: Number(delta.toFixed(4)),
          mimeType: 'image/jpeg',
          data: base64,
        }),
      );
    }

    // High-resolution screen understanding is event-driven: send the first frame,
    // meaningful visual changes, and a slow heartbeat. This avoids repeatedly paying
    // for near-identical screenshots while retaining a fresh view if the screen is idle.
    // Route both screen-share and Yuki-eye frames into dedicated image understanding.
    // The previous screen-only condition silently prevented Yuki-eye frames from
    // ever invoking onVisionFrame, even though they entered the rolling VLM buffer.
    const visualAnalysisDue =
      (this.source === 'screen' || this.source === 'yuki_eyes') &&
      Boolean(this.onVisionFrame) &&
      (
        this.lastVisionFrameAt === 0 ||
        (delta >= 0.018 && now - this.lastVisionFrameAt >= (this.source === 'yuki_eyes' ? 60_000 : 8000)) ||
        now - this.lastVisionFrameAt >= (this.source === 'yuki_eyes' ? 60_000 : 20_000)
      );
    if (visualAnalysisDue) {
      this.lastVisionFrameAt = now;
      const visionMaxW = Math.min(1600, Math.max(1, srcW));
      const visionScale = Math.min(1, visionMaxW / srcW);
      const visionW = Math.max(1, Math.round(srcW * visionScale));
      const visionH = Math.max(1, Math.round(srcH * visionScale));
      if (this.visionCanvas.width !== visionW || this.visionCanvas.height !== visionH) {
        this.visionCanvas.width = visionW;
        this.visionCanvas.height = visionH;
      }
      const visionCtx = this.visionCanvas.getContext('2d');
      if (visionCtx) {
        drawOriented(visionCtx, visionW, visionH);
        const visionDataUrl = this.visionCanvas.toDataURL('image/jpeg', 0.84);
        const visionBase64 = visionDataUrl.split(',')[1];
        if (visionBase64) {
          console.info('[Animate visual capture] frame queued for Yuki', {
            source: this.source,
            width: visionW,
            height: visionH,
            motionDelta: Number(delta.toFixed(4)),
            heartbeat: delta < 0.018,
            imageChars: visionBase64.length,
          });
          this.onVisionFrame?.(visionBase64);
        }
      }
    }

    // 4. Stream paced 1.5 FPS frames into Gemini Live voice/video WebSocket if live
    if (this.onLiveFrame && now - this.lastLiveFrameAt >= 660) {
      this.lastLiveFrameAt = now;
      this.onLiveFrame(base64);
    }

    // 5. Classify temporal visual event
    let eventType: VisualEventType = 'idle';
    if (delta >= 0.14) eventType = 'scene_cut';
    else if (delta >= 0.06) eventType = 'motion_burst';
    else if (delta >= 0.018) eventType = 'steady_motion';

    // 6. Continuous Real-Time Streaming VLM Inference Loop (token-by-token!)
    // Screen streams favor stable, change-driven inference over rapid repeated calls.
    // The rolling frame buffer still preserves temporal context between these passes.
    const interval = this.source === 'screen'
      ? Math.max(6000, this.vlmConfig.streamIntervalMs)
      : Math.max(1800, this.vlmConfig.streamIntervalMs);
    const fastTrigger = (eventType === 'scene_cut' || eventType === 'motion_burst') &&
      now - this.lastStreamInferAt >= (this.source === 'screen' ? 3500 : 1400);
    const periodicTrigger = now - this.lastStreamInferAt >= interval;
    if (
      !hasGpuVlm &&
      this.vlmConfig.continuousStream &&
      !this.streamInferBusy &&
      now >= this.streamBackoffUntil &&
      this.ringBuffer.length >= 2 &&
      (fastTrigger || periodicTrigger)
    ) {
      void this.runStreamingVlmPass(eventType);
    }

    // 7. Major visual change event hook (for Zohar/Yuki vocal/chat auto-reaction)
    if (
      !hasGpuVlm &&
      this.source !== 'screen' &&
      this.autoReactEnabled &&
      (eventType === 'scene_cut' || eventType === 'motion_burst') &&
      this.ringBuffer.length >= 3 &&
      now - this.lastEventTriggerAt >= 12000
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
      // Report measured frames only. Never substitute configured target FPS for missing captures.
      actualFps: this.source === 'none' ? 0 : this.actualFps,
      bufferDepth: this.ringBuffer.length,
      motionScore: Math.min(1, motionScore * 4),
      eventType,
      gpuVlmState: this.gpuVlmState,
      gpuVlmDetail: this.gpuVlmDetail,
      activeBackend: this.source === 'none' ? 'Standby' : this.activeBackend,
      isStreamingTokens: this.isStreamingTokens,
      latencyMs: this.latencyMs,
      currentUnderstanding: this.currentUnderstanding,
      thinkStreamActive: this.vlmConfig.thinkStreamMode || this.gpuVlmState === 'streaming',
      thinkPhase: this.source === 'none' ? 'standby' : this.thinkPhase,
      currentThought: this.currentThought,
      isSilent: this.isSilent,
      rcsmCount: this.rcsmTraces.length,
      chunkIdx: this.chunkIdx,
      kvCacheTokens: this.kvCacheTokens,
      windowUsed: this.windowUsed,
      windowMax: this.windowMax,
    });
  }

  stopMedia(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.streamAbort?.abort();
    this.streamAbort = null;
    this.streamInferBusy = false;
    this.isStreamingTokens = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.sourceCanvas = null;
    this.ringBuffer = [];
    this.prevLuma = null;
    this.source = 'none';
    this.actualFps = 0;
    this.activeBackend = 'Standby';
    this.thinkPhase = 'standby';
    this.currentThought = '';
    this.isSilent = false;
    this.currentUnderstanding = INITIAL_VISION_TELEMETRY.currentUnderstanding;
    this.emitTelemetry(0, 'idle');
  }

  dispose(): void {
    this.stopMedia();
    this.disconnectGpuVlm();
  }
}
