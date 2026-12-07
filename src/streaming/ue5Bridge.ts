// Unreal Engine 5 Pixel Streaming WebRTC Client Bridge
// Connects Animate to a remote GPU server running Unreal Engine 5 Pixel Streaming,
// receiving PS5-class rendered video over WebRTC while keeping Animate's Gemini Live,
// Zohar, External MCP Visitor, and HUD running seamlessly on top!

export type Ue5StreamState = 'disconnected' | 'connecting' | 'streaming' | 'error';

export interface Ue5BridgeCallbacks {
  onStateChange: (state: Ue5StreamState, detail?: string) => void;
  onRemoteStream: (stream: MediaStream | null) => void;
}

export class UE5PixelStreamClient {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private callbacks: Ue5BridgeCallbacks;

  constructor(callbacks: Ue5BridgeCallbacks) {
    this.callbacks = callbacks;
  }

  connect(signallingUrl: string): void {
    this.disconnect();
    const url = signallingUrl.trim();
    if (!/^wss?:\/\//i.test(url)) {
      this.callbacks.onStateChange('error', 'Enter a valid ws:// or wss:// UE5 signalling URL.');
      return;
    }

    this.callbacks.onStateChange('connecting', 'Connecting to UE5 Pixel Streaming signalling server…');

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.callbacks.onStateChange('connecting', 'Signalling open · awaiting UE5 offer…');
      };

      ws.onmessage = (event) => {
        void this.handleMessage(String(event.data));
      };

      ws.onerror = () => {
        this.callbacks.onStateChange(
          'error',
          'Could not reach UE5 Pixel Streaming server. Verify URL and wss:// TLS.',
        );
      };

      ws.onclose = () => {
        this.cleanupPeer();
        this.callbacks.onStateChange('disconnected', 'UE5 stream closed.');
      };
    } catch (err) {
      this.callbacks.onStateChange(
        'error',
        err instanceof Error ? err.message : 'Failed to open WebSocket to UE5 server.',
      );
    }
  }

  private async handleMessage(raw: string): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'config') {
      const peerOptions = (msg.peerConnectionOptions ?? {
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      }) as RTCConfiguration;
      this.initPeer(peerOptions);
      return;
    }

    if (msg.type === 'offer' && typeof msg.sdp === 'string') {
      if (!this.pc) {
        this.initPeer({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      }
      const pc = this.pc!;
      await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.ws?.send(JSON.stringify({ type: 'answer', sdp: answer.sdp }));
      return;
    }

    if (msg.type === 'iceCandidate' && msg.candidate && this.pc) {
      try {
        await this.pc.addIceCandidate(msg.candidate as RTCIceCandidateInit);
      } catch {
        // ignore stale candidate
      }
    }
  }

  private initPeer(config: RTCConfiguration): void {
    this.cleanupPeer();
    const pc = new RTCPeerConnection(config);
    this.pc = pc;

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream) {
        this.callbacks.onRemoteStream(stream);
        this.callbacks.onStateChange('streaming', 'UE5 Cloud GPU Stream Active');
      }
    };

    pc.ondatachannel = (event) => {
      this.dc = event.channel;
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.ws?.send(JSON.stringify({ type: 'iceCandidate', candidate: event.candidate }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        this.callbacks.onStateChange('error', `WebRTC peer ${pc.connectionState}`);
      }
    };
  }

  /**
   * Sends an Animate UI/AI interaction payload into Unreal Engine 5 Blueprints
   * via standard UE5 Pixel Streaming UIInteraction message type (50).
   */
  sendUiInteraction(payload: Record<string, unknown>): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    const json = JSON.stringify(payload);
    // Standard UE5 Pixel Streaming MessageType.UIInteraction = 50 + UTF-16LE string
    const buf = new ArrayBuffer(1 + 2 + json.length * 2);
    const view = new DataView(buf);
    view.setUint8(0, 50);
    view.setUint16(1, json.length * 2, true);
    for (let i = 0; i < json.length; i += 1) {
      view.setUint16(3 + i * 2, json.charCodeAt(i), true);
    }
    this.dc.send(buf);
  }

  private cleanupPeer(): void {
    this.dc?.close();
    this.dc = null;
    this.pc?.close();
    this.pc = null;
    this.callbacks.onRemoteStream(null);
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.cleanupPeer();
    this.callbacks.onStateChange('disconnected', '');
  }
}
