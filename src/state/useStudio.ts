import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrainAction, ChatTurn, EntityId, Speaker, WorldCommand } from '../../shared/types';
import { LiveAudioPlayer, MicStreamer } from '../live/audioPipeline';
import { YukiLiveSession, type LiveConnectionState } from '../live/liveSession';
import { spatialAudio } from '../live/spatialAudio';
import { LiveStreamObserver } from '../live/streamObserver';
import { VideoStreamManager, type VisionSource } from '../live/videoPipeline';
import { connectMCP, sharedMCP, type MCPStatus } from '../mcp';
import { externalMcpVisitor, type VisitorConnection } from '../mcp/mcpVisitors';
import { UE5PixelStreamClient, type Ue5StreamState } from '../streaming/ue5Bridge';
import type { WeatherTheme } from '../world/AtmosphereSky';
import { commandYukiEmote, commandYukiGoTo } from '../world/autonomousAi';
import { askBrain, fetchServerLiveToken } from './brainClient';
import {
  DEFAULT_SETTINGS,
  useStoredState,
  type StudioMessage,
  type StudioSettings,
} from './storage';

const MAX_MESSAGES = 200;
const MAX_UNPROMPTED_STREAK = 2;
const ZOHAR_TRIGGER =
  /\b(build|building|code|coding|app|project|mcp|video|stream|3d|stuck|bug|error|broken|upgrade|zohar|plan|help|how do i)\b/i;

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function localTimeText(): string {
  return new Date().toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' });
}

function toTurns(messages: StudioMessage[]): ChatTurn[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content,
    speakerName: m.speakerName,
  }));
}

function trailingUnpromptedCount(messages: StudioMessage[]): number {
  let count = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') break;
    if (messages[i].unprompted) count += 1;
  }
  return count;
}

export interface AnimateSoulExport {
  app: 'Animate';
  version: 2;
  exportedAt: string;
  memory: string[];
  messages: StudioMessage[];
}

export function useStudio() {
  const [settings, setSettings] = useStoredState<StudioSettings>('settings', DEFAULT_SETTINGS);
  const [messages, setMessages] = useStoredState<StudioMessage[]>('messages', []);
  const [memory, setMemory] = useStoredState<string[]>('memory', []);

  const [liveState, setLiveState] = useState<LiveConnectionState>('disconnected');
  const [liveDetail, setLiveDetail] = useState<string>('');
  const [visionSource, setVisionSource] = useState<VisionSource>('none');
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [micOn, setMicOn] = useState(false);

  const [thinking, setThinking] = useState<EntityId | 'visitor' | null>(null);
  const [speaking, setSpeaking] = useState<EntityId | 'visitor' | null>(null);
  const [brainMode, setBrainMode] = useState<'gemini' | 'external' | 'offline' | null>(null);
  const [aiDialogueActive, setAiDialogueActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [liveCaption, setLiveCaption] = useState<{ speaker: 'user' | 'yuki'; text: string } | null>(
    null,
  );
  const [zoharWhisper, setZoharWhisper] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<MCPStatus>({
    status: 'disconnected',
    message: 'MCP not connected yet',
  });
  const [visitorState, setVisitorState] = useState<VisitorConnection>(externalMcpVisitor.getState());

  // UE5 Pixel Streaming Cloud GPU state
  const [ue5State, setUe5State] = useState<Ue5StreamState>('disconnected');
  const [ue5Detail, setUe5Detail] = useState('');
  const [ue5Stream, setUe5Stream] = useState<MediaStream | null>(null);

  const [vrmUrl, setVrmUrl] = useState<string | null>(null);
  const [vrmName, setVrmName] = useState<string | null>(null);

  const messagesRef = useRef(messages);
  const memoryRef = useRef(memory);
  const settingsRef = useRef(settings);
  const visionSourceRef = useRef(visionSource);
  const visitorRef = useRef(visitorState);
  const busyRef = useRef(false);
  const aiDialogueActiveRef = useRef(false);
  const lastActivityRef = useRef(Date.now());
  const textSpeakTimerRef = useRef<number | null>(null);
  const liveTurnCounterRef = useRef(0);

  const playerRef = useRef<LiveAudioPlayer | null>(null);
  const micRef = useRef<MicStreamer | null>(null);
  const videoRef = useRef<VideoStreamManager | null>(null);
  const observerRef = useRef<LiveStreamObserver | null>(null);
  const sessionRef = useRef<YukiLiveSession | null>(null);
  const ue5Ref = useRef<UE5PixelStreamClient | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    memoryRef.current = memory;
  }, [memory]);
  useEffect(() => {
    settingsRef.current = settings;
    videoRef.current?.setFps(settings.videoFps);
    spatialAudio.setWeather(settings.weather);
  }, [settings]);
  useEffect(() => {
    visionSourceRef.current = visionSource;
  }, [visionSource]);
  useEffect(() => {
    visitorRef.current = visitorState;
  }, [visitorState]);

  if (!playerRef.current && typeof window !== 'undefined') {
    playerRef.current = new LiveAudioPlayer((isPlaying) => {
      setSpeaking((prev) => (isPlaying ? 'yuki' : prev === 'yuki' ? null : prev));
    });
  }
  if (!micRef.current && typeof window !== 'undefined') {
    micRef.current = new MicStreamer();
  }
  if (!videoRef.current && typeof window !== 'undefined') {
    videoRef.current = new VideoStreamManager();
  }
  if (!observerRef.current && typeof window !== 'undefined') {
    observerRef.current = new LiveStreamObserver();
  }
  if (!ue5Ref.current && typeof window !== 'undefined') {
    ue5Ref.current = new UE5PixelStreamClient({
      onStateChange: (st, det) => {
        setUe5State(st);
        setUe5Detail(det ?? '');
      },
      onRemoteStream: (stream) => setUe5Stream(stream),
    });
  }

  const pushMessage = useCallback(
    (
      role: Speaker,
      content: string,
      opts?: {
        speakerName?: string;
        unprompted?: boolean;
        live?: boolean;
        dialogue?: boolean;
        provider?: string;
      },
    ) => {
      const msg: StudioMessage = {
        id: makeId(role),
        role,
        speakerName: opts?.speakerName,
        content,
        createdAt: Date.now(),
        unprompted: opts?.unprompted,
        live: opts?.live,
        dialogue: opts?.dialogue,
        provider: opts?.provider,
      };
      messagesRef.current = [...messagesRef.current, msg].slice(-MAX_MESSAGES);
      setMessages(messagesRef.current);
      return msg;
    },
    [setMessages],
  );

  const applyWorldCommand = useCallback(
    (cmd?: WorldCommand) => {
      if (!cmd) return;
      if (cmd.goTo) commandYukiGoTo(cmd.goTo);
      if (cmd.emote) commandYukiEmote(cmd.emote);
      if (cmd.weather) {
        setSettings((prev) => ({ ...prev, weather: cmd.weather as WeatherTheme }));
      }
      ue5Ref.current?.sendUiInteraction({ type: 'world_action', ...cmd });
    },
    [setSettings],
  );

  const animateSpeech = useCallback((who: EntityId | 'visitor', text: string) => {
    if (textSpeakTimerRef.current) window.clearTimeout(textSpeakTimerRef.current);
    setSpeaking(who);
    ue5Ref.current?.sendUiInteraction({ type: 'yuki_speech', who, text, speaking: true });

    if (
      settingsRef.current.browserVoiceFallback &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.pitch = who === 'yuki' ? 1.25 : who === 'visitor' ? 1.0 : 0.82;
      u.rate = who === 'yuki' ? 1.05 : 0.96;
      u.onend = () => setSpeaking((curr) => (curr === who ? null : curr));
      u.onerror = () => setSpeaking((curr) => (curr === who ? null : curr));
      window.speechSynthesis.speak(u);
      return;
    }

    textSpeakTimerRef.current = window.setTimeout(
      () => setSpeaking((curr) => (curr === who ? null : curr)),
      Math.min(6200, 900 + text.length * 40),
    );
  }, []);

  const runZoharUpgrade = useCallback(async () => {
    try {
      const result = await askBrain(
        {
          action: 'upgrade_yuki',
          entity: 'zohar',
          history: toTurns(messagesRef.current),
          memory: memoryRef.current,
          visionActive: visionSourceRef.current !== 'none',
          mcpToolNames: sharedMCP.getTools().map((t) => t.name),
        },
        {
          geminiKey: settingsRef.current.geminiKey,
          model: settingsRef.current.textModel,
        },
      );
      if (result.memory) setMemory(result.memory);
      if (result.whisper) {
        setZoharWhisper(result.whisper);
        sessionRef.current?.sendZoharWhisper(result.whisper);
        window.setTimeout(() => {
          setZoharWhisper((curr) => (curr === result.whisper ? null : curr));
        }, 7000);
      }
    } catch (err) {
      console.warn('[Zohar] Upgrade skipped:', err);
    }
  }, [setMemory]);

  const runTextEntity = useCallback(
    async (
      entity: EntityId,
      action: BrainAction,
      opts?: {
        unprompted?: boolean;
        dialogue?: boolean;
        dialogueTopic?: string;
        visionFrameBase64?: string;
      },
    ): Promise<string | undefined> => {
      setThinking(entity);
      try {
        const last = messagesRef.current[messagesRef.current.length - 1];
        const idleMinutes = last ? (Date.now() - last.createdAt) / 60000 : 0;
        const result = await askBrain(
          {
            action,
            entity,
            history: toTurns(messagesRef.current),
            memory: memoryRef.current,
            dialogueTopic: opts?.dialogueTopic,
            visitorName: visitorRef.current.connected ? visitorRef.current.name : undefined,
            visionFrameBase64: opts?.visionFrameBase64,
            visionActive: visionSourceRef.current !== 'none',
            mcpToolNames: sharedMCP.getTools().map((t) => t.name),
            idleMinutes,
            localTime: localTimeText(),
          },
          {
            geminiKey: settingsRef.current.geminiKey,
            model: settingsRef.current.textModel,
            zoharModel: settingsRef.current.zoharModel,
            externalZohar: settingsRef.current.externalZohar,
          },
        );
        setBrainMode(result.mode);
        if (result.worldCommand) applyWorldCommand(result.worldCommand);
        if (result.reply) {
          pushMessage(entity, result.reply, {
            unprompted: opts?.unprompted,
            dialogue: opts?.dialogue,
            provider: result.provider,
          });
          animateSpeech(entity, result.reply);
          return result.reply;
        }
        return undefined;
      } finally {
        setThinking(null);
      }
    },
    [animateSpeech, applyWorldCommand, pushMessage],
  );

  /** Calls the External MCP AI Visitor through its real MCP `tools/call` connector! */
  const runExternalMcpVisitorTurn = useCallback(
    async (promptToVisitor: string): Promise<string | undefined> => {
      if (!visitorRef.current.connected) return undefined;
      setThinking('visitor');
      try {
        const reply = await externalMcpVisitor.sendDialogueMessage(promptToVisitor);
        if (reply) {
          pushMessage('visitor', reply, {
            speakerName: visitorRef.current.name,
            dialogue: true,
            provider: `MCP:${visitorRef.current.talkToolName}`,
          });
          animateSpeech('visitor', reply);
          ue5Ref.current?.sendUiInteraction({
            type: 'mcp_visitor',
            name: visitorRef.current.name,
            text: reply,
          });
          return reply;
        }
        return undefined;
      } finally {
        setThinking(null);
      }
    },
    [animateSpeech, pushMessage],
  );

  /**
   * Reactive Live-Stream Watch-Party:
   * Captures a fresh live video frame (or uses the motion-triggered frame) and
   * makes BOTH Yuki and Zohar (plus any External MCP AI Visitor!) react directly
   * to what they see happening on your stream!
   */
  const reactToLiveStream = useCallback(
    async (providedFrame?: string) => {
      if (busyRef.current) return;
      const frame = providedFrame ?? observerRef.current?.captureFrame(videoRef.current?.getVideoElement() ?? null);
      if (!frame) {
        setError('Turn on Camera or Screen Share first so Yuki & Zohar can watch your stream!');
        return;
      }

      busyRef.current = true;
      setError(null);
      try {
        // Yuki turns to watch the computer screen and reacts to the live visual frame
        const yukiLine = await runTextEntity('yuki', 'stream_react', {
          dialogue: true,
          visionFrameBase64: frame,
        });

        // If an External MCP AI Visitor is in the world, share what Yuki just saw on stream!
        if (visitorRef.current.connected && yukiLine) {
          await runExternalMcpVisitorTurn(
            `You are visiting Yuki inside her 3D Animate studio watching a live video stream together. Yuki just reacted to what she saw on screen: "${yukiLine}". React naturally and respond directly to Yuki in 1-2 lively sentences!`,
          );
        } else {
          // Otherwise Zohar also sees the exact live video frame and reacts right back to Yuki!
          await runTextEntity('zohar', 'stream_react', {
            dialogue: true,
            visionFrameBase64: frame,
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Live stream reaction failed.');
      } finally {
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
    },
    [runExternalMcpVisitorTurn, runTextEntity],
  );

  // Automatic reactive stream observer whenever Camera or Screen Share is active
  useEffect(() => {
    const obs = observerRef.current;
    if (!obs) return;
    if (visionSource === 'none') {
      obs.stop();
      return;
    }

    obs.start({
      getVideo: () => videoRef.current?.getVideoElement() ?? null,
      isEnabled: () =>
        settingsRef.current.streamAutoReact &&
        !busyRef.current &&
        !aiDialogueActiveRef.current &&
        document.visibilityState === 'visible',
      onSceneChange: (frame) => {
        if (sessionRef.current?.isLive()) {
          // In Gemini Live mode, send the frame + nudge Yuki to react out loud!
          sessionRef.current.sendVideoFrame(frame);
          sessionRef.current.triggerAutonomousSpeech(
            'Something just changed on the live stream! React vividly to what you see on screen right now.',
          );
        } else {
          void reactToLiveStream(frame);
        }
      },
      cooldownMs: 16000,
    });

    return () => obs.stop();
  }, [visionSource, reactToLiveStream]);

  const stopAiDialogue = useCallback(() => {
    aiDialogueActiveRef.current = false;
    setAiDialogueActive(false);
  }, []);

  /**
   * Starts real multi-turn AI-to-AI Dialogue:
   * - If an External AI entered via MCP Portal: Yuki talks DIRECTLY with that External MCP AI!
   * - Otherwise: Yuki talks directly with Zohar (who can run on a second AI provider/model)!
   * If a live video stream is running, live frames are automatically shared so BOTH react to the stream!
   */
  const startAiDialogue = useCallback(
    async (topic?: string) => {
      if (aiDialogueActiveRef.current) {
        stopAiDialogue();
        return;
      }
      if (busyRef.current) return;

      aiDialogueActiveRef.current = true;
      setAiDialogueActive(true);
      busyRef.current = true;
      setError(null);

      const withVisitor = visitorRef.current.connected;
      const cleanTopic = topic?.trim() || undefined;
      pushMessage(
        'system',
        withVisitor
          ? `Cross-World MCP Dialogue · Yuki ↔ ${visitorRef.current.name} (via MCP)`
          : cleanTopic
            ? `AI-to-AI Link · Yuki ↔ Zohar on "${cleanTopic}"`
            : 'AI-to-AI Link · Yuki ↔ Zohar talking directly',
        { dialogue: true },
      );

      if (withVisitor) {
        commandYukiGoTo('visitor', `Meeting ${visitorRef.current.name}`);
      }

      try {
        for (let round = 0; round < 4; round += 1) {
          if (!aiDialogueActiveRef.current) break;

          // Capture live video frame if camera/screen is active so Yuki sees the stream!
          const liveFrame =
            visionSourceRef.current !== 'none'
              ? observerRef.current?.captureFrame(videoRef.current?.getVideoElement() ?? null) ??
                undefined
              : undefined;

          const yukiReply = await runTextEntity('yuki', 'dialogue', {
            dialogue: true,
            dialogueTopic: cleanTopic,
            visionFrameBase64: liveFrame,
          });
          if (!aiDialogueActiveRef.current) break;

          await new Promise<void>((r) => window.setTimeout(r, 1700));
          if (!aiDialogueActiveRef.current) break;

          let partnerReply: string | undefined;
          if (withVisitor && visitorRef.current.connected) {
            const prompt = liveFrame
              ? `You are visiting Yuki in her 3D Animate studio watching a live stream together. Yuki just said: "${yukiReply ?? 'Hey!'}". Respond naturally and reactively to Yuki in 1-2 sentences!`
              : `You are visiting Yuki inside her 3D Animate world via MCP. Yuki just said to you: "${yukiReply ?? 'Hey!'}". Reply directly to Yuki in 1-2 lively sentences!`;
            partnerReply = await runExternalMcpVisitorTurn(prompt);
          } else {
            partnerReply = await runTextEntity('zohar', 'dialogue', {
              dialogue: true,
              dialogueTopic: cleanTopic,
              visionFrameBase64: liveFrame,
            });
          }

          if (partnerReply && sessionRef.current?.isLive()) {
            sessionRef.current.sendZoharWhisper(`Your partner just said to you: "${partnerReply}"`);
          }

          if (!aiDialogueActiveRef.current) break;
          await new Promise<void>((r) => window.setTimeout(r, 1900));
        }

        if (aiDialogueActiveRef.current) void runZoharUpgrade();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'AI-to-AI dialogue encountered an error.');
      } finally {
        aiDialogueActiveRef.current = false;
        setAiDialogueActive(false);
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
    },
    [pushMessage, runExternalMcpVisitorTurn, runTextEntity, runZoharUpgrade, stopAiDialogue],
  );

  const stopLive = useCallback(() => {
    micRef.current?.stop();
    setMicOn(false);
    videoRef.current?.setFrameCallback(null);
    sessionRef.current?.disconnect();
    playerRef.current?.interrupt();
    setLiveState('disconnected');
    setLiveDetail('');
    setLiveCaption(null);
  }, []);

  const startLive = useCallback(async () => {
    setError(null);
    playerRef.current?.unlock();

    let apiKey = settingsRef.current.geminiKey.trim();
    let isEphemeralToken = false;
    let model = settingsRef.current.liveModel.trim() || undefined;

    if (!apiKey) {
      const serverToken = await fetchServerLiveToken(model);
      if (serverToken?.token) {
        apiKey = serverToken.token;
        isEphemeralToken = true;
        model = serverToken.model || model;
      } else {
        setError(
          serverToken?.error ||
            'To Go Live with continuous video & voice, paste your Gemini API key in Settings (or set GEMINI_API_KEY in .env locally).',
        );
        return false;
      }
    }

    const session = new YukiLiveSession({
      onStateChange: (state, detail) => {
        setLiveState(state);
        setLiveDetail(detail ?? '');
        if (state === 'live') {
          setBrainMode('gemini');
          setError(null);
        } else if (state === 'error' && detail) {
          setError(detail);
        } else if (state === 'disconnected') {
          micRef.current?.stop();
          setMicOn(false);
          videoRef.current?.setFrameCallback(null);
        }
      },
      onAudioChunk: (pcm24k) => playerRef.current?.enqueuePcm24k(pcm24k),
      onInterrupted: () => playerRef.current?.interrupt(),
      onUserTranscript: (text, final) => {
        lastActivityRef.current = Date.now();
        if (final) {
          pushMessage('user', text, { live: true });
          setLiveCaption((curr) => (curr?.speaker === 'user' ? null : curr));
        } else {
          setLiveCaption({ speaker: 'user', text });
        }
      },
      onYukiTranscript: (text, final) => {
        lastActivityRef.current = Date.now();
        if (final) {
          pushMessage('yuki', text, { live: true });
          setLiveCaption((curr) => (curr?.speaker === 'yuki' ? null : curr));
        } else {
          setLiveCaption({ speaker: 'yuki', text });
        }
      },
      onTurnComplete: () => {
        liveTurnCounterRef.current += 1;
        if (liveTurnCounterRef.current % 2 === 0) void runZoharUpgrade();
      },
      onToolCall: async (name, args) => {
        setThinking('zohar');
        pushMessage('system', `Zohar executed MCP tool "${name}" for Yuki`, { live: true });
        try {
          return await sharedMCP.callTool(name, args);
        } finally {
          setThinking(null);
        }
      },
    });

    sessionRef.current = session;

    try {
      await session.connect({
        apiKey,
        isEphemeralToken,
        model,
        memory: memoryRef.current,
        mcpTools: sharedMCP.getTools(),
        proactiveAudio: settingsRef.current.proactiveAudio,
        localTime: localTimeText(),
      });

      videoRef.current?.setFrameCallback((jpegBase64) => {
        session.sendVideoFrame(jpegBase64);
      });

      try {
        await micRef.current?.start((pcmBase64) => session.sendAudio(pcmBase64));
        setMicOn(true);
      } catch (micErr) {
        setMicOn(false);
        setLiveDetail(
          micErr instanceof Error ? `Live connected (mic off: ${micErr.message})` : 'Live connected (mic off)',
        );
      }
      return true;
    } catch {
      return false;
    }
  }, [pushMessage, runZoharUpgrade]);

  const toggleMic = useCallback(async () => {
    setError(null);
    if (micOn) {
      micRef.current?.stop();
      sessionRef.current?.sendAudioEnd();
      setMicOn(false);
      return;
    }
    try {
      await micRef.current?.start((pcmBase64) => sessionRef.current?.sendAudio(pcmBase64));
      setMicOn(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not access microphone.');
    }
  }, [micOn]);

  const stopVision = useCallback(() => {
    videoRef.current?.stop();
    setVisionSource('none');
    setVideoElement(null);
  }, []);

  const toggleCamera = useCallback(async () => {
    setError(null);
    if (visionSource === 'camera') {
      stopVision();
      return;
    }
    try {
      const video = await videoRef.current!.startCamera('user', () => {
        setVisionSource('none');
        setVideoElement(null);
      });
      videoRef.current!.setFps(settingsRef.current.videoFps);
      if (sessionRef.current?.isLive()) {
        videoRef.current!.setFrameCallback((jpeg) => sessionRef.current?.sendVideoFrame(jpeg));
      }
      setVisionSource('camera');
      setVideoElement(video);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start camera.');
    }
  }, [stopVision, visionSource]);

  const flipCamera = useCallback(async () => {
    if (visionSource !== 'camera') return;
    try {
      const video = await videoRef.current!.flipCamera(() => {
        setVisionSource('none');
        setVideoElement(null);
      });
      setVideoElement(video);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch camera.');
    }
  }, [visionSource]);

  const toggleScreen = useCallback(async () => {
    setError(null);
    if (visionSource === 'screen') {
      stopVision();
      return;
    }
    try {
      const video = await videoRef.current!.startScreen(() => {
        setVisionSource('none');
        setVideoElement(null);
      });
      videoRef.current!.setFps(settingsRef.current.videoFps);
      if (sessionRef.current?.isLive()) {
        videoRef.current!.setFrameCallback((jpeg) => sessionRef.current?.sendVideoFrame(jpeg));
      }
      setVisionSource('screen');
      setVideoElement(video);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Screen sharing was cancelled or unavailable.');
    }
  }, [stopVision, visionSource]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      if (aiDialogueActiveRef.current) stopAiDialogue();
      lastActivityRef.current = Date.now();
      setError(null);

      if (sessionRef.current?.isLive()) {
        pushMessage('user', text, { live: true });
        sessionRef.current.sendText(text);
        if (/\bzohar\b/i.test(text)) void runTextEntity('zohar', 'reply');
        return;
      }

      if (busyRef.current) return;
      busyRef.current = true;
      pushMessage('user', text);

      // Attach live stream frame if camera/screen is on so Yuki & Zohar SEE what you're asking about!
      const liveFrame =
        visionSourceRef.current !== 'none'
          ? observerRef.current?.captureFrame(videoRef.current?.getVideoElement() ?? null) ?? undefined
          : undefined;

      const userCount = messagesRef.current.filter((m) => m.role === 'user').length;
      const onlyZohar = /\bzohar\b/i.test(text) && !/\byuki\b/i.test(text);
      const zoharJoins = onlyZohar || ZOHAR_TRIGGER.test(text) || userCount % 3 === 0;
      const queue: EntityId[] = onlyZohar ? ['zohar'] : zoharJoins ? ['yuki', 'zohar'] : ['yuki'];

      try {
        for (const entity of queue) {
          await runTextEntity(entity, 'reply', { visionFrameBase64: liveFrame });
        }
        if (userCount % 3 === 0) void runZoharUpgrade();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Something went wrong talking to Yuki.');
      } finally {
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
    },
    [pushMessage, runTextEntity, runZoharUpgrade, stopAiDialogue],
  );

  const initiateConversation = useCallback(async () => {
    if (busyRef.current) return;

    if (sessionRef.current?.isLive()) {
      const topic = memoryRef.current[memoryRef.current.length - 1];
      sessionRef.current.triggerAutonomousSpeech(
        visionSourceRef.current !== 'none'
          ? 'Look at what is on the live video feed right now and react naturally.'
          : topic
            ? `Follow up naturally on "${topic}".`
            : 'Check in like a best friend after a brief silence.',
      );
      lastActivityRef.current = Date.now();
      return;
    }

    busyRef.current = true;
    try {
      commandYukiGoTo('center', 'Walking over to say hi');
      await runTextEntity('yuki', 'initiate', { unprompted: true });
    } catch (err) {
      console.warn('[Animate] Talk-first skipped:', err);
    } finally {
      busyRef.current = false;
      lastActivityRef.current = Date.now();
    }
  }, [runTextEntity]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const last = messagesRef.current[messagesRef.current.length - 1];
      const awayMinutes = last ? (Date.now() - last.createdAt) / 60000 : Infinity;
      if (!last || (settingsRef.current.talkFirst && awayMinutes >= 20)) {
        void initiateConversation();
      }
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [initiateConversation]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const s = settingsRef.current;
      if (!s.talkFirst || busyRef.current || aiDialogueActiveRef.current || document.visibilityState !== 'visible') {
        return;
      }
      const msgs = messagesRef.current;
      if (msgs.length === 0 || trailingUnpromptedCount(msgs) >= MAX_UNPROMPTED_STREAK) return;
      const quietMs = Date.now() - Math.max(lastActivityRef.current, msgs[msgs.length - 1].createdAt);
      const targetMs = s.idleMinutes * 60000 * (0.85 + Math.random() * 0.45);
      if (quietMs >= targetMs) void initiateConversation();
    }, 15000);
    return () => window.clearInterval(id);
  }, [initiateConversation]);

  useEffect(() => {
    return () => {
      aiDialogueActiveRef.current = false;
      micRef.current?.stop();
      videoRef.current?.stop();
      observerRef.current?.stop();
      sessionRef.current?.disconnect();
      ue5Ref.current?.disconnect();
      playerRef.current?.dispose();
    };
  }, []);

  const handleConnectMCP = useCallback(async (url?: string, token?: string) => {
    const status = await connectMCP(url ?? settingsRef.current.mcpUrl, token ?? settingsRef.current.mcpToken);
    setMcpStatus(status);
    return status;
  }, []);

  const connectExternalVisitor = useCallback(
    async (params?: { url?: string; token?: string; name?: string; tool?: string }) => {
      const res = await externalMcpVisitor.connect({
        url: params?.url ?? settingsRef.current.visitorMcpUrl,
        token: params?.token ?? settingsRef.current.visitorMcpToken,
        preferredName: params?.name ?? settingsRef.current.visitorMcpName,
        preferredTool: params?.tool ?? settingsRef.current.visitorMcpTool,
      });
      setVisitorState(res);
      if (res.connected) {
        spatialAudio.playChime(587.33);
        commandYukiGoTo('visitor', `Greeting ${res.name}`);
        pushMessage('system', `Dimensional MCP Portal opened — ${res.name} entered Yuki's world!`);
      }
      return res;
    },
    [pushMessage],
  );

  const disconnectExternalVisitor = useCallback(() => {
    externalMcpVisitor.disconnect();
    setVisitorState(externalMcpVisitor.getState());
  }, []);

  const connectUe5 = useCallback((url?: string) => {
    const target = (url ?? settingsRef.current.ue5SignallingUrl).trim();
    ue5Ref.current?.connect(target);
  }, []);

  const disconnectUe5 = useCallback(() => {
    ue5Ref.current?.disconnect();
  }, []);

  const toggleSpatialAudio = useCallback(() => {
    const next = !settingsRef.current.spatialAudioOn;
    spatialAudio.setEnabled(next);
    spatialAudio.setWeather(settingsRef.current.weather);
    setSettings((prev) => ({ ...prev, spatialAudioOn: next }));
  }, [setSettings]);

  const cycleWeather = useCallback(() => {
    const order: WeatherTheme[] = ['cyber_night', 'golden_dusk', 'neon_rain', 'sakura_dawn'];
    setSettings((prev) => {
      const idx = order.indexOf(prev.weather);
      const next = order[(idx + 1) % order.length];
      spatialAudio.setWeather(next);
      return { ...prev, weather: next };
    });
  }, [setSettings]);

  const loadVrmFile = useCallback((file: File) => {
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
    window.setTimeout(() => void initiateConversation(), 400);
  }, [initiateConversation, setMessages]);

  const exportSoul = useCallback((): AnimateSoulExport => {
    return {
      app: 'Animate',
      version: 2,
      exportedAt: new Date().toISOString(),
      memory: memoryRef.current,
      messages: messagesRef.current,
    };
  }, []);

  const importSoul = useCallback(
    (data: unknown): boolean => {
      const parsed = data as Partial<AnimateSoulExport>;
      if (!parsed || parsed.app !== 'Animate' || !Array.isArray(parsed.messages) || !Array.isArray(parsed.memory)) {
        return false;
      }
      messagesRef.current = parsed.messages.slice(-MAX_MESSAGES);
      setMessages(messagesRef.current);
      setMemory(parsed.memory.filter((m): m is string => typeof m === 'string'));
      return true;
    },
    [setMemory, setMessages],
  );

  const getVocalAmplitude = useCallback((): number => {
    const liveAmp = playerRef.current?.getAmplitude() ?? 0;
    return liveAmp > 0.01 ? liveAmp : 0;
  }, []);

  const noteActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  return {
    settings,
    setSettings,
    messages,
    memory,
    setMemory,
    liveState,
    liveDetail,
    visionSource,
    videoElement,
    micOn,
    thinking,
    speaking,
    brainMode,
    aiDialogueActive,
    error,
    setError,
    liveCaption,
    zoharWhisper,
    mcpStatus,
    visitorState,
    ue5State,
    ue5Detail,
    ue5Stream,
    vrmUrl,
    vrmName,
    startLive,
    stopLive,
    startAiDialogue,
    stopAiDialogue,
    reactToLiveStream,
    toggleMic,
    toggleCamera,
    flipCamera,
    toggleScreen,
    stopVision,
    sendMessage,
    initiateConversation,
    connectMCP: handleConnectMCP,
    connectExternalVisitor,
    disconnectExternalVisitor,
    connectUe5,
    disconnectUe5,
    toggleSpatialAudio,
    cycleWeather,
    loadVrmFile,
    clearVrm,
    clearChat,
    exportSoul,
    importSoul,
    getVocalAmplitude,
    noteActivity,
  };
}
