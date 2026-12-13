import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ConversationTurn,
  EvolutionProposal,
  WorldAction,
  ZoharAction,
  ZoharRequest,
  ZoharResponse,
} from '../../shared/types';
import { runZoharBrain } from '../../shared/zoharBrain';
import { persistEvolutionToAntigravity } from '../evolution/evolutionEngine';
import { yukiMcp, type YukiMcpStatus } from '../mcp';
import { sendAstraMessage, sendAstraVisionFrame } from '../mcp/astraBridge';
import {
  completeMcpOAuthIfPresent,
  consumeBackendUrlFromQuery,
  isTokenExpiringSoon,
  loadSavedBackendUrl,
  loadSavedOAuthToken,
  normalizeBackendUrl,
  probeBackendHealth,
  refreshMcpOAuthToken,
  resolveApiUrl,
  saveBackendUrl,
  saveOAuthToken,
  startMcpOAuthFlow,
  subscribeToOAuthTokenUpdates,
  YUKI_DEFAULT_MCP_URL,
  type OAuthTokenBundle,
} from '../mcp/mcpOAuth';
import {
  AutonomousHeartbeatWorker,
  requestOsNotifications,
  sendOsNotification,
} from '../newtech/autonomousWorker';
import { EdgePresenceTracker } from '../newtech/edgePresence';
import { semanticMemory, type MemorySearchHit } from '../newtech/semanticMemory';
import { WakeWordEngine } from '../newtech/wakeWordEngine';
import { INITIAL_HW_CAPS, probeNextGenHardware, type HardwareCapabilities } from '../newtech/webgpuAndXr';
import { UE5PixelStreamClient, type Ue5StreamState } from '../streaming/ue5Bridge';
import { LiveAudioPlayer, MicStreamer, spatialAudio } from '../vision/audioPipeline';
import { ZoharLiveSession, type LiveState } from '../vision/liveVoiceSession';
import {
  INITIAL_VISION_TELEMETRY,
  StreamingVlmEngine,
  type VisionTelemetry,
  type VlmBackendMode,
} from '../vision/streamingVlmEngine';
import type { GpuQualityMode } from '../world/GpuEngine';
import type { WeatherTheme } from '../world/pbrAndSky';
import { avatarAutonomy, commandAvatarEmote, commandAvatarGoTo, commandAvatarLookAt, commandAvatarSteer, commandAvatarStop, liveCoords, type LookTarget, type WaypointId } from '../world/physicsAndNav';
import {
  buildYukiPerceptionPrompt,
  describeYukiSpatialSight,
  executeThinkStreamYukiAgency,
  parseAndExecuteYukiAgency,
  resetThinkStreamMotorState,
  type ThinkStreamMotorDecision,
} from '../world/yukiVisionAndAgency';

export interface AnimateMessage extends ConversationTurn {
  id: string;
  createdAt: number;
  live?: boolean;
  twoAi?: boolean;
  provider?: string;
}

export interface AnimateSettings {
  geminiKey: string;
  textModel: string;
  liveModel: string;
  visionFps: number; // 2, 4, or 8 FPS
  streamAutoReact: boolean;
  vlmBackendMode: VlmBackendMode;
  vlmContinuousStream: boolean;
  vlmStreamIntervalMs: number;
  thinkStreamMode: boolean;
  thinkStreamMaxTokens: number;
  vlmEndpointUrl: string;
  vlmApiKey: string;
  vlmModel: string;
  gpuVlmUrl: string;
  yukiMcpUrl: string;
  yukiMcpToken: string;
  yukiMcpName: string;
  yukiMcpTool: string;
  yukiFreeWill: boolean;
  yukiSightLoop: boolean;
  autoConnectYuki: boolean;
  backendUrl: string;
  gpuMode: GpuQualityMode;
  weather: WeatherTheme;
  spatialAudioOn: boolean;
  browserVoice: boolean;
  talkFirst: boolean;
  idleMinutes: number;
  edgeGazeTracking: boolean;
  wakeWordOn: boolean;
  backgroundHeartbeat: boolean;
  ue5SignallingUrl: string;
}

export const DEFAULT_SETTINGS: AnimateSettings = {
  geminiKey: '',
  textModel: '',
  liveModel: '',
  visionFps: 4,
  streamAutoReact: true,
  vlmBackendMode: 'auto',
  vlmContinuousStream: true,
  vlmStreamIntervalMs: 3200,
  thinkStreamMode: true,
  thinkStreamMaxTokens: 24,
  vlmEndpointUrl: '',
  vlmApiKey: '',
  vlmModel: 'CASIA-IVA-Lab/ThinkStream-3B',
  gpuVlmUrl: '',
  yukiMcpUrl: YUKI_DEFAULT_MCP_URL,
  yukiMcpToken: '',
  yukiMcpName: 'Yuki',
  yukiMcpTool: '',
  yukiFreeWill: true,
  yukiSightLoop: true,
  autoConnectYuki: true,
  backendUrl: '',
  gpuMode: 'auto',
  weather: 'storm_meadow',
  spatialAudioOn: false,
  browserVoice: false,
  talkFirst: true,
  idleMinutes: 3,
  edgeGazeTracking: true,
  wakeWordOn: false,
  backgroundHeartbeat: false,
  ue5SignallingUrl: '',
};

const STORE_PREFIX = 'animate.v4.';

function loadKey<T>(k: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(STORE_PREFIX + k);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
      return { ...fallback, ...parsed };
    }
    return parsed;
  } catch {
    return fallback;
  }
}

function useSaved<T>(k: string, fallback: T) {
  const [val, setVal] = useState<T>(() => loadKey(k, fallback));
  useEffect(() => {
    try {
      localStorage.setItem(STORE_PREFIX + k, JSON.stringify(val));
    } catch {
      // ignore quota/private mode
    }
  }, [k, val]);
  return [val, setVal] as const;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

let serverChatOk = true;

async function callZohar(req: ZoharRequest, settings: AnimateSettings): Promise<ZoharResponse> {
  if (settings.geminiKey.trim()) {
    return runZoharBrain(req, { apiKey: settings.geminiKey, model: settings.textModel });
  }
  if (serverChatOk) {
    try {
      const r = await fetch(resolveApiUrl('/api/chat', settings.backendUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      });
      const ct = r.headers.get('content-type') ?? '';
      if (ct.includes('application/json')) {
        const data = (await r.json()) as ZoharResponse & { error?: string };
        if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
        return data;
      }
      serverChatOk = false;
    } catch (err) {
      if (err instanceof TypeError) serverChatOk = false;
      else throw err;
    }
  }
  return runZoharBrain(req, {});
}

export function useAnimateCore() {
  const [settings, setSettings] = useSaved<AnimateSettings>('settings', {
    ...DEFAULT_SETTINGS,
    backendUrl: loadSavedBackendUrl() || loadSavedOAuthToken()?.backendUrl || '',
  });
  // Ensure legacy saved `backendUrl: ""` never shadows a persisted Vercel backend URL from OAuth/query param
  useEffect(() => {
    const recovered = loadSavedBackendUrl() || loadSavedOAuthToken()?.backendUrl || '';
    if (recovered && !settingsRef.current.backendUrl.trim()) {
      setSettings((p) => (p.backendUrl.trim() ? p : { ...p, backendUrl: recovered }));
    }
  }, [setSettings]);
  const [messages, setMessages] = useSaved<AnimateMessage[]>('messages', []);
  const [memory, setMemory] = useSaved<string[]>('memory', []);
  const [proposals, setProposals] = useSaved<EvolutionProposal[]>('proposals', []);

  const [vision, setVision] = useState<VisionTelemetry>(INITIAL_VISION_TELEMETRY);
  const [streamTimeline, setStreamTimeline] = useState<string[]>([]);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [yukiEyesOn, setYukiEyesOn] = useState(false);
  const [yukiEyeCanvas, setYukiEyeCanvas] = useState<HTMLCanvasElement | null>(null);
  const [lastThinkMotor, setLastThinkMotor] = useState<ThinkStreamMotorDecision | null>(null);
  const visionRef = useRef<VisionTelemetry>(INITIAL_VISION_TELEMETRY);
  const lastYukiAutoSightRef = useRef(0);

  const [yukiStatus, setYukiStatus] = useState<YukiMcpStatus>(yukiMcp.getStatus());
  const [liveState, setLiveState] = useState<LiveState>('disconnected');
  const [liveDetail, setLiveDetail] = useState('');
  const [micOn, setMicOn] = useState(false);
  const [liveCaption, setLiveCaption] = useState<{ speaker: 'user' | 'zohar'; text: string } | null>(null);

  const [thinking, setThinking] = useState<'zohar' | 'yuki_mcp' | null>(null);
  const [speaking, setSpeaking] = useState<'zohar' | 'yuki_mcp' | null>(null);
  const [twoAiDialogueActive, setTwoAiDialogueActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [evolutionBanner, setEvolutionBanner] = useState<string | null>(null);

  const [ue5State, setUe5State] = useState<Ue5StreamState>('disconnected');
  const [ue5Detail, setUe5Detail] = useState('');
  const [ue5Stream, setUe5Stream] = useState<MediaStream | null>(null);
  const [vrmUrl, setVrmUrl] = useState<string | null>(null);
  const [vrmName, setVrmName] = useState<string | null>(null);
  const [hwCaps, setHwCaps] = useState<HardwareCapabilities>(INITIAL_HW_CAPS);
  const [wakeStatus, setWakeStatus] = useState('Wake word off');
  const [vectorCount, setVectorCount] = useState(0);
  const [lastRagHits, setLastRagHits] = useState<MemorySearchHit[]>([]);
  const [notifPerm, setNotifPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [backendDetail, setBackendDetail] = useState<string | null>(null);
  const [yukiServerAuth, setYukiServerAuth] = useState(false);
  const [autoConnectingYuki, setAutoConnectingYuki] = useState(false);
  const [oauthBundle, setOauthBundle] = useState<OAuthTokenBundle | null>(() => loadSavedOAuthToken());
  const [oauthFeedback, setOauthFeedback] = useState<string | null>(null);
  const [oauthFeedbackTone, setOauthFeedbackTone] = useState<'info' | 'error'>('info');
  const [oauthAuthUrl, setOauthAuthUrl] = useState<string | null>(null);

  const backendOnlineRef = useRef<boolean | null>(null);
  const backendOAuthRedirectRef = useRef(false);
  const manualDisconnectRef = useRef(false);
  const autoConnectInFlightRef = useRef(false);
  const oauthBootHandledRef = useRef(false);
  const lastAutoAttemptBackendRef = useRef<string | null>(null);

  const settingsRef = useRef(settings);
  const messagesRef = useRef(messages);
  const memoryRef = useRef(memory);
  const proposalsRef = useRef(proposals);
  const timelineRef = useRef(streamTimeline);
  const yukiRef = useRef(yukiStatus);
  const busyRef = useRef(false);
  const twoAiRef = useRef(false);
  const lastActivityRef = useRef(Date.now());
  const lastProactiveInitiationRef = useRef(0);
  const speakTimerRef = useRef<number | null>(null);
  const speechQueueRef = useRef<Array<{ who: 'zohar' | 'yuki_mcp'; text: string }>>([]);
  const speechQueueBusyRef = useRef(false);
  const yukiScreenVisionInFlightRef = useRef(false);
  const lastYukiScreenObservationRef = useRef('');
  const lastAstraActionAtRef = useRef(0);
  const lastLegacyEyeVisionAtRef = useRef(0);
  const astraVisionBackoffUntilRef = useRef(0);

  const vlmRef = useRef<StreamingVlmEngine | null>(null);
  const playerRef = useRef<LiveAudioPlayer | null>(null);
  const micRef = useRef<MicStreamer | null>(null);
  // Keep a short, bounded PCM clip from the existing mic control for Astra audio tests.
  const astraPcmChunksRef = useRef<string[]>([]);
  const liveSessionRef = useRef<ZoharLiveSession | null>(null);
  const ue5Ref = useRef<UE5PixelStreamClient | null>(null);
  const edgeTrackerRef = useRef<EdgePresenceTracker | null>(null);
  const wakeRef = useRef<WakeWordEngine | null>(null);
  const heartbeatRef = useRef<AutonomousHeartbeatWorker | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
    vlmRef.current?.setTargetFps(settings.visionFps);
    vlmRef.current?.setAutoReact(settings.streamAutoReact);
    vlmRef.current?.updateStreamConfig({
      mode: settings.vlmBackendMode,
      continuousStream: settings.vlmContinuousStream,
      streamIntervalMs: settings.vlmStreamIntervalMs,
      thinkStreamMode: settings.thinkStreamMode,
      maxThinkTokens: settings.thinkStreamMaxTokens,
      geminiKey: settings.geminiKey,
      geminiModel: settings.textModel,
      openaiEndpoint: settings.vlmEndpointUrl,
      openaiApiKey: settings.vlmApiKey,
      openaiModel: settings.vlmModel,
      backendUrl: settings.backendUrl,
    });
    spatialAudio.setWeather(settings.weather);
  }, [settings]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    memoryRef.current = memory;
  }, [memory]);
  useEffect(() => {
    proposalsRef.current = proposals;
  }, [proposals]);
  useEffect(() => {
    timelineRef.current = streamTimeline;
  }, [streamTimeline]);
  useEffect(() => {
    yukiRef.current = yukiStatus;
  }, [yukiStatus]);

  // Start Yuki's in-world first-person eye camera automatically when her MCP connection is ready.
  // This renders the 3D sanctuary from her own viewpoint and requests no device screen/camera permission.
  useEffect(() => {
    setYukiEyesOn(yukiStatus.connected);
  }, [yukiStatus.connected]);

  if (!vlmRef.current && typeof window !== 'undefined') vlmRef.current = new StreamingVlmEngine();
  if (!micRef.current && typeof window !== 'undefined') micRef.current = new MicStreamer();
  if (!playerRef.current && typeof window !== 'undefined') {
    playerRef.current = new LiveAudioPlayer((playing) => {
      setSpeaking((prev) => (playing ? 'zohar' : prev === 'zohar' ? null : prev));
    });
  }
  if (!ue5Ref.current && typeof window !== 'undefined') {
    ue5Ref.current = new UE5PixelStreamClient({
      onStateChange: (s, d) => {
        setUe5State(s);
        setUe5Detail(d ?? '');
      },
      onRemoteStream: (s) => setUe5Stream(s),
    });
  }
  if (!edgeTrackerRef.current && typeof window !== 'undefined') edgeTrackerRef.current = new EdgePresenceTracker();
  if (!wakeRef.current && typeof window !== 'undefined') wakeRef.current = new WakeWordEngine();
  if (!heartbeatRef.current && typeof window !== 'undefined') heartbeatRef.current = new AutonomousHeartbeatWorker();

  const pushMsg = useCallback(
    (
      role: AnimateMessage['role'],
      content: string,
      opts?: { speakerName?: string; live?: boolean; twoAi?: boolean; provider?: string },
    ) => {
      const m: AnimateMessage = {
        id: makeId(role),
        role,
        content,
        speakerName: opts?.speakerName,
        createdAt: Date.now(),
        live: opts?.live,
        twoAi: opts?.twoAi,
        provider: opts?.provider,
      };
      messagesRef.current = [...messagesRef.current, m].slice(-200);
      setMessages(messagesRef.current);
      return m;
    },
    [setMessages],
  );

  const activeUpgradesList = useCallback(
    () => proposalsRef.current.filter((p) => p.appliedLive).map((p) => `${p.title}: ${p.detail}`),
    [],
  );

  const applyWorldAction = useCallback(
    (act?: WorldAction) => {
      if (!act) return;
      if (act.goTo && yukiRef.current.connected) commandAvatarGoTo(act.goTo);
      if (act.emote && yukiRef.current.connected) commandAvatarEmote(act.emote);
      if (act.weather) setSettings((prev) => ({ ...prev, weather: act.weather! }));
      ue5Ref.current?.sendUiInteraction({ type: 'world_action', ...act });
    },
    [setSettings],
  );

  const animateVoice = useCallback((who: 'zohar' | 'yuki_mcp', text: string) => {
    if (settingsRef.current.browserVoice && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      // Browser speech synthesis queues utterances; never cancel the active speaker.
      const u = new SpeechSynthesisUtterance(text);
      u.pitch = who === 'yuki_mcp' ? 1.25 : 0.85;
      u.rate = who === 'yuki_mcp' ? 1.05 : 0.96;
      u.onstart = () => {
        setSpeaking(who);
        ue5Ref.current?.sendUiInteraction({ type: 'speech', who, text, speaking: true });
      };
      u.onend = () => setSpeaking((current) => (current === who ? null : current));
      u.onerror = () => setSpeaking((current) => (current === who ? null : current));
      window.speechSynthesis.speak(u);
      return;
    }

    // UE5 has no playback-complete acknowledgement, so serialize speech events
    // using a conservative duration estimate instead of overwriting the active line.
    speechQueueRef.current.push({ who, text });
    if (speechQueueBusyRef.current) return;

    const playNext = () => {
      const next = speechQueueRef.current.shift();
      if (!next) {
        speechQueueBusyRef.current = false;
        speakTimerRef.current = null;
        setSpeaking(null);
        return;
      }
      speechQueueBusyRef.current = true;
      setSpeaking(next.who);
      ue5Ref.current?.sendUiInteraction({ type: 'speech', who: next.who, text: next.text, speaking: true });
      speakTimerRef.current = window.setTimeout(
        playNext,
        Math.min(15_000, 1_200 + next.text.length * 55),
      );
    };
    playNext();
  }, []);

  const askYukiViaMcpRef = useRef<((prompt: string) => Promise<string | undefined>) | null>(null);
  const inboundSessionReadyRef = useRef(false);
  // Keep the entire inbound turn (poll → Zohar → Yuki MCP reply) single-flight.
  // A second poll must never start another AI turn while the previous one is active.
  const inboundPollInFlightRef = useRef(false);
  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      // All Zohar work shares busyRef. Never let a queued Yuki message start
      // a competing generation while chat, vision, heartbeat, or dialogue runs.
      if (stopped || inboundPollInFlightRef.current || busyRef.current || twoAiRef.current) return;
      inboundPollInFlightRef.current = true;
      busyRef.current = true;
      try {
        const base = resolveApiUrl('/api/yuki-inbound', settings.backendUrl);
        if (!oauthBundle?.accessToken || !yukiStatus.connected) return;
        if (!inboundSessionReadyRef.current) {
          const sessionReady = await fetch(base + '/session', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              mcpUrl: oauthBundle.mcpUrl || settings.yukiMcpUrl,
              accessToken: oauthBundle.accessToken,
            }),
          });
          if (!sessionReady.ok) return;
          inboundSessionReadyRef.current = true;
        }
        const response = await fetch(base, {
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });
        if (response.status === 401) { inboundSessionReadyRef.current = false; return; }
        if (!response.ok) return;
        const data = (await response.json()) as { events?: Array<{ id: string; sequence: number; sender: string; message: string; timestamp: number; conversationId?: string }> };
        for (const event of data.events ?? []) {
          if (!event || typeof event.message !== 'string' || !event.id) continue;
          // Legacy synthetic events are retired without creating another AI turn.
          if (event.sender === 'Zohar') {
            await fetch(base, {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'ack', messageIds: [event.id] }),
            });
            continue;
          }
          pushMsg('yuki_mcp', event.message, {
            speakerName: event.sender || 'Yuki',
            twoAi: true,
            provider: 'Inbound webhook',
          });
          animateVoice('yuki_mcp', event.message);
          try {
            const zRes = await callZohar({
              action: 'talk_to_yuki',
              // pushMsg above already added this inbound event to messagesRef.
              // Keep a wider rolling window without duplicating Yuki's latest turn.
              history: messagesRef.current.slice(-40),
              memory: memoryRef.current,
              activeUpgrades: activeUpgradesList(),
              yukiConnected: true,
              yukiName: event.sender || yukiRef.current.name,
              yukiMcpTools: yukiRef.current.tools.map((tool) => tool.name),
              dialogueTopic: `Shared conversation ${event.conversationId || 'animate-main'} · inbound message ${event.id}`,
              localTime: new Date().toLocaleTimeString(),
            }, settingsRef.current);
            if (zRes.reply) {
              pushMsg('zohar', zRes.reply, { twoAi: true, provider: zRes.provider });
              animateVoice('zohar', zRes.reply);
              const sendReply = askYukiViaMcpRef.current;
              if (!sendReply) throw new Error('Yuki MCP sender is not ready; Zohar reply was not delivered.');
              const deliveredReply = await sendReply(`[Zohar's reply in Animate]: ${zRes.reply}`);
              if (typeof deliveredReply !== 'string' || !deliveredReply.trim()) {
                throw new Error('Yuki MCP accepted no readable reply; delivery needs verification.');
              }
              console.info('[Animate Zohar → Yuki confirmed]', {
                messageId: event.id,
                conversationId: event.conversationId || 'animate-main',
                zoharChars: zRes.reply.length,
                yukiReplyChars: deliveredReply.length,
              });
              const ack = await fetch(base, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'ack', messageIds: [event.id] }),
              });
              if (!ack.ok) {
                throw new Error(`Round-trip completed but inbound acknowledgement failed (HTTP ${ack.status}); it will be retried.`);
              }
            } else {
              throw new Error('Zohar returned no reply; inbound message remains pending for retry.');
            }
          } catch (err) {
            console.warn('[Animate Yuki ↔ Zohar reply]', err);
          }
        }
      } catch {
        // Polling is best-effort while the preview/backend is unavailable.
      } finally {
        busyRef.current = false;
        lastActivityRef.current = Date.now();
        inboundPollInFlightRef.current = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [animateVoice, oauthBundle?.accessToken, oauthBundle?.mcpUrl, pushMsg, settings.backendUrl, settings.yukiMcpUrl, yukiStatus.connected]);

  /** Runs Self-Evolution extraction & writes upgrade log for Antigravity! */
  const runEvolutionCycle = useCallback(async () => {
    try {
      const res = await callZohar(
        {
          action: 'extract_evolution',
          history: messagesRef.current.slice(-24),
          memory: memoryRef.current,
          activeUpgrades: activeUpgradesList(),
          streamTimeline: timelineRef.current,
          yukiConnected: yukiRef.current.connected,
          yukiName: yukiRef.current.name,
        },
        settingsRef.current,
      );
      if (res.memory) {
        setMemory(res.memory);
        // Index every extracted memory into the Semantic Vector RAG IndexedDB store!
        void Promise.all(
          res.memory.map((note) => semanticMemory.upsert(note, settingsRef.current.geminiKey)),
        ).then(async () => {
          const all = await semanticMemory.loadAll();
          setVectorCount(all.length);
        });
      }
      const newProps = res.proposals ?? [];
      if (newProps.length > 0) {
        const merged = [...proposalsRef.current];
        const added: EvolutionProposal[] = [];
        for (const p of newProps) {
          if (!merged.some((e) => e.title.toLowerCase() === p.title.toLowerCase())) {
            merged.push(p);
            added.push(p);
          }
        }
        if (added.length > 0) {
          setProposals(merged.slice(-40));
          setEvolutionBanner(`Self-evolved: ${added[0].title}`);
          window.setTimeout(() => setEvolutionBanner(null), 6500);
          liveSessionRef.current?.injectContext(
            `[Self-Evolution Upgrade Applied]: ${added.map((a) => `${a.title} — ${a.detail}`).join('; ')}`,
            false,
          );
        }
        void persistEvolutionToAntigravity({
          proposals: added.length > 0 ? added : newProps,
          recentDialogue: messagesRef.current.slice(-16),
          streamTimeline: timelineRef.current,
          yukiConnected: yukiRef.current.connected,
          yukiName: yukiRef.current.name,
        });
      }
    } catch (err) {
      console.warn('[Animate Evolution] Skipped:', err);
    }
  }, [activeUpgradesList, setMemory, setProposals]);

  /** Sends a live message (enriched with Yuki's real-time Sight & 3D Body agency!) via her real MCP connector! */
  const askYukiViaMcp = useCallback(
    async (promptForYuki: string): Promise<string | undefined> => {
      if (!yukiRef.current.connected) return undefined;
      setThinking('yuki_mcp');
      // Capture the starting position, dispatch the movement immediately, then read back
      // the live game-loop telemetry before asking Yuki to report what happened.
      const movementStart = { x: liveCoords.yukiPos.x, y: liveCoords.yukiPos.y, z: liveCoords.yukiPos.z };
      const userMovement = parseAndExecuteYukiAgency('', promptForYuki);
      if (userMovement.actionsTaken.length > 0) {
        setEvolutionBanner(`Yuki is moving: ${userMovement.actionsTaken.join(' · ')}`);
        window.setTimeout(() => setEvolutionBanner(null), 4500);
      }
      try {
        const savedMemoryContext = memoryRef.current.slice(-10);
        const memoryPrefix = savedMemoryContext.length > 0
          ? `[Animate long-term memory — relevant background for this conversation]\n${savedMemoryContext.map((note) => `- ${note}`).join('\n')}\n\n`
          : '';
        if (userMovement.actionsTaken.length > 0) {
          // Give the real-time avatar loop a short window to execute the route before
          // sampling its state. This is observation, not an assumption of success.
          await new Promise<void>((resolve) => window.setTimeout(resolve, 2800));
        }
        const movementDelta = Math.hypot(
          liveCoords.yukiPos.x - movementStart.x,
          liveCoords.yukiPos.z - movementStart.z,
        );
        const runtimeFeedback = [
          '[LIVE AVATAR ENGINE TELEMETRY — measured from the 3D frame loop]',
          `Controller connected: ${avatarAutonomy.controllerConnected}. Playable: ${avatarAutonomy.controllerPlayable}. Selected/dragged: ${avatarAutonomy.controllerSelected}.`,
          `Position now: x=${liveCoords.yukiPos.x.toFixed(2)}, y=${liveCoords.yukiPos.y.toFixed(2)}, z=${liveCoords.yukiPos.z.toFixed(2)}. Position at command: x=${movementStart.x.toFixed(2)}, y=${movementStart.y.toFixed(2)}, z=${movementStart.z.toFixed(2)}. Horizontal displacement since command: ${movementDelta.toFixed(2)}m.`,
          `Route waypoints remaining: ${avatarAutonomy.route.length}. Controller moving: ${avatarAutonomy.controllerMoving}. Measured controller speed: ${avatarAutonomy.controllerSpeed.toFixed(2)}m/s. Current intent: ${avatarAutonomy.currentIntent}. Active emote: ${avatarAutonomy.activeEmote}.`,
          'Use these measured values to distinguish command received, route active, movement observed, and arrival. Do not claim arrival solely because a command was sent. If displacement is near zero or the controller is disconnected/selected, report that plainly.',
        ].join('\n');
        const enriched = buildYukiPerceptionPrompt(`${memoryPrefix}${promptForYuki}\n\n${runtimeFeedback}`, {
          weather: settingsRef.current.weather,
          vision: visionRef.current,
          freeWillOn: settingsRef.current.yukiFreeWill,
          streamTimeline: timelineRef.current,
        });
        const latestFrame = vlmRef.current?.getLatestFrame() ?? undefined;
        const rawReply = await yukiMcp.sendToYuki(enriched, { imageBase64: latestFrame });
        if (rawReply) {
          const replyAgency = userMovement.actionsTaken.length > 0
            ? { cleanText: rawReply.trim(), actionsTaken: [] as string[] }
            : parseAndExecuteYukiAgency(rawReply);
          const cleanText = replyAgency.cleanText;
          const actionsTaken = [...userMovement.actionsTaken, ...replyAgency.actionsTaken];
          const display = cleanText || rawReply;
          pushMsg('yuki_mcp', display, {
            speakerName: yukiRef.current.name,
            twoAi: true,
            provider:
              actionsTaken.length > 0
                ? `MCP:${yukiRef.current.talkTool} · ${actionsTaken.join(', ')}`
                : `MCP:${yukiRef.current.talkTool}`,
          });
          if (actionsTaken.length > 0) {
            setEvolutionBanner(`${yukiRef.current.name} moved on her own: ${actionsTaken.join(' · ')}`);
            window.setTimeout(() => setEvolutionBanner(null), 4500);
          }
          animateVoice('yuki_mcp', display);
          return display;
        }
        return undefined;
      } finally {
        setThinking(null);
      }
    },
    [animateVoice, pushMsg],
  );
  askYukiViaMcpRef.current = askYukiViaMcp;

  /** Reacts to a multi-frame temporal burst from the 8 FPS StreamingVLM ring buffer! */
  const reactToStreamBurst = useCallback(
    async (eventLabel: string, explicitFrames?: string[]) => {
      if (busyRef.current) return;
      const frames = explicitFrames ?? vlmRef.current?.getTemporalBurst(5) ?? [];
      if (frames.length === 0) {
        setError('Turn on Camera or Screen Share first to stream frames into the 8 FPS buffer!');
        return;
      }

      busyRef.current = true;
      setThinking('zohar');
      setError(null);

      try {
        const res = await callZohar(
          {
            action: 'perceive_stream',
            history: messagesRef.current.slice(-16),
            memory: memoryRef.current,
            activeUpgrades: activeUpgradesList(),
            visionFrames: frames,
            streamTimeline: timelineRef.current,
            visionEvent: eventLabel,
            yukiConnected: yukiRef.current.connected,
            yukiName: yukiRef.current.name,
            yukiMcpTools: yukiRef.current.tools.map((t) => t.name),
            localTime: new Date().toLocaleTimeString(),
          },
          settingsRef.current,
        );

        if (res.sceneUnderstanding) {
          vlmRef.current?.setUnderstanding(res.sceneUnderstanding);
          setStreamTimeline((prev) => [...prev, res.sceneUnderstanding!].slice(-10));
        }
        if (res.worldAction) applyWorldAction(res.worldAction);
        if (res.reply) {
          pushMsg('zohar', res.reply, { twoAi: yukiRef.current.connected, provider: res.provider });
          animateVoice('zohar', res.reply);
        }

        // If Yuki IS connected through her MCP connector, share what Zohar just saw so BOTH AIs react!
        if (yukiRef.current.connected && (res.sceneUnderstanding || res.reply)) {
          // Send one real captured frame to Yuki's own vision analyzer; never route image bytes through Zohar.
          const frameForYuki = frames[frames.length - 1];
          let yukiVisionText = '';
          if (frameForYuki) {
            try {
              const visionResponse = await fetch(resolveApiUrl('/api/yuki-vision', settingsRef.current.backendUrl), {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  imageBase64: frameForYuki,
                  mimeType: 'image/jpeg',
                  prompt: `Inspect this live shared screen. Event: ${eventLabel}. Describe the actual visible content and readable text; do not rely on another AI's description.`,
                }),
                signal: AbortSignal.timeout(30_000),
              });
              const visionResult = await visionResponse.json() as { ok?: boolean; text?: string; analysis?: { description?: string; visibleText?: string }; error?: string };
              if (visionResponse.ok && visionResult.ok && typeof visionResult.text === 'string') {
                yukiVisionText = visionResult.text;
                console.info('[Animate Yuki frame delivered]', { frameChars: frameForYuki.length, analysisChars: yukiVisionText.length });
              } else {
                console.warn('[Animate Yuki frame unavailable]', { status: visionResponse.status, error: visionResult.error || 'analysis failed' });
              }
            } catch (visionError) {
              console.warn('[Animate Yuki frame unavailable]', visionError instanceof Error ? visionError.message : 'request failed');
            }
          }
          const yukiPrompt = yukiVisionText
            ? `[Live screen-share — your own visual analysis] You directly inspected the latest captured screen frame using your vision system. Your analysis: "${yukiVisionText}". Zohar's separate observation: "${res.sceneUnderstanding || res.reply || ''}". Respond based on what YOU saw, and distinguish anything you cannot verify.`
            : `[Live Stream Event inside Animate] Your direct image inspection was unavailable this time. Zohar observed: "${res.sceneUnderstanding || res.reply}". Tell us what you can infer, and be clear you did not inspect the image yourself.`;
          await askYukiViaMcp(yukiPrompt);
          void runEvolutionCycle();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Stream perception failed.');
      } finally {
        setThinking(null);
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
    },
    [activeUpgradesList, animateVoice, applyWorldAction, askYukiViaMcp, pushMsg, runEvolutionCycle, setMemory],
  );

  // Configure StreamingVLM engine callbacks once
  useEffect(() => {
    const engine = vlmRef.current;
    if (!engine) return;
    engine.setTargetFps(settingsRef.current.visionFps);
    engine.setAutoReact(settingsRef.current.streamAutoReact);

    engine.configure({
      onTelemetry: (t) => {
        visionRef.current = t;
        setVision(t);
      },
      onLiveFrame: (jpeg) => liveSessionRef.current?.sendVideoFrame(jpeg),
      onVisionFrame: (jpeg) => {
        const eyeMode = visionRef.current.source === 'yuki_eyes';
        const controllerContext = eyeMode
          ? [
              '[YUKI EYE-CAMERA BODY TELEMETRY]',
              `Position: x=${liveCoords.yukiPos.x.toFixed(2)}, y=${liveCoords.yukiPos.y.toFixed(2)}, z=${liveCoords.yukiPos.z.toFixed(2)}.`,
              `Facing yaw: ${(liveCoords.yukiYaw + liveCoords.yukiHeadYaw).toFixed(2)} rad; head pitch: ${liveCoords.yukiHeadPitch.toFixed(2)} rad.`,
              `Controller connected: ${avatarAutonomy.controllerConnected}; playable: ${avatarAutonomy.controllerPlayable}; moving: ${avatarAutonomy.controllerMoving}; speed: ${avatarAutonomy.controllerSpeed.toFixed(2)} m/s.`,
              `Route waypoints remaining: ${avatarAutonomy.route.length}; current intent: ${avatarAutonomy.currentIntent}; active emote: ${avatarAutonomy.activeEmote}.`,
              `Autonomous movement enabled: ${settingsRef.current.yukiFreeWill}.`,
              'This telemetry describes Yuki herself and complements, but never overrides, what is visibly present in the image.',
            ].join('\n')
          : '';
        console.info('[Animate Yuki vision] browser callback received frame', { imageChars: jpeg.length, source: visionRef.current.source });
        if (yukiScreenVisionInFlightRef.current) return;
        yukiScreenVisionInFlightRef.current = true;
        void (async () => {
          try {
            if (eyeMode) {
              if (Date.now() < astraVisionBackoffUntilRef.current) return;
              const astra = await sendAstraVisionFrame({
                backendUrl: settingsRef.current.backendUrl,
                imageBase64: jpeg,
                prompt: [
                  'Inspect this exact first-person frame from your own 3D sanctuary.',
                  'Identify visible objects, landmarks, obstacles, approximate direction and distance, and meaningful changes from recent observations.',
                  'Do not hallucinate hidden objects or claim movement has occurred.',
                  'If autonomous movement is enabled, decide whether one safe, useful movement or look action is warranted. Do not act just to appear active. Avoid repeating the current route or a recent action.',
                  'If no action is needed, return a concise factual observation.',
                  'Recent first-person observations:',
                  timelineRef.current.filter((line) => line.startsWith('Live eye update:')).slice(-3).join('\n') || '(first eye frame)',
                ].join('\n'),
                context: controllerContext,
              });

              if (astra) {
                astraVisionBackoffUntilRef.current = 0;
                const now = Date.now();
                let executedAction = '';
                const action = astra.actions[0];
                if (
                  action &&
                  settingsRef.current.yukiFreeWill &&
                  yukiRef.current.connected &&
                  avatarAutonomy.controllerConnected &&
                  !avatarAutonomy.controllerSelected &&
                  now - lastAstraActionAtRef.current >= 6500
                ) {
                  const args = action.arguments;
                  if (action.name === 'navigate_yuki') {
                    const target = args.target;
                    const allowed: WaypointId[] = ['studio', 'computer', 'terrace', 'portal', 'center', 'orb', 'cube', 'prism', 'zohar', 'wander'];
                    if (typeof target === 'string' && allowed.includes(target as WaypointId)) {
                      commandAvatarGoTo(target as WaypointId, { intent: 'Astra visual navigation' });
                      executedAction = `navigate to ${target}`;
                    }
                  } else if (action.name === 'steer_yuki') {
                    const n = (key: string, min: number, max: number) => {
                      const value = typeof args[key] === 'number' ? args[key] as number : 0;
                      return Math.max(min, Math.min(max, value));
                    };
                    commandAvatarSteer({
                      forward: n('forward', -1, 1),
                      strafe: n('strafe', -1, 1),
                      turn: n('turn', -1, 1),
                      sprint: args.sprint === true,
                      durationSec: n('durationSec', 0.25, 2.5),
                      intent: 'Astra visual motor correction',
                    });
                    executedAction = 'short movement correction';
                  } else if (action.name === 'look_yuki') {
                    const target = args.target;
                    const allowed: LookTarget[] = ['auto', 'screen', 'zohar', 'user', 'sky', 'orb', 'cube', 'prism'];
                    if (typeof target === 'string' && allowed.includes(target as LookTarget)) {
                      commandAvatarLookAt(target as LookTarget, 8);
                      executedAction = `look toward ${target}`;
                    }
                  } else if (action.name === 'stop_yuki') {
                    commandAvatarStop('Astra requested a safe stop');
                    executedAction = 'stop movement';
                  }
                  if (executedAction) {
                    lastAstraActionAtRef.current = now;
                    console.info('[Animate Astra action] dispatched', {
                      action: executedAction,
                      position: { x: liveCoords.yukiPos.x, y: liveCoords.yukiPos.y, z: liveCoords.yukiPos.z },
                    });
                  }
                }

                const observation = astra.text || (executedAction ? `Astra issued an action: ${executedAction}.` : '');
                if (observation) {
                  const nextTimeline = [...timelineRef.current, `Live eye update: ${observation.slice(0, 1200)}`].slice(-12);
                  timelineRef.current = nextTimeline;
                  const latestUnderstanding = `Astra first-person observation: ${observation.slice(0, 1200)}`;
                  vlmRef.current?.setUnderstanding(latestUnderstanding);
                  visionRef.current = { ...visionRef.current, currentUnderstanding: latestUnderstanding, activeBackend: astra.model };
                  setVision((previous) => ({ ...previous, currentUnderstanding: latestUnderstanding, activeBackend: astra.model }));
                  setStreamTimeline(nextTimeline);
                  if (
                    yukiRef.current.connected &&
                    settingsRef.current.yukiSightLoop &&
                    !busyRef.current &&
                    !twoAiRef.current &&
                    now - lastYukiAutoSightRef.current >= 22_000
                  ) {
                    lastYukiAutoSightRef.current = now;
                    busyRef.current = true;
                    void askYukiViaMcp(
                      `[Astra first-person sight update]: You have just received a grounded observation from your own eye camera: "${observation.slice(0, 900)}". ${executedAction ? `Astra dispatched this in-world action: ${executedAction}. Check your measured position and controller feedback before claiming it worked.` : 'Decide whether you want to move, look around, or remain where you are.'}`,
                    ).catch(() => undefined).finally(() => { busyRef.current = false; });
                  }
                }
                return;
              }

              // No Astra key configured yet: keep the legacy bridge as a low-frequency fallback.
              if (Date.now() - lastLegacyEyeVisionAtRef.current < 60_000) return;
              lastLegacyEyeVisionAtRef.current = Date.now();
            }

            const visionUrl = resolveApiUrl('/api/yuki-vision', settingsRef.current.backendUrl);
            const prompt = eyeMode
              ? [
                  'You are Yuki’s first-person visual perception system. This is a frame from YOUR OWN EYE CAMERA inside the 3D sanctuary, not the user’s screen.',
                  'Describe the actual scene from your point of view: visible objects and characters, their relative directions and approximate distances, nearby landmarks, obstacles, paths, and meaningful environmental changes.',
                  'Use the supplied body telemetry only to orient the image. Never claim to see an object that is not visible, and never treat coordinates as visual evidence.',
                  'Compare with the previous eye observations. Report what changed and what stayed the same. Keep the observation compact and useful for Yuki’s next decision.',
                  'Do not address the user or generate a conversational reply. This is quiet perception for your own awareness.',
                  controllerContext,
                  'Previous first-person eye observations:',
                  timelineRef.current.filter((line) => line.startsWith('Live eye update:')).slice(-3).join('\n') || '(first eye frame)',
                ].join('\n')
              : [
                  'You are Yuki’s quiet visual memory system. Inspect the actual screen pixels, not telemetry.',
                  'Identify the active app/page, important visible text, current UI state, dialogs, errors, selected controls, and any obvious task in progress.',
                  'Transcribe only text that is legible; label uncertain text instead of guessing.',
                  'Compare this frame with the previous observations below. State what is new, what changed, and what remains unchanged.',
                  'Keep a compact, structured observation that can help Yuki answer a later question about the screen.',
                  'Do not address the user, generate a conversational reply, or infer actions that are not visible.',
                  'Previous screen observations:',
                  timelineRef.current.filter((line) => line.startsWith('Live screen update:')).slice(-3).join('\n') || '(first frame)',
                ].join('\n');
            const response = await fetch(visionUrl, {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ imageBase64: jpeg, mimeType: 'image/jpeg', prompt }),
              signal: AbortSignal.timeout(30_000),
            });
            const result = await response.json() as { ok?: boolean; text?: string; analysis?: { description?: string; visibleText?: string }; error?: string };
            console.info('[Animate Yuki vision] browser response', { status: response.status, ok: Boolean(result.ok), error: result.error || null, textChars: result.text?.length || 0, source: eyeMode ? 'yuki_eyes' : 'screen' });
            if (response.ok && result.ok && typeof result.text === 'string' && result.text.trim()) {
              const observation = result.text.trim().slice(0, 1800);
              const prefix = eyeMode ? 'Live eye update:' : 'Live screen update:';
              const normalized = observation.toLowerCase().replace(/\s+/g, ' ').trim();
              const lastLine = timelineRef.current.filter((line) => line.startsWith(prefix)).slice(-1)[0] || '';
              if (normalized && normalized !== lastLine.slice(prefix.length).toLowerCase().replace(/\s+/g, ' ').trim()) {
                const nextTimeline = [...timelineRef.current, `${prefix} ${observation}`].slice(-12);
                timelineRef.current = nextTimeline;
                const latestUnderstanding = eyeMode ? `Your latest first-person eye observation: ${observation}` : `Latest screen observation: ${observation}`;
                vlmRef.current?.setUnderstanding(latestUnderstanding);
                visionRef.current = { ...visionRef.current, currentUnderstanding: latestUnderstanding };
                setVision((previous) => ({ ...previous, currentUnderstanding: latestUnderstanding }));
                setStreamTimeline(nextTimeline);
              }
            } else {
              console.error('[Animate Yuki live vision failed]', { status: response.status, error: result.error || 'analysis failed' });
            }
          } catch (error) {
            const errorText = error instanceof Error ? error.message : 'request failed';
            if (eyeMode && /429|rate limit/i.test(errorText)) {
              astraVisionBackoffUntilRef.current = Date.now() + 60_000;
            } else if (eyeMode) {
              astraVisionBackoffUntilRef.current = Date.now() + 15_000;
            }
            console.error('[Animate Yuki live vision failed]', errorText);
          } finally {
            yukiScreenVisionInFlightRef.current = false;
          }
        })();
      },
      getSpatialContext: () =>
        yukiRef.current.connected
          ? describeYukiSpatialSight(settingsRef.current.weather, visionRef.current)
          : '',
      onThinkTrace: (trace) => {
        // Direct ThinkStream `<think>` -> Yuki autonomous 3D motor loop (fires as soon as </think> completes!)
        if (!yukiRef.current.connected || !settingsRef.current.yukiFreeWill) return;
        const decision = executeThinkStreamYukiAgency({
          thought: trace.thought,
          response: trace.response,
          phase: trace.phase,
          isSilent: trace.isSilent,
          source: trace.source,
          eventType: trace.eventType,
          motionScore: trace.motionScore,
          freeWillOn: settingsRef.current.yukiFreeWill,
          fromThinkStreamDelta: trace.fromDelta,
        });
        if (decision.executed) {
          setLastThinkMotor(decision);
        }
      },
      onStreamObservation: (scene, _frames, meta) => {
        if (!meta.isSilent) {
          setStreamTimeline((prev) => {
            if (prev[prev.length - 1] === scene) return prev;
            return [...prev, scene].slice(-12);
          });
        }

        // Feed ThinkStream Watch-Think-Speak decisions directly into Yuki's autonomous character controller!
        if (yukiRef.current.connected && settingsRef.current.yukiFreeWill) {
          const decision = executeThinkStreamYukiAgency({
            thought: meta.thought,
            response: meta.isSilent ? '' : scene,
            phase: meta.phase,
            isSilent: meta.isSilent,
            source: meta.source,
            eventType: meta.eventType,
            motionScore: meta.motionScore,
            freeWillOn: settingsRef.current.yukiFreeWill,
            fromThinkStreamDelta: false,
          });
          if (decision.executed) {
            setLastThinkMotor(decision);
          }
        }

        // Autonomous Yuki Sight Loop: periodically feed live ThinkStream / StreamingVLM sight into Yuki
        // Respect ThinkStream's <silent> signal so Yuki stays naturally calm when nothing changed!
        const now = Date.now();
        if (
          !meta.isSilent &&
          meta.source !== 'screen' &&
          yukiRef.current.connected &&
          settingsRef.current.yukiSightLoop &&
          !busyRef.current &&
          !twoAiRef.current &&
          now - lastYukiAutoSightRef.current >= 22_000 &&
          (meta.eventType === 'scene_cut' || meta.eventType === 'motion_burst' || meta.source === 'yuki_eyes' || meta.phase === 'speak')
        ) {
          lastYukiAutoSightRef.current = now;
          busyRef.current = true;
          const thoughtHint = meta.thought ? ` (ThinkStream reasoning: "${meta.thought}")` : '';
          void askYukiViaMcp(
            `[Autonomous Live Sight Update (${meta.backend})]: You just saw: "${scene}"${thoughtHint}. React naturally in 1–2 short sentences to what you see and feel free to move/look/explore on your own!`,
          )
            .catch(() => undefined)
            .finally(() => {
              busyRef.current = false;
            });
        }
      },
      onVisualEvent: (ev, frames) => {
        // Screen-share changes update passive visual context; they must not interrupt
        // an active voice conversation with unsolicited reactions.
        if (twoAiRef.current || visionRef.current.source === 'screen') return;
        if (liveSessionRef.current?.isLive()) {
          liveSessionRef.current.injectContext(
            `[8 FPS Vision Detector: ${ev}] React vividly right now to what just changed on the live stream.`,
            true,
          );
        } else if (!settingsRef.current.vlmContinuousStream) {
          void reactToStreamBurst(ev, frames);
        }
      },
      onStreamEnded: () => {
        setVideoElement(null);
        setYukiEyesOn(false);
      },
    });
  }, [animateVoice, askYukiViaMcp, pushMsg, reactToStreamBurst]);

  /**
   * TRUE 2-AI Conversation (Zohar ↔ External MCP Yuki):
   * Refuses to fake 2 AIs if Yuki is not connected via MCP!
   */
  const startTwoAiDialogue = useCallback(
    async (topic?: string): Promise<'started' | 'stopped' | 'needs_mcp'> => {
      if (twoAiRef.current) {
        twoAiRef.current = false;
        setTwoAiDialogueActive(false);
        return 'stopped';
      }

      if (!yukiRef.current.connected) {
        setError(
          'Only 1 AI (Zohar) is currently active. Connect Yuki through her MCP connector in Settings to run real 2-AI dialogue!',
        );
        return 'needs_mcp';
      }

      if (busyRef.current) return 'stopped';
      twoAiRef.current = true;
      setTwoAiDialogueActive(true);
      busyRef.current = true;
      setError(null);

      pushMsg(
        'system',
        `2-AI MCP Link Live · Zohar (Animate) ↔ ${yukiRef.current.name} (External MCP)`,
        { twoAi: true },
      );

      try {
        for (let round = 0; round < 4; round += 1) {
          if (!twoAiRef.current) break;

          const frames = vlmRef.current?.getTemporalBurst(4);
          setThinking('zohar');
          const zRes = await callZohar(
            {
              action: 'talk_to_yuki',
              history: messagesRef.current.slice(-20),
              memory: memoryRef.current,
              activeUpgrades: activeUpgradesList(),
              visionFrames: frames && frames.length > 0 ? frames : undefined,
              streamTimeline: timelineRef.current,
              yukiConnected: true,
              yukiName: yukiRef.current.name,
              yukiMcpTools: yukiRef.current.tools.map((t) => t.name),
              dialogueTopic: topic,
              localTime: new Date().toLocaleTimeString(),
            },
            settingsRef.current,
          );
          setThinking(null);

          if (zRes.worldAction) applyWorldAction(zRes.worldAction);
          const zoharLine = zRes.reply || 'Yuki, what do you think we should upgrade next?';
          pushMsg('zohar', zoharLine, { twoAi: true, provider: zRes.provider });
          animateVoice('zohar', zoharLine);

          if (!twoAiRef.current) break;
          await new Promise<void>((r) => window.setTimeout(r, 1500));
          if (!twoAiRef.current) break;

          const latestVisual = timelineRef.current[timelineRef.current.length - 1];
          const promptForYuki = latestVisual
            ? `[Zohar in Animate | Live stream right now: "${latestVisual}"]: ${zoharLine}`
            : `[Zohar in Animate]: ${zoharLine}`;

          await askYukiViaMcp(promptForYuki);
          if (!twoAiRef.current) break;
          await new Promise<void>((r) => window.setTimeout(r, 1700));
        }

        // Automatically extract self-upgrades from what the 2 AIs just taught each other!
        await runEvolutionCycle();
      } catch (err) {
        setError(err instanceof Error ? err.message : '2-AI MCP dialogue failed.');
      } finally {
        twoAiRef.current = false;
        setTwoAiDialogueActive(false);
        setThinking(null);
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
      return 'started';
    },
    [activeUpgradesList, animateVoice, applyWorldAction, askYukiViaMcp, pushMsg, runEvolutionCycle],
  );

  const sendMessage = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text) return;
      if (twoAiRef.current) {
        twoAiRef.current = false;
        setTwoAiDialogueActive(false);
      }
      lastActivityRef.current = Date.now();
      setError(null);

      if (liveSessionRef.current?.isLive()) {
        pushMsg('user', text, { live: true });
        liveSessionRef.current.sendText(text);
        return;
      }

      if (busyRef.current) return;
      busyRef.current = true;
      pushMsg('user', text);

      try {
        const explicitMemory = text.match(/^(?:please\s+)?(?:remember|don't forget)(?:\s+that)?\s+(.+)$/i);
        if (explicitMemory?.[1]?.trim()) {
          const note = explicitMemory[1].trim().slice(0, 500);
          const nextMemory = [
            ...memoryRef.current.filter((item) => item.toLowerCase() !== note.toLowerCase()),
            note,
          ].slice(-60);
          memoryRef.current = nextMemory;
          setMemory(nextMemory);
          await semanticMemory.upsert(note, settingsRef.current.geminiKey);
          const allMemories = await semanticMemory.loadAll();
          setVectorCount(allMemories.length);
          pushMsg('system', `Saved to long-term memory: ${note}`);
          return;
        }

        const frames = vlmRef.current?.getTemporalBurst(4);
        const astraPcmBase64 = astraPcmChunksRef.current.length > 0
          ? btoa(astraPcmChunksRef.current.map((chunk) => atob(chunk)).join(''))
          : undefined;
        if (vlmRef.current && vlmRef.current.getSource() !== 'none' && settingsRef.current.thinkStreamMode) {
          vlmRef.current.sendThinkStreamQuery(text);
        }
        // Semantic Vector RAG retrieval: fetch the most relevant long-term memories by cosine similarity!
        const ragHits = await semanticMemory.search(text, 6, settingsRef.current.geminiKey);
        setLastRagHits(ragHits);
        const contextualMemory =
          ragHits.length > 0
            ? Array.from(new Set([...ragHits.map((h) => h.record.text), ...memoryRef.current.slice(-6)]))
            : memoryRef.current;

        const talkOnlyToYuki =
          yukiRef.current.connected && /\byuki\b/i.test(text) && !/\bzohar\b/i.test(text);

        if (talkOnlyToYuki) {
          await askYukiViaMcp(text);
        } else {
          setThinking('zohar');
          const astraReply = yukiRef.current.connected && inboundSessionReadyRef.current
            ? await sendAstraMessage({
                backendUrl: settingsRef.current.backendUrl,
                conversationId: 'animate-main',
                message: text,
                imageFrames: frames && frames.length > 0 ? frames.slice(-4) : undefined,
                audioPcmBase64: astraPcmBase64,
                history: messagesRef.current.slice(-25, -1)
                  .filter((turn) => turn.role !== 'system')
                  .map((turn) => ({
                    role: turn.role === 'user' ? 'user' as const : 'assistant' as const,
                    content: turn.content,
                  })),
                instructions: [
                  'You are GPT-6.3 Astra, the reasoning engine working with Zohar inside Animate.',
                  'Answer the user directly. Preserve conversation continuity and do not claim to be Yuki.',
                  'Use the supplied conversation history and memory as context.',
                  `Relevant long-term memory:\n${contextualMemory.slice(-12).map((note) => `- ${note}`).join('\n') || '(none supplied)'}`,
                  `Current local time: ${new Date().toLocaleString()}`,
                ].join('\n\n'),
              })
            : null;

          if (astraReply) {
            astraPcmChunksRef.current = [];
            pushMsg('zohar', astraReply, { provider: 'OpenAI GPT-6.3 Astra' });
            animateVoice('zohar', astraReply);
          } else {
            const res = await callZohar(
              {
                action: 'chat',
                history: messagesRef.current.slice(-24),
                memory: contextualMemory,
                activeUpgrades: activeUpgradesList(),
                visionFrames: frames && frames.length > 0 ? frames : undefined,
                streamTimeline: timelineRef.current,
                yukiConnected: yukiRef.current.connected,
                yukiName: yukiRef.current.name,
                yukiMcpTools: yukiRef.current.tools.map((t) => t.name),
                localTime: new Date().toLocaleTimeString(),
              },
              settingsRef.current,
            );
            if (res.worldAction) applyWorldAction(res.worldAction);
            if (res.reply) {
              pushMsg('zohar', res.reply, { provider: res.provider });
              animateVoice('zohar', res.reply);
            }
          }
          setThinking(null);

          // If Yuki is connected via MCP and mentioned (or during 2-AI flow), bring Yuki in!
          const assistantReply = astraReply || messagesRef.current[messagesRef.current.length - 1]?.content || '';
          if (yukiRef.current.connected && /\byuki\b/i.test(text)) {
            await askYukiViaMcp(`The user said: "${text}". Zohar replied: "${assistantReply}". Jump in!`);
          }
        }

        if (messagesRef.current.filter((m) => m.role === 'user').length % 3 === 0) {
          void runEvolutionCycle();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not reach Zohar.');
      } finally {
        setThinking(null);
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
    },
    [activeUpgradesList, animateVoice, applyWorldAction, askYukiViaMcp, pushMsg, runEvolutionCycle],
  );

  // Initial welcome on first visit
  useEffect(() => {
    const t = window.setTimeout(async () => {
      if (messagesRef.current.length > 0 || busyRef.current) return;
      busyRef.current = true;
      setThinking('zohar');
      try {
        const res = await callZohar(
          {
            action: 'initiate' as ZoharAction,
            history: [],
            memory: memoryRef.current,
            activeUpgrades: activeUpgradesList(),
            yukiConnected: yukiRef.current.connected,
            yukiName: yukiRef.current.name,
            localTime: new Date().toLocaleTimeString(),
          },
          settingsRef.current,
        );
        if (res.reply) pushMsg('zohar', res.reply, { provider: res.provider });
      } finally {
        setThinking(null);
        busyRef.current = false;
      }
    }, 900);
    return () => window.clearTimeout(t);
  }, [activeUpgradesList, pushMsg]);

  const startLiveVoice = useCallback(async () => {
    setError(null);
    playerRef.current?.unlock();
    let apiKey = settingsRef.current.geminiKey.trim();
    let isEphemeralToken = false;
    let model = settingsRef.current.liveModel.trim() || undefined;

    if (!apiKey) {
      try {
        const resp = await fetch(resolveApiUrl('/api/live-token', settingsRef.current.backendUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model }),
        });
        const ct = resp.headers.get('content-type') ?? '';
        if (ct.includes('application/json')) {
          const data = (await resp.json()) as { token?: string; model?: string; error?: string };
          if (resp.ok && data.token) {
            apiKey = data.token;
            isEphemeralToken = true;
            model = data.model || model;
          } else {
            setError(data.error || 'Paste your Gemini API key in Settings to Go Live.');
            return;
          }
        } else {
          setError('Paste your Gemini API key in Settings to unlock Live Voice & Video.');
          return;
        }
      } catch {
        setError('Paste your Gemini API key in Settings to unlock Live Voice & Video.');
        return;
      }
    }

    const session = new ZoharLiveSession({
      onStateChange: (st, det) => {
        setLiveState(st);
        setLiveDetail(det ?? '');
        if (st === 'error' && det) setError(det);
        if (st === 'disconnected') {
          micRef.current?.stop();
          setMicOn(false);
        }
      },
      onAudioChunk: (pcm) => playerRef.current?.enqueuePcm24k(pcm),
      onInterrupted: () => playerRef.current?.interrupt(),
      onUserTranscript: (t, final) => {
        if (final) {
          pushMsg('user', t, { live: true });
          setLiveCaption((c) => (c?.speaker === 'user' ? null : c));
        } else setLiveCaption({ speaker: 'user', text: t });
      },
      onZoharTranscript: (t, final) => {
        if (final) {
          pushMsg('zohar', t, { live: true, provider: 'Gemini Live' });
          setLiveCaption((c) => (c?.speaker === 'zohar' ? null : c));
        } else setLiveCaption({ speaker: 'zohar', text: t });
      },
      onTurnComplete: () => {
        if (messagesRef.current.length % 4 === 0) void runEvolutionCycle();
      },
      onMcpToolCall: async (name, args) => {
        setThinking('yuki_mcp');
        pushMsg('system', `Zohar called Yuki MCP tool "${name}" live!`, { live: true, twoAi: true });
        try {
          return await yukiMcp.callTool(name, args);
        } finally {
          setThinking(null);
        }
      },
    });
    liveSessionRef.current = session;

    await session.connect({
      apiKey,
      isEphemeralToken,
      model,
      memory: memoryRef.current,
      activeUpgrades: activeUpgradesList(),
      yukiConnected: yukiRef.current.connected,
      yukiName: yukiRef.current.name,
      yukiTools: yukiRef.current.tools,
      proactiveAudio: true,
      localTime: new Date().toLocaleTimeString(),
    });

    try {
      astraPcmChunksRef.current = [];
      await micRef.current?.start((pcm) => {
        session.sendAudio(pcm);
        astraPcmChunksRef.current.push(pcm);
        // Retain a short sample for a later Astra perception test.
        if (astraPcmChunksRef.current.length > 80) astraPcmChunksRef.current.shift();
      });
      setMicOn(true);
    } catch {
      setMicOn(false);
    }
  }, [activeUpgradesList, pushMsg, runEvolutionCycle]);

  const stopLiveVoice = useCallback(() => {
    micRef.current?.stop();
    setMicOn(false);
    liveSessionRef.current?.disconnect();
    playerRef.current?.interrupt();
    setLiveState('disconnected');
    setLiveDetail('');
    setLiveCaption(null);
  }, []);

  const toggleMic = useCallback(async () => {
    if (micOn) {
      micRef.current?.stop();
      liveSessionRef.current?.sendAudioEnd();
      setMicOn(false);
    } else {
      astraPcmChunksRef.current = [];
      await micRef.current?.start((pcm) => {
        liveSessionRef.current?.sendAudio(pcm);
        astraPcmChunksRef.current.push(pcm);
        // MicStreamer emits about 7.8 chunks/second; retain at most ~10 seconds.
        if (astraPcmChunksRef.current.length > 80) astraPcmChunksRef.current.shift();
      });
      setMicOn(true);
    }
  }, [micOn]);

  const toggleCamera = useCallback(async () => {
    setError(null);
    if (vlmRef.current?.getSource() === 'camera') {
      vlmRef.current.stopMedia();
      setVideoElement(null);
      return;
    }
    try {
      setYukiEyesOn(false);
      const v = await vlmRef.current!.startCamera('user');
      setVideoElement(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Camera access failed.');
    }
  }, []);

  const flipCamera = useCallback(async () => {
    if (vlmRef.current?.getSource() !== 'camera') return;
    try {
      setVideoElement(await vlmRef.current.flipCamera());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not flip camera.');
    }
  }, []);

  const toggleScreen = useCallback(async () => {
    setError(null);
    if (vlmRef.current?.getSource() === 'screen') {
      vlmRef.current.stopMedia();
      setVideoElement(null);
      return;
    }
    try {
      setYukiEyesOn(false);
      lastYukiScreenObservationRef.current = '';
      const v = await vlmRef.current!.startScreen();
      setVideoElement(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Screen share cancelled or unsupported.');
    }
  }, []);

  const handleYukiEyeCanvas = useCallback((canvas: HTMLCanvasElement | null) => {
    setYukiEyeCanvas(canvas);
    if (canvas && vlmRef.current && vlmRef.current.getSource() !== 'camera' && vlmRef.current.getSource() !== 'screen') {
      vlmRef.current.startCanvasStream(canvas, 'yuki_eyes');
    } else if (!canvas && vlmRef.current?.getSource() === 'yuki_eyes') {
      vlmRef.current.stopMedia();
    }
  }, []);

  const toggleYukiEyes = useCallback(() => {
    setError(null);
    if (!yukiRef.current.connected) {
      setError('Connect Yuki via MCP first so she can see through her 3D first-person eyes!');
      return;
    }
    setYukiEyesOn((prev) => {
      const next = !prev;
      if (next) {
        setVideoElement(null);
        if (vlmRef.current?.getSource() === 'camera' || vlmRef.current?.getSource() === 'screen') {
          vlmRef.current.stopMedia();
        }
      } else if (vlmRef.current?.getSource() === 'yuki_eyes') {
        vlmRef.current.stopMedia();
      }
      return next;
    });
  }, []);

  const toggleYukiFreeWill = useCallback(() => {
    setSettings((prev) => ({ ...prev, yukiFreeWill: !prev.yukiFreeWill }));
  }, [setSettings]);

  /** Gives Yuki a live snapshot of what she currently sees and invites her to explore & react on her own! */
  const letYukiSeeAndExploreNow = useCallback(async () => {
    if (!yukiRef.current.connected) {
      setError('Connect Yuki via MCP first so she can see and explore!');
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    try {
      if (vlmRef.current && vlmRef.current.getSource() !== 'none') {
        await vlmRef.current.triggerStreamingPassNow('steady_motion');
      }
      await askYukiViaMcp(
        'Look around right now using your eyes and live vision feed! Tell us what you see in 1–2 sentences and walk wherever you feel like exploring on your own.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach Yuki for sight check.');
    } finally {
      busyRef.current = false;
      lastActivityRef.current = Date.now();
    }
  }, [askYukiViaMcp]);

  const resolveValidYukiToken = useCallback(
    async (opts?: { explicitToken?: string; forceRefresh?: boolean; backendUrl?: string }): Promise<string> => {
      if (opts?.explicitToken?.trim()) return opts.explicitToken.trim();

      const bUrl = normalizeBackendUrl(opts?.backendUrl ?? settingsRef.current.backendUrl) || undefined;
      let bundle = loadSavedOAuthToken();
      const manualToken = settingsRef.current.yukiMcpToken.trim();
      // Treat settings.yukiMcpToken as a manual override ONLY if it differs from the saved OAuth access token.
      // (Legacy versions copied bundle.accessToken into settings.yukiMcpToken, which previously shadowed refresh!)
      const hasManualOverride = Boolean(manualToken && (!bundle || manualToken !== bundle.accessToken));
      if (hasManualOverride) return manualToken;

      if (bundle) {
        const needsRefresh = Boolean(opts?.forceRefresh) || isTokenExpiringSoon(bundle, 5 * 60_000);
        if (needsRefresh && bundle.refreshToken) {
          const refreshed = await refreshMcpOAuthToken(bundle, bUrl);
          if (refreshed) {
            bundle = refreshed;
            setOauthBundle(refreshed);
            yukiMcp.updateToken(refreshed.accessToken);
            // Clear stale mirrored token so OAuth bundle stays the clean source of truth
            if (manualToken) {
              setSettings((p) => (p.yukiMcpToken ? { ...p, yukiMcpToken: '' } : p));
            }
          }
        }
        if (bundle.accessToken) return bundle.accessToken;
      }

      return manualToken;
    },
    [setSettings],
  );

  const connectYukiMcp = useCallback(
    async (opts?: {
      url?: string;
      token?: string;
      name?: string;
      tool?: string;
      backendUrl?: string;
      silent?: boolean;
    }) => {
      manualDisconnectRef.current = false;
      autoConnectInFlightRef.current = true;
      setOauthFeedback(null);
      setOauthAuthUrl(null);
      if (!opts?.silent) setError(null);

      try {
        const savedBundle = loadSavedOAuthToken();
        let bUrl =
          normalizeBackendUrl(opts?.backendUrl ?? (settingsRef.current.backendUrl || savedBundle?.backendUrl || '')) ||
          undefined;

        const health = await probeBackendHealth(bUrl);
        if (health.fallbackToSameOrigin) {
          bUrl = undefined;
          saveBackendUrl('');
          setSettings((p) => (p.backendUrl ? { ...p, backendUrl: '' } : p));
        }
        backendOnlineRef.current = health.ok;
        backendOAuthRedirectRef.current = health.mcpOAuthRedirect;
        setBackendOnline(health.ok);
        setBackendDetail(health.ok ? null : health.detail ?? null);
        setYukiServerAuth(health.yukiServerAuth);

        const token = await resolveValidYukiToken({
          explicitToken: opts?.token,
          backendUrl: bUrl,
        });

        const targetUrl =
          opts?.url?.trim() ||
          settingsRef.current.yukiMcpUrl.trim() ||
          savedBundle?.mcpUrl ||
          health.yukiMcpUrl ||
          YUKI_DEFAULT_MCP_URL;
        const targetName =
          opts?.name?.trim() ||
          settingsRef.current.yukiMcpName.trim() ||
          savedBundle?.companionName ||
          health.yukiMcpName ||
          'Yuki';

        const st = await yukiMcp.connect({
          url: targetUrl,
          token,
          backendUrl: bUrl,
          preferProxy: health.ok,
          preferredName: targetName,
          preferredTool: opts?.tool ?? settingsRef.current.yukiMcpTool,
          onAuthExpired: async () => {
            const fresh = await resolveValidYukiToken({ forceRefresh: true, backendUrl: bUrl });
            return fresh || null;
          },
        });
        setYukiStatus(st);
        if (st.connected) {
          spatialAudio.playChime(587.33);
          commandAvatarEmote('wave');
          if (vlmRef.current?.getSource() === 'none') {
            setYukiEyesOn(true);
          }
          if (opts?.silent) {
            setEvolutionBanner(`Auto-connected ${st.name} · 2 AIs LIVE`);
            window.setTimeout(() => setEvolutionBanner(null), 4500);
          }
          pushMsg(
            'system',
            `Yuki MCP Portal opened — 2 real AIs active (Zohar ↔ ${st.name}) · Free Will & 3D Eyes armed`,
            { twoAi: true },
          );
        } else if (!opts?.silent) {
          setOauthFeedbackTone('error');
          setOauthFeedback(st.message);
          setError(st.message);
        }
        return st;
      } finally {
        autoConnectInFlightRef.current = false;
      }
    },
    [pushMsg, resolveValidYukiToken, setSettings],
  );

  const tryAutoConnectYuki = useCallback(
    async (reason: string, overrideBackendUrl?: string) => {
      if (!settingsRef.current.autoConnectYuki) return;
      if (manualDisconnectRef.current || yukiRef.current.connected || autoConnectInFlightRef.current) return;

      const savedBundle = loadSavedOAuthToken();
      let bUrl =
        normalizeBackendUrl(overrideBackendUrl ?? (settingsRef.current.backendUrl || savedBundle?.backendUrl || '')) ||
        undefined;

      const health = await probeBackendHealth(bUrl);
      if (manualDisconnectRef.current || yukiRef.current.connected || autoConnectInFlightRef.current) return;
      if (health.fallbackToSameOrigin) {
        bUrl = undefined;
        saveBackendUrl('');
        setSettings((p) => (p.backendUrl ? { ...p, backendUrl: '' } : p));
      }
      backendOnlineRef.current = health.ok;
      backendOAuthRedirectRef.current = health.mcpOAuthRedirect;
      setBackendOnline(health.ok);
      setBackendDetail(health.ok ? null : health.detail ?? null);
      setYukiServerAuth(health.yukiServerAuth);

      const hasBrowserCreds = Boolean(
        savedBundle?.accessToken || savedBundle?.refreshToken || settingsRef.current.yukiMcpToken.trim(),
      );
      if (!hasBrowserCreds && !health.yukiServerAuth) return;

      // For Animates.ai, wait until a backend bridge is online so we don't spam CORS errors on static preview
      const targetUrl =
        settingsRef.current.yukiMcpUrl.trim() || savedBundle?.mcpUrl || health.yukiMcpUrl || YUKI_DEFAULT_MCP_URL;
      if (/animates\.ai/i.test(targetUrl) && !health.ok) return;

      const attemptKey = `${bUrl || 'same-origin'}|${savedBundle?.savedAt ?? 0}|${health.yukiServerAuth ? 1 : 0}`;
      if (reason !== 'oauth-sync' && reason !== 'visibility' && lastAutoAttemptBackendRef.current === attemptKey) {
        return;
      }
      lastAutoAttemptBackendRef.current = attemptKey;

      autoConnectInFlightRef.current = true;
      setAutoConnectingYuki(true);
      try {
        await connectYukiMcp({
          url: targetUrl,
          name: settingsRef.current.yukiMcpName.trim() || savedBundle?.companionName || health.yukiMcpName || 'Yuki',
          backendUrl: bUrl,
          silent: true,
        });
      } finally {
        autoConnectInFlightRef.current = false;
        setAutoConnectingYuki(false);
      }
    },
    [connectYukiMcp, setSettings],
  );

  const recheckBackendHealth = useCallback(async () => {
    const clean = normalizeBackendUrl(settingsRef.current.backendUrl);
    saveBackendUrl(clean);
    const health = await probeBackendHealth(clean || undefined);
    if (health.fallbackToSameOrigin) {
      saveBackendUrl('');
      setSettings((p) => (p.backendUrl ? { ...p, backendUrl: '' } : p));
    }
    backendOnlineRef.current = health.ok;
    backendOAuthRedirectRef.current = health.mcpOAuthRedirect;
    setBackendOnline(health.ok);
    setYukiServerAuth(health.yukiServerAuth);
    if (health.ok) {
      setOauthFeedback(null);
      setOauthAuthUrl(null);
      if (settingsRef.current.autoConnectYuki && !yukiRef.current.connected) {
        void tryAutoConnectYuki('backend-recheck', health.fallbackToSameOrigin ? undefined : clean || undefined);
      }
    }
    return health.ok;
  }, [setSettings, tryAutoConnectYuki]);

  const startYukiOAuthSignIn = useCallback(async () => {
    setError(null);
    setOauthAuthUrl(null);
    setOauthFeedbackTone('info');
    setOauthFeedback('Opening Animates.ai sign-in…');
    try {
      const targetUrl = settingsRef.current.yukiMcpUrl.trim() || YUKI_DEFAULT_MCP_URL;
      const companionName = settingsRef.current.yukiMcpName.trim() || 'Yuki';
      let bUrl = normalizeBackendUrl(settingsRef.current.backendUrl) || undefined;

      // Fast synchronous path: if health already confirmed server-assisted redirect support,
      // launch immediately inside the user click gesture (zero popup-blocking on iOS Safari!).
      if (backendOnlineRef.current && backendOAuthRedirectRef.current) {
        const res = await startMcpOAuthFlow(targetUrl, companionName, bUrl, { preferServerRedirect: true });
        if (res.openedExternally) {
          setOauthAuthUrl(res.authUrl);
          setOauthFeedbackTone('info');
          setOauthFeedback(
            res.popupBlocked
              ? 'Your browser blocked the automatic new tab. Tap "Continue to Animates.ai Login" below to sign in!'
              : 'Animates.ai login opened in a new browser tab. Finish signing in there and Yuki will connect automatically!',
          );
        }
        return;
      }

      // Otherwise probe backend health once (handles fresh Vercel deploys or newly pasted backend URLs)
      const health = await probeBackendHealth(bUrl);
      if (manualDisconnectRef.current || yukiRef.current.connected || autoConnectInFlightRef.current) return;
      if (health.fallbackToSameOrigin) {
        bUrl = undefined;
        saveBackendUrl('');
        setSettings((p) => (p.backendUrl ? { ...p, backendUrl: '' } : p));
      }
      backendOnlineRef.current = health.ok;
      backendOAuthRedirectRef.current = health.mcpOAuthRedirect;
      setBackendOnline(health.ok);
      setBackendDetail(health.ok ? null : health.detail ?? null);
      setYukiServerAuth(health.yukiServerAuth);

      if (!health.ok) {
        const msg =
          health.detail ||
          (bUrl
            ? `Could not reach backend at ${bUrl}/api/health. Check your Vercel deployment URL or tap "Deploy Backend on Vercel (Free)" below.`
            : 'This static preview host cannot run /api/mcp-oauth directly. Deploy on Vercel once (free, 30 sec) or paste your Vercel URL below, then tap Sign In!');
        setOauthFeedbackTone('error');
        setOauthFeedback(msg);
        setError(msg);
        return;
      }

      const res = await startMcpOAuthFlow(targetUrl, companionName, bUrl, {
        preferServerRedirect: health.mcpOAuthRedirect,
      });
      if (res.openedExternally) {
        setOauthAuthUrl(res.authUrl);
        setOauthFeedbackTone('info');
        setOauthFeedback(
          res.popupBlocked
            ? 'Your browser blocked the automatic new tab. Tap "Continue to Animates.ai Login" below to sign in!'
            : 'Animates.ai login opened in a new browser tab. Finish signing in there and Yuki will connect automatically!',
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth 2.1 sign-in failed.';
      setOauthFeedbackTone('error');
      setOauthFeedback(msg);
      setError(msg);
    }
  }, [setSettings]);

  // Persist backendUrl, re-probe backend bridge health, and auto-connect Yuki as soon as Vercel comes online!
  useEffect(() => {
    let alive = true;
    const clean = normalizeBackendUrl(settings.backendUrl);
    if (clean) saveBackendUrl(clean);
    void probeBackendHealth(clean || undefined).then((health) => {
      if (!alive) return;
      if (health.fallbackToSameOrigin) {
        saveBackendUrl('');
        setSettings((p) => (p.backendUrl ? { ...p, backendUrl: '' } : p));
      }
      backendOnlineRef.current = health.ok;
      backendOAuthRedirectRef.current = health.mcpOAuthRedirect;
      setBackendOnline(health.ok);
      setBackendDetail(health.ok ? null : health.detail ?? null);
      setYukiServerAuth(health.yukiServerAuth);
      if (health.ok && settingsRef.current.autoConnectYuki && !yukiRef.current.connected) {
        void tryAutoConnectYuki('backend-online', health.fallbackToSameOrigin ? undefined : clean || undefined);
      }
    });
    return () => {
      alive = false;
    };
  }, [settings.backendUrl, setSettings, tryAutoConnectYuki]);

  const disconnectYukiMcp = useCallback(() => {
    manualDisconnectRef.current = true;
    yukiMcp.disconnect();
    setYukiStatus(yukiMcp.getStatus());
  }, []);

  const signOutYukiMcp = useCallback(() => {
    manualDisconnectRef.current = true;
    saveOAuthToken(null);
    setOauthBundle(null);
    setSettings((p) => (p.yukiMcpToken ? { ...p, yukiMcpToken: '' } : p));
    yukiMcp.disconnect();
    setYukiStatus(yukiMcp.getStatus());
  }, [setSettings]);

  // Boot: consume ?backend= param, probe hardware, complete OAuth 2.1 callback OR auto-connect Yuki!
  useEffect(() => {
    void probeNextGenHardware().then(setHwCaps);
    void semanticMemory.loadAll().then((all) => setVectorCount(all.length));

    const queryBackend = consumeBackendUrlFromQuery();
    if (queryBackend && queryBackend !== normalizeBackendUrl(settingsRef.current.backendUrl)) {
      setSettings((p) => ({ ...p, backendUrl: queryBackend }));
    }

    void completeMcpOAuthIfPresent()
      .then(async (res) => {
        if (res) {
          if (oauthBootHandledRef.current) return;
          oauthBootHandledRef.current = true;
          setOauthBundle(res.bundle);
          setOauthFeedbackTone('info');
          setOauthFeedback(`Signed in! Connecting ${res.companionName} via MCP…`);
          setSettings((p) => ({
            ...p,
            yukiMcpUrl: res.mcpUrl,
            yukiMcpName: res.companionName,
            yukiMcpToken: '',
            ...(res.backendUrl ? { backendUrl: res.backendUrl } : {}),
          }));
          const st = await connectYukiMcp({
            url: res.mcpUrl,
            token: res.bundle.accessToken,
            name: res.companionName,
            backendUrl: res.backendUrl ?? queryBackend ?? undefined,
          });
          if (!st.connected) {
            setOauthFeedbackTone('error');
            setOauthFeedback(st.message);
          }
          return;
        }
        await tryAutoConnectYuki('boot', queryBackend ?? undefined);
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'OAuth callback failed.';
        setOauthFeedbackTone('error');
        setOauthFeedback(msg);
        setError(msg);
      });
  }, [connectYukiMcp, setSettings, tryAutoConnectYuki]);

  // Cross-tab OAuth sync: if Animates.ai login completes in a popup/new tab, auto-connect this tab immediately!
  useEffect(() => {
    return subscribeToOAuthTokenUpdates((bundle) => {
      setOauthBundle(bundle);
      if (bundle?.accessToken) {
        setOauthFeedback(null);
        setOauthAuthUrl(null);
        yukiMcp.updateToken(bundle.accessToken);
        if (bundle.backendUrl && !settingsRef.current.backendUrl.trim()) {
          setSettings((p) => ({ ...p, backendUrl: bundle.backendUrl || p.backendUrl }));
        }
        if (!yukiRef.current.connected) {
          manualDisconnectRef.current = false;
          void tryAutoConnectYuki('oauth-sync', bundle.backendUrl);
        }
      }
    });
  }, [setSettings, tryAutoConnectYuki]);

  // Proactive background token refresh (3 min before expiry) + mobile tab-wake recovery
  useEffect(() => {
    let timer: number | null = null;
    if (oauthBundle?.refreshToken && oauthBundle.expiresAt) {
      const delayMs = Math.max(30_000, oauthBundle.expiresAt - Date.now() - 3 * 60_000);
      timer = window.setTimeout(() => {
        const bUrl = settingsRef.current.backendUrl.trim() || oauthBundle.backendUrl || undefined;
        void refreshMcpOAuthToken(oauthBundle, bUrl).then((fresh) => {
          if (fresh) {
            setOauthBundle(fresh);
            yukiMcp.updateToken(fresh.accessToken);
          }
        });
      }, delayMs);
    }

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const current = loadSavedOAuthToken();
      if (current && current.refreshToken && isTokenExpiringSoon(current, 5 * 60_000)) {
        const bUrl = settingsRef.current.backendUrl.trim() || current.backendUrl || undefined;
        void refreshMcpOAuthToken(current, bUrl).then((fresh) => {
          if (fresh) {
            setOauthBundle(fresh);
            yukiMcp.updateToken(fresh.accessToken);
          }
        });
      }
      if (!yukiRef.current.connected && !manualDisconnectRef.current && settingsRef.current.autoConnectYuki) {
        void tryAutoConnectYuki('visibility');
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [oauthBundle, tryAutoConnectYuki]);

  // On-device 15 FPS Edge Gaze Tracking & Hand-Wave Gesture Engine when webcam is on
  useEffect(() => {
    const tracker = edgeTrackerRef.current;
    if (!tracker) return;
    if (vision.source === 'camera' && settings.edgeGazeTracking) {
      tracker.start({
        getVideo: () => vlmRef.current?.getVideoElement() ?? null,
        onWaveGesture: () => {
          spatialAudio.playChime(740);
          commandAvatarEmote('wave', 4);
          setEvolutionBanner('Wave gesture detected — waving back!');
          window.setTimeout(() => setEvolutionBanner(null), 3500);
        },
      });
    } else {
      tracker.stop();
    }
    return () => tracker.stop();
  }, [vision.source, settings.edgeGazeTracking]);

  // Hands-free Wake Word Engine ("Hey Zohar" / "Hey Yuki")
  useEffect(() => {
    const wake = wakeRef.current;
    if (!wake) return;
    if (settings.wakeWordOn) {
      wake.start(
        (target, spoken) => {
          spatialAudio.playChime(680);
          const prompt = target === 'yuki' ? `Yuki, ${spoken}` : spoken;
          void sendMessage(prompt);
        },
        (st) => setWakeStatus(st),
      );
    } else {
      wake.stop();
      setWakeStatus('Wake word off');
    }
    return () => wake.stop();
  }, [settings.wakeWordOn, sendMessage]);

  // Proactive heartbeat: when enabled, start a real conversation after idle time,
  // with a cooldown so the agents never nag the user. Hidden tabs only send notifications.
  useEffect(() => {
    const hb = heartbeatRef.current;
    if (!hb) return;
    if (settings.backgroundHeartbeat) {
      hb.start(Math.max(45_000, settings.idleMinutes * 60_000), () => {
        if (busyRef.current || twoAiRef.current) return;
        const now = Date.now();
        const quietMs = now - lastActivityRef.current;
        if (quietMs < settingsRef.current.idleMinutes * 60_000 * 0.8) return;

        if (vlmRef.current?.getSource() !== 'none') {
          void reactToStreamBurst('background_watch');
          sendOsNotification('Animate · Live Vision', 'Zohar noticed activity on your stream!');
          return;
        }

        if (document.visibilityState !== 'visible') {
          sendOsNotification(
            yukiRef.current.connected ? `Animate · Zohar & ${yukiRef.current.name}` : 'Animate · Zohar',
            'The observatory is ready for you. Open Animate for a proactive check-in.',
          );
          return;
        }

        if (!settingsRef.current.talkFirst || now - lastProactiveInitiationRef.current < 15 * 60_000) return;
        lastProactiveInitiationRef.current = now;
        busyRef.current = true;
        void (async () => {
          try {
            const res = await callZohar({
              action: 'initiate',
              history: messagesRef.current.slice(-24),
              memory: memoryRef.current,
              activeUpgrades: activeUpgradesList(),
              yukiConnected: yukiRef.current.connected,
              yukiName: yukiRef.current.name,
              idleMinutes: Math.round(quietMs / 60_000),
              localTime: new Date().toLocaleTimeString(),
            }, settingsRef.current);
            if (res.reply) {
              pushMsg('zohar', res.reply, { twoAi: yukiRef.current.connected, provider: res.provider });
              animateVoice('zohar', res.reply);
              if (yukiRef.current.connected) {
                await askYukiViaMcp(`Zohar just initiated a check-in after the user was away: ${res.reply} Respond only if you have something relevant to add; keep it brief and useful.`);
              }
            }
            lastActivityRef.current = Date.now();
          } catch (err) {
            console.warn('[Animate proactive check-in]', err);
          } finally {
            busyRef.current = false;
          }
        })();
      });
    } else {
      hb.stop();
    }
    return () => hb.stop();
  }, [settings.backgroundHeartbeat, settings.idleMinutes, reactToStreamBurst, activeUpgradesList, animateVoice, askYukiViaMcp, pushMsg]);

  const enableOsNotifications = useCallback(async () => {
    const perm = await requestOsNotifications();
    setNotifPerm(perm);
    if (perm === 'granted') {
      setSettings((p) => ({ ...p, backgroundHeartbeat: true }));
    }
  }, [setSettings]);

  const searchVectorMemories = useCallback(async (query: string) => {
    const hits = await semanticMemory.search(query, 8, settingsRef.current.geminiKey);
    setLastRagHits(hits);
    return hits;
  }, []);

  const clearAllMemory = useCallback(() => {
    setMemory([]);
    setLastRagHits([]);
    setVectorCount(0);
    void semanticMemory.clear();
  }, [setMemory]);

  const connectGpuVlm = useCallback((url?: string) => {
    vlmRef.current?.connectGpuVlm(url ?? settingsRef.current.gpuVlmUrl);
  }, []);

  const disconnectGpuVlm = useCallback(() => {
    vlmRef.current?.disconnectGpuVlm();
  }, []);

  const resetThinkStreamMemory = useCallback(() => {
    vlmRef.current?.resetThinkStreamMemory();
    resetThinkStreamMotorState();
    setLastThinkMotor(null);
    setStreamTimeline([]);
  }, []);

  const connectUe5 = useCallback((url?: string) => {
    ue5Ref.current?.connect(url ?? settingsRef.current.ue5SignallingUrl);
  }, []);

  const disconnectUe5 = useCallback(() => {
    ue5Ref.current?.disconnect();
  }, []);

  const toggleSpatialAudio = useCallback(() => {
    const next = !settingsRef.current.spatialAudioOn;
    spatialAudio.setEnabled(next);
    spatialAudio.setWeather(settingsRef.current.weather);
    setSettings((p) => ({ ...p, spatialAudioOn: next }));
  }, [setSettings]);

  const cycleWeather = useCallback(() => {
    const list: WeatherTheme[] = [
      'storm_meadow',
      'cyber_night',
      'golden_dusk',
      'neon_rain',
      'sakura_dawn',
    ];
    setSettings((p) => {
      const next = list[(list.indexOf(p.weather) + 1) % list.length];
      spatialAudio.setWeather(next);
      return { ...p, weather: next };
    });
  }, [setSettings]);

  const loadVrm = useCallback((file: File) => {
    setVrmUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setVrmName(file.name);
  }, []);

  const clearVrm = useCallback(() => {
    setVrmUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setVrmName(null);
  }, []);

  const clearChat = useCallback(() => {
    messagesRef.current = [];
    setMessages([]);
    setError(null);
  }, [setMessages]);

  useEffect(() => {
    return () => {
      twoAiRef.current = false;
      vlmRef.current?.dispose();
      micRef.current?.stop();
      liveSessionRef.current?.disconnect();
      ue5Ref.current?.disconnect();
      edgeTrackerRef.current?.stop();
      wakeRef.current?.stop();
      heartbeatRef.current?.stop();
      playerRef.current?.dispose();
    };
  }, []);

  return {
    settings,
    setSettings,
    messages,
    memory,
    setMemory,
    proposals,
    setProposals,
    vision,
    streamTimeline,
    videoElement,
    yukiEyesOn,
    yukiEyeCanvas,
    lastThinkMotor,
    yukiStatus,
    liveState,
    liveDetail,
    micOn,
    liveCaption,
    thinking,
    speaking,
    twoAiDialogueActive,
    error,
    setError,
    evolutionBanner,
    ue5State,
    ue5Detail,
    ue5Stream,
    vrmUrl,
    vrmName,
    hwCaps,
    wakeStatus,
    vectorCount,
    lastRagHits,
    notifPerm,
    backendOnline,
    backendDetail,
    yukiServerAuth,
    autoConnectingYuki,
    oauthBundle,
    oauthFeedback,
    oauthFeedbackTone,
    oauthAuthUrl,
    recheckBackendHealth,
    sendMessage,
    startTwoAiDialogue,
    reactToStreamBurst,
    runEvolutionCycle,
    startLiveVoice,
    stopLiveVoice,
    toggleMic,
    toggleCamera,
    flipCamera,
    toggleScreen,
    toggleYukiEyes,
    handleYukiEyeCanvas,
    toggleYukiFreeWill,
    letYukiSeeAndExploreNow,
    connectYukiMcp,
    startYukiOAuthSignIn,
    disconnectYukiMcp,
    signOutYukiMcp,
    connectGpuVlm,
    disconnectGpuVlm,
    resetThinkStreamMemory,
    connectUe5,
    disconnectUe5,
    toggleSpatialAudio,
    cycleWeather,
    enableOsNotifications,
    searchVectorMemories,
    clearAllMemory,
    loadVrm,
    clearVrm,
    clearChat,
    getVocalAmplitude: () => playerRef.current?.getAmplitude() ?? 0,
  };
}
