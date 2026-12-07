// Bidirectional Gemini Live API WebSocket session for Zohar (Animate's live audio + video mind).
// Also registers Yuki's external MCP tools so Zohar can call Yuki LIVE during voice/video sessions!

import {
  GoogleGenAI,
  Modality,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import { buildZoharSystemPrompt, DEFAULT_LIVE_MODEL } from '../../shared/zoharPersona';
import type { MCPTool } from '../mcp/yukiMcpBridge';

export type LiveState = 'disconnected' | 'connecting' | 'live' | 'error';

export interface LiveVoiceCallbacks {
  onStateChange: (state: LiveState, detail?: string) => void;
  onAudioChunk: (base64Pcm24k: string) => void;
  onInterrupted: () => void;
  onUserTranscript: (text: string, final: boolean) => void;
  onZoharTranscript: (text: string, final: boolean) => void;
  onTurnComplete: () => void;
  onMcpToolCall: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export class ZoharLiveSession {
  private session: Session | null = null;
  private cb: LiveVoiceCallbacks;
  private userBuf = '';
  private zoharBuf = '';
  private live = false;

  constructor(cb: LiveVoiceCallbacks) {
    this.cb = cb;
  }

  isLive(): boolean {
    return this.live && this.session !== null;
  }

  async connect(params: {
    apiKey: string;
    isEphemeralToken?: boolean;
    model?: string;
    memory: string[];
    activeUpgrades: string[];
    yukiConnected: boolean;
    yukiName?: string;
    yukiTools: MCPTool[];
    proactiveAudio?: boolean;
    localTime?: string;
  }): Promise<void> {
    this.disconnect();
    this.cb.onStateChange('connecting', 'Opening Gemini Live audio+video channel…');

    const model = params.model?.trim() || DEFAULT_LIVE_MODEL;
    const ai = new GoogleGenAI({
      apiKey: params.apiKey.trim(),
      httpOptions: { apiVersion: params.isEphemeralToken ? 'v1alpha' : 'v1beta' },
    });

    const functionDeclarations: FunctionDeclaration[] = params.yukiTools.map((t) => ({
      name: t.name,
      description: t.description || `Yuki MCP tool: ${t.name}`,
      ...(t.inputSchema ? { parametersJsonSchema: t.inputSchema } : {}),
    }));

    const systemInstruction = buildZoharSystemPrompt({
      memory: params.memory,
      activeUpgrades: params.activeUpgrades,
      yukiConnected: params.yukiConnected,
      yukiName: params.yukiName,
      yukiMcpTools: params.yukiTools.map((t) => t.name),
      localTime: params.localTime,
    });

    try {
      this.session = await ai.live.connect({
        model,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Fenrir' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: { slidingWindow: {} },
          ...(params.proactiveAudio ? { proactivity: { proactiveAudio: true } } : {}),
          ...(functionDeclarations.length > 0 ? { tools: [{ functionDeclarations }] } : {}),
        },
        callbacks: {
          onopen: () => {
            this.live = true;
            this.cb.onStateChange('live', 'Gemini Live audio + video active');
          },
          onmessage: (msg) => void this.handleMessage(msg),
          onerror: (ev) => {
            this.live = false;
            const detail =
              ev && 'message' in ev && typeof ev.message === 'string'
                ? ev.message
                : 'Gemini Live WebSocket error';
            this.cb.onStateChange('error', detail);
          },
          onclose: (ev) => {
            this.live = false;
            this.session = null;
            this.cb.onStateChange('disconnected', ev?.reason ? `Closed: ${ev.reason}` : '');
          },
        },
      });
    } catch (err) {
      this.live = false;
      this.session = null;
      this.cb.onStateChange('error', err instanceof Error ? err.message : 'Live connect failed.');
      throw err;
    }
  }

  private async handleMessage(msg: LiveServerMessage): Promise<void> {
    const sc = msg.serverContent;
    if (sc?.interrupted) {
      this.cb.onInterrupted();
      if (this.zoharBuf.trim()) {
        this.cb.onZoharTranscript(this.zoharBuf.trim(), true);
        this.zoharBuf = '';
      }
    }
    if (sc?.inputTranscription?.text) {
      this.userBuf += sc.inputTranscription.text;
      this.cb.onUserTranscript(this.userBuf.trim(), false);
    }
    if (sc?.outputTranscription?.text) {
      this.zoharBuf += sc.outputTranscription.text;
      this.cb.onZoharTranscript(this.zoharBuf.trim(), false);
    }
    if (sc?.modelTurn?.parts) {
      if (this.userBuf.trim()) {
        this.cb.onUserTranscript(this.userBuf.trim(), true);
        this.userBuf = '';
      }
      for (const p of sc.modelTurn.parts) {
        if (p.inlineData?.data && p.inlineData.mimeType?.startsWith('audio/pcm')) {
          this.cb.onAudioChunk(p.inlineData.data);
        } else if (p.text && !sc.outputTranscription?.text) {
          this.zoharBuf += p.text;
          this.cb.onZoharTranscript(this.zoharBuf.trim(), false);
        }
      }
    }
    if (sc?.turnComplete) {
      if (this.userBuf.trim()) {
        this.cb.onUserTranscript(this.userBuf.trim(), true);
        this.userBuf = '';
      }
      if (this.zoharBuf.trim()) {
        this.cb.onZoharTranscript(this.zoharBuf.trim(), true);
        this.zoharBuf = '';
      }
      this.cb.onTurnComplete();
    }
    if (msg.toolCall?.functionCalls?.length) {
      const responses = [];
      for (const call of msg.toolCall.functionCalls) {
        try {
          const res = await this.cb.onMcpToolCall(
            call.name ?? 'tool',
            (call.args ?? {}) as Record<string, unknown>,
          );
          responses.push({ id: call.id, name: call.name, response: res });
        } catch (err) {
          responses.push({
            id: call.id,
            name: call.name,
            response: { error: err instanceof Error ? err.message : 'MCP call failed' },
          });
        }
      }
      this.session?.sendToolResponse({ functionResponses: responses });
    }
  }

  sendAudio(base64Pcm16k: string): void {
    if (!this.isLive()) return;
    this.session?.sendRealtimeInput({ audio: { data: base64Pcm16k, mimeType: 'audio/pcm;rate=16000' } });
  }

  sendAudioEnd(): void {
    if (!this.isLive()) return;
    this.session?.sendRealtimeInput({ audioStreamEnd: true });
  }

  sendVideoFrame(base64Jpeg: string): void {
    if (!this.isLive()) return;
    this.session?.sendRealtimeInput({ video: { data: base64Jpeg, mimeType: 'image/jpeg' } });
  }

  sendText(text: string): void {
    if (!this.isLive()) return;
    this.session?.sendClientContent({
      turns: [{ role: 'user', parts: [{ text }] }],
      turnComplete: true,
    });
  }

  injectContext(note: string, triggerReply = false): void {
    if (!this.isLive()) return;
    this.session?.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: note }] }],
      turnComplete: triggerReply,
    });
  }

  disconnect(): void {
    this.live = false;
    this.userBuf = '';
    this.zoharBuf = '';
    if (this.session) {
      try {
        this.session.close();
      } catch {
        // ignore
      }
      this.session = null;
    }
  }
}
