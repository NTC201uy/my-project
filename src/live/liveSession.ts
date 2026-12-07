// Real-time Gemini Live bidirectional WebSocket controller.
// Streams continuous audio + continuous video frames + MCP tool calls.

import {
  GoogleGenAI,
  Modality,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import { buildLiveSystemInstruction, DEFAULT_LIVE_MODEL, ENTITIES } from '../../shared/entities';
import type { MCPTool } from '../mcp/mcpClient';

export type LiveConnectionState = 'disconnected' | 'connecting' | 'live' | 'error';

export interface LiveSessionCallbacks {
  onStateChange: (state: LiveConnectionState, detail?: string) => void;
  onAudioChunk: (base64Pcm24k: string) => void;
  onInterrupted: () => void;
  onUserTranscript: (text: string, final: boolean) => void;
  onYukiTranscript: (text: string, final: boolean) => void;
  onTurnComplete: () => void;
  onToolCall: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export interface LiveConnectOptions {
  apiKey: string;
  isEphemeralToken?: boolean;
  model?: string;
  memory: string[];
  mcpTools: MCPTool[];
  proactiveAudio?: boolean;
  localTime?: string;
}

export class YukiLiveSession {
  private session: Session | null = null;
  private callbacks: LiveSessionCallbacks;
  private userBuffer = '';
  private yukiBuffer = '';
  private connected = false;

  constructor(callbacks: LiveSessionCallbacks) {
    this.callbacks = callbacks;
  }

  isLive(): boolean {
    return this.connected && this.session !== null;
  }

  async connect(options: LiveConnectOptions): Promise<void> {
    this.disconnect();
    this.callbacks.onStateChange('connecting', 'Opening live link to Yuki…');

    const model = options.model?.trim() || DEFAULT_LIVE_MODEL;
    const apiVersion = options.isEphemeralToken ? 'v1alpha' : 'v1beta';

    const ai = new GoogleGenAI({
      apiKey: options.apiKey.trim(),
      httpOptions: { apiVersion },
    });

    const functionDeclarations: FunctionDeclaration[] = options.mcpTools.map((tool) => ({
      name: tool.name,
      description: tool.description || `MCP tool ${tool.name}`,
      ...(tool.inputSchema ? { parametersJsonSchema: tool.inputSchema } : {}),
    }));

    const systemInstruction = buildLiveSystemInstruction({
      memory: options.memory,
      mcpToolNames: options.mcpTools.map((t) => t.name),
      localTime: options.localTime,
    });

    try {
      this.session = await ai.live.connect({
        model,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction,
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: ENTITIES.yuki.voiceName,
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: {
            slidingWindow: {},
          },
          ...(options.proactiveAudio ? { proactivity: { proactiveAudio: true } } : {}),
          ...(functionDeclarations.length > 0 ? { tools: [{ functionDeclarations }] } : {}),
        },
        callbacks: {
          onopen: () => {
            this.connected = true;
            this.callbacks.onStateChange('live', 'Connected to Gemini Live');
          },
          onmessage: (msg) => {
            void this.handleServerMessage(msg);
          },
          onerror: (event) => {
            const detail =
              event && 'message' in event && typeof event.message === 'string'
                ? event.message
                : 'Live WebSocket connection error.';
            this.connected = false;
            this.callbacks.onStateChange('error', detail);
          },
          onclose: (event) => {
            this.connected = false;
            this.session = null;
            const reason = event?.reason ? `Closed: ${event.reason}` : 'Live session ended';
            this.callbacks.onStateChange('disconnected', reason);
          },
        },
      });
    } catch (err) {
      this.connected = false;
      this.session = null;
      const detail = err instanceof Error ? err.message : 'Failed to connect to Gemini Live.';
      this.callbacks.onStateChange('error', detail);
      throw err;
    }
  }

  private async handleServerMessage(msg: LiveServerMessage): Promise<void> {
    const sc = msg.serverContent;

    if (sc?.interrupted) {
      this.callbacks.onInterrupted();
      if (this.yukiBuffer.trim()) {
        this.callbacks.onYukiTranscript(this.yukiBuffer.trim(), true);
        this.yukiBuffer = '';
      }
    }

    if (sc?.inputTranscription?.text) {
      this.userBuffer += sc.inputTranscription.text;
      this.callbacks.onUserTranscript(this.userBuffer.trim(), false);
    }

    if (sc?.outputTranscription?.text) {
      this.yukiBuffer += sc.outputTranscription.text;
      this.callbacks.onYukiTranscript(this.yukiBuffer.trim(), false);
    }

    if (sc?.modelTurn?.parts) {
      // Flush finalized user speech as soon as Yuki starts answering.
      if (this.userBuffer.trim()) {
        this.callbacks.onUserTranscript(this.userBuffer.trim(), true);
        this.userBuffer = '';
      }

      for (const part of sc.modelTurn.parts) {
        if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm')) {
          this.callbacks.onAudioChunk(part.inlineData.data);
        } else if (part.text && !sc.outputTranscription?.text) {
          this.yukiBuffer += part.text;
          this.callbacks.onYukiTranscript(this.yukiBuffer.trim(), false);
        }
      }
    }

    if (sc?.turnComplete) {
      if (this.userBuffer.trim()) {
        this.callbacks.onUserTranscript(this.userBuffer.trim(), true);
        this.userBuffer = '';
      }
      if (this.yukiBuffer.trim()) {
        this.callbacks.onYukiTranscript(this.yukiBuffer.trim(), true);
        this.yukiBuffer = '';
      }
      this.callbacks.onTurnComplete();
    }

    if (msg.toolCall?.functionCalls && msg.toolCall.functionCalls.length > 0) {
      const responses = [];
      for (const call of msg.toolCall.functionCalls) {
        const name = call.name ?? 'unknown_tool';
        const args = (call.args ?? {}) as Record<string, unknown>;
        try {
          const result = await this.callbacks.onToolCall(name, args);
          responses.push({ id: call.id, name, response: result });
        } catch (err) {
          responses.push({
            id: call.id,
            name,
            response: { error: err instanceof Error ? err.message : 'Tool execution failed' },
          });
        }
      }
      this.session?.sendToolResponse({ functionResponses: responses });
    }
  }

  sendAudio(base64Pcm16k: string): void {
    if (!this.isLive()) return;
    this.session?.sendRealtimeInput({
      audio: { data: base64Pcm16k, mimeType: 'audio/pcm;rate=16000' },
    });
  }

  sendAudioEnd(): void {
    if (!this.isLive()) return;
    this.session?.sendRealtimeInput({ audioStreamEnd: true });
  }

  sendVideoFrame(base64Jpeg: string): void {
    if (!this.isLive()) return;
    this.session?.sendRealtimeInput({
      video: { data: base64Jpeg, mimeType: 'image/jpeg' },
    });
  }

  sendText(text: string): void {
    if (!this.isLive()) return;
    this.session?.sendClientContent({
      turns: [{ role: 'user', parts: [{ text }] }],
      turnComplete: true,
    });
  }

  /** Zohar quietly feeds an upgrade insight into Yuki's live awareness. */
  sendZoharWhisper(whisper: string): void {
    if (!this.isLive()) return;
    this.session?.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: `[Zohar whisper]: ${whisper}` }] }],
      turnComplete: false,
    });
  }

  /** Autonomous impulse: nudge Yuki to speak first in the live session. */
  triggerAutonomousSpeech(contextNote: string): void {
    if (!this.isLive()) return;
    this.session?.sendClientContent({
      turns: [
        {
          role: 'user',
          parts: [
            {
              text: `[Studio impulse — speak first naturally, 1-2 short sentences]: ${contextNote}`,
            },
          ],
        },
      ],
      turnComplete: true,
    });
  }

  disconnect(): void {
    this.connected = false;
    this.userBuffer = '';
    this.yukiBuffer = '';
    if (this.session) {
      try {
        this.session.close();
      } catch {
        // ignore close error
      }
      this.session = null;
    }
  }
}
