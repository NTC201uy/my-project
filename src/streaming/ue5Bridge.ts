// Unreal Engine 5 Pixel Streaming WebRTC Client Bridge
export type Ue5StreamState = 'disconnected' | 'connecting' | 'streaming' | 'error';

export class UE5PixelStreamClient {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private cb: {
    onStateChange: (state: Ue5StreamState, detail?: string) => void;
    onRemoteStream: (stream: MediaStream | null) => void;
  };

  constructor(cb: {
    onStateChange: (state: Ue5StreamState, detail?: string) => void;
    onRemoteStream: (stream: MediaStream | null) => void;
  }) {
    this.cb = cb;
  }

  connect(signallingUrl: string): void {
    this.disconnect();
    const url = signallingUrl.trim();
    if (!/^wss?:\/\//i.test(url)) {
      this.cb.onStateChange('error', 'Enter a valid ws:// or wss:// UE5 signalling URL.');
      return;
    }
    this.cb.onStateChange('connecting', 'Connecting to UE5 Pixel Streaming…');
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onmessage = (e) => void this.handleMessage(String(e.data));
      ws.onerror = () => this.cb.onStateChange('error', 'Could not reach UE5 Pixel Streaming server.');
      ws.onclose = () => {
        this.cleanupPeer();
        this.cb.onStateChange('disconnected', '');
      };
    } catch (err) {
      this.cb.onStateChange('error', err instanceof Error ? err.message : 'WebSocket failed.');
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
      this.initPeer(
        (msg.peerConnectionOptions ?? {
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
        }) as RTCConfiguration,
      );
      return;
    }
    if (msg.type === 'offer' && typeof msg.sdp === 'string') {
      if (!this.pc) this.initPeer({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      await this.pc!.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      const ans = await this.pc!.createAnswer();
      await this.pc!.setLocalDescription(ans);
      this.ws?.send(JSON.stringify({ type: 'answer', sdp: ans.sdp }));
      return;
    }
    if (msg.type === 'iceCandidate' && msg.candidate && this.pc) {
      await this.pc.addIceCandidate(msg.candidate as RTCIceCandidateInit).catch(() => undefined);
    }
  }

  private initPeer(cfg: RTCConfiguration): void {
    this.cleanupPeer();
    const pc = new RTCPeerConnection(cfg);
    this.pc = pc;
    pc.ontrack = (e) => {
      if (e.streams[0]) {
        this.cb.onRemoteStream(e.streams[0]);
        this.cb.onStateChange('streaming', 'UE5 Cloud GPU Stream Active');
      }
    };
    pc.ondatachannel = (e) => {
      this.dc = e.channel;
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) this.ws?.send(JSON.stringify({ type: 'iceCandidate', candidate: e.candidate }));
    };
  }

  sendUiInteraction(payload: Record<string, unknown>): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    const json = JSON.stringify(payload);
    const buf = new ArrayBuffer(1 + 2 + json.length * 2);
    const view = new DataView(buf);
    view.setUint8(0, 50);
    view.setUint16(1, json.length * 2, true);
    for (let i = 0; i < json.length; i += 1) view.setUint16(3 + i * 2, json.charCodeAt(i), true);
    this.dc.send(buf);
  }

  private cleanupPeer(): void {
    this.dc?.close();
    this.dc = null;
    this.pc?.close();
    this.pc = null;
    this.cb.onRemoteStream(null);
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.cleanupPeer();
    this.cb.onStateChange('disconnected', '');
  }
}
