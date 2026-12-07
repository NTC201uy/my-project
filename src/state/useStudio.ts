import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrainAction, ChatTurn, EntityId, Speaker } from '../../shared/types';
import { LiveAudioPlayer, MicStreamer } from '../live/audioPipeline';
import { YukiLiveSession, type LiveConnectionState } from '../live/liveSession';
import { VideoStreamManager, type VisionSource } from '../live/videoPipeline';
import { connectMCP, sharedMCP, type MCPStatus } from '../mcp';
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
  return messages.map((m) => ({ role: m.role, content: m.content }));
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

  const [thinking, setThinking] = useState<EntityId | null>(null);
  const [speaking, setSpeaking] = useState<EntityId | null>(null);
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
  const [vrmUrl, setVrmUrl] = useState<string | null>(null);
  const [vrmName, setVrmName] = useState<string | null>(null);

  // Refs for stable callbacks and 60fps animation reads without React re-renders.
  const messagesRef = useRef(messages);
  const memoryRef = useRef(memory);
  const settingsRef = useRef(settings);
  const visionSourceRef = useRef(visionSource);
  const busyRef = useRef(false);
  const aiDialogueActiveRef = useRef(false);
  const lastActivityRef = useRef(Date.now());
  const textSpeakTimerRef = useRef<number | null>(null);
  const liveTurnCounterRef = useRef(0);

  const playerRef = useRef<LiveAudioPlayer | null>(null);
  const micRef = useRef<MicStreamer | null>(null);
  const videoRef = useRef<VideoStreamManager | null>(null);
  const sessionRef = useRef<YukiLiveSession | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    memoryRef.current = memory;
  }, [memory]);
  useEffect(() => {
    settingsRef.current = settings;
    videoRef.current?.setFps(settings.videoFps);
  }, [settings]);
  useEffect(() => {
    visionSourceRef.current = visionSource;
  }, [visionSource]);

  // Lazy-init media managers once.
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

  const pushMessage = useCallback(
    (
      role: Speaker,
      content: string,
      opts?: { unprompted?: boolean; live?: boolean; dialogue?: boolean; provider?: string },
    ) => {
      const msg: StudioMessage = {
        id: makeId(role),
        role,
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
      if (result.memory) {
        setMemory(result.memory);
      }
      if (result.whisper) {
        setZoharWhisper(result.whisper);
        sessionRef.current?.sendZoharWhisper(result.whisper);
        window.setTimeout(() => {
          setZoharWhisper((curr) => (curr === result.whisper ? null : curr));
        }, 7000);
      }
    } catch (err) {
      console.warn('[Zohar] Background upgrade skipped:', err);
    }
  }, [setMemory]);

  const animateTextSpeech = useCallback((entity: EntityId, text: string) => {
    if (textSpeakTimerRef.current) window.clearTimeout(textSpeakTimerRef.current);
    setSpeaking(entity);

    if (
      settingsRef.current.browserVoiceFallback &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.pitch = entity === 'yuki' ? 1.25 : 0.85;
      u.rate = entity === 'yuki' ? 1.05 : 0.96;
      u.onend = () => setSpeaking((curr) => (curr === entity ? null : curr));
      u.onerror = () => setSpeaking((curr) => (curr === entity ? null : curr));
      window.speechSynthesis.speak(u);
      return;
    }

    textSpeakTimerRef.current = window.setTimeout(
      () => setSpeaking((curr) => (curr === entity ? null : curr)),
      Math.min(6500, 900 + text.length * 42),
    );
  }, []);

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

    // Resolve credentials: user's browser key OR server ephemeral token.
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
        const msg =
          serverToken?.error ||
          'To Go Live with continuous video & voice, paste your Gemini API key in Settings (or set GEMINI_API_KEY in .env locally).';
        setError(msg);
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
      onAudioChunk: (pcm24k) => {
        playerRef.current?.enqueuePcm24k(pcm24k);
      },
      onInterrupted: () => {
        playerRef.current?.interrupt();
      },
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
        // Every 2 live turns, Zohar quietly refines memory & whispers insights to Yuki.
        if (liveTurnCounterRef.current % 2 === 0) {
          void runZoharUpgrade();
        }
      },
      onToolCall: async (name, args) => {
        setThinking('zohar');
        pushMessage('system', `Zohar ran MCP tool "${name}" for Yuki`, { live: true });
        try {
          const result = await sharedMCP.callTool(name, args);
          return result;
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

      // Wire continuous video frame streaming into the live session.
      videoRef.current?.setFrameCallback((jpegBase64) => {
        session.sendVideoFrame(jpegBase64);
      });

      // Automatically open mic when going live (user can toggle mute anytime).
      try {
        await micRef.current?.start((pcmBase64) => {
          session.sendAudio(pcmBase64);
        });
        setMicOn(true);
      } catch (micErr) {
        setMicOn(false);
        setLiveDetail(
          micErr instanceof Error
            ? `Live connected (mic off: ${micErr.message})`
            : 'Live connected (mic off)',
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
      await micRef.current?.start((pcmBase64) => {
        sessionRef.current?.sendAudio(pcmBase64);
      });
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

  const runTextEntity = useCallback(
    async (
      entity: EntityId,
      action: BrainAction,
      opts?: { unprompted?: boolean; dialogue?: boolean; dialogueTopic?: string },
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
        if (result.reply) {
          pushMessage(entity, result.reply, {
            unprompted: opts?.unprompted,
            dialogue: opts?.dialogue,
            provider: result.provider,
          });
          animateTextSpeech(entity, result.reply);
          return result.reply;
        }
        return undefined;
      } finally {
        setThinking(null);
      }
    },
    [animateTextSpeech, pushMessage],
  );

  const stopAiDialogue = useCallback(() => {
    aiDialogueActiveRef.current = false;
    setAiDialogueActive(false);
  }, []);

  /** Starts a real multi-turn AI-to-AI conversation directly between Yuki and Zohar. */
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

      const cleanTopic = topic?.trim() || undefined;
      pushMessage(
        'system',
        cleanTopic
          ? `AI-to-AI Link opened · Yuki ↔ Zohar on "${cleanTopic}"`
          : 'AI-to-AI Link opened · Yuki ↔ Zohar talking directly',
        { dialogue: true },
      );

      const speakers: EntityId[] = ['yuki', 'zohar', 'yuki', 'zohar', 'yuki', 'zohar', 'yuki', 'zohar'];

      try {
        for (const speaker of speakers) {
          if (!aiDialogueActiveRef.current) break;

          const reply = await runTextEntity(speaker, 'dialogue', {
            dialogue: true,
            dialogueTopic: cleanTopic,
          });

          if (!aiDialogueActiveRef.current) break;

          // If Gemini Live is also active and Zohar just spoke, feed Zohar's line to Yuki live.
          if (speaker === 'zohar' && reply && sessionRef.current?.isLive()) {
            sessionRef.current.sendZoharWhisper(`Zohar just said to you: "${reply}"`);
          }

          // Natural conversational pacing between turns
          const waitMs = Math.min(4800, 1400 + (reply?.length ?? 40) * 26);
          await new Promise<void>((resolve) => {
            const t = window.setTimeout(resolve, waitMs);
            const check = window.setInterval(() => {
              if (!aiDialogueActiveRef.current) {
                window.clearTimeout(t);
                window.clearInterval(check);
                resolve();
              }
            }, 150);
            window.setTimeout(() => window.clearInterval(check), waitMs + 200);
          });
        }

        if (aiDialogueActiveRef.current) {
          void runZoharUpgrade();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'AI-to-AI dialogue hit an error.');
      } finally {
        aiDialogueActiveRef.current = false;
        setAiDialogueActive(false);
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
    },
    [pushMessage, runTextEntity, runZoharUpgrade, stopAiDialogue],
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      // Jumping in smoothly pauses any ongoing AI-to-AI dialogue so both respond to YOU.
      if (aiDialogueActiveRef.current) {
        stopAiDialogue();
      }

      lastActivityRef.current = Date.now();
      setError(null);

      // If connected to Gemini Live, send straight into the live session!
      if (sessionRef.current?.isLive()) {
        pushMessage('user', text, { live: true });
        sessionRef.current.sendText(text);
        // If the user explicitly asks Zohar while live, let Zohar chime in via text too.
        if (/\bzohar\b/i.test(text)) {
          void runTextEntity('zohar', 'reply');
        }
        return;
      }

      if (busyRef.current) return;
      busyRef.current = true;
      pushMessage('user', text);

      const userCount = messagesRef.current.filter((m) => m.role === 'user').length;
      const onlyZohar = /\bzohar\b/i.test(text) && !/\byuki\b/i.test(text);
      const zoharJoins = onlyZohar || ZOHAR_TRIGGER.test(text) || userCount % 3 === 0;
      const queue: EntityId[] = onlyZohar ? ['zohar'] : zoharJoins ? ['yuki', 'zohar'] : ['yuki'];

      try {
        for (const entity of queue) {
          await runTextEntity(entity, 'reply');
        }
        if (userCount % 3 === 0) {
          void runZoharUpgrade();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Something went wrong talking to Yuki.');
      } finally {
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
    },
    [pushMessage, runTextEntity, runZoharUpgrade],
  );

  const initiateConversation = useCallback(async () => {
    if (busyRef.current) return;

    if (sessionRef.current?.isLive()) {
      const topic = memoryRef.current[memoryRef.current.length - 1];
      const visionHint =
        visionSourceRef.current !== 'none'
          ? 'Look at what is on the live video feed right now and react naturally.'
          : topic
            ? `Follow up naturally on "${topic}".`
            : 'Check in like a best friend after a brief silence.';
      sessionRef.current.triggerAutonomousSpeech(visionHint);
      lastActivityRef.current = Date.now();
      return;
    }

    busyRef.current = true;
    try {
      await runTextEntity('yuki', 'initiate', { unprompted: true });
    } catch (err) {
      console.warn('[Animate] Talk-first skipped:', err);
    } finally {
      busyRef.current = false;
      lastActivityRef.current = Date.now();
    }
  }, [runTextEntity]);

  // First greeting or "welcome back" when opening the studio.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const last = messagesRef.current[messagesRef.current.length - 1];
      const awayMinutes = last ? (Date.now() - last.createdAt) / 60000 : Infinity;
      if (!last || (settingsRef.current.talkFirst && awayMinutes >= 20)) {
        void initiateConversation();
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [initiateConversation]);

  // Autonomous talk-first pulse: Yuki can speak first when quiet.
  useEffect(() => {
    const id = window.setInterval(() => {
      const s = settingsRef.current;
      if (!s.talkFirst || busyRef.current || document.visibilityState !== 'visible') return;
      const msgs = messagesRef.current;
      if (msgs.length === 0 || trailingUnpromptedCount(msgs) >= MAX_UNPROMPTED_STREAK) return;

      const quietMs = Date.now() - Math.max(lastActivityRef.current, msgs[msgs.length - 1].createdAt);
      const targetMs = s.idleMinutes * 60000 * (0.85 + Math.random() * 0.45);
      if (quietMs >= targetMs) {
        void initiateConversation();
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [initiateConversation]);

  // Cleanup media streams on unmount.
  useEffect(() => {
    return () => {
      aiDialogueActiveRef.current = false;
      micRef.current?.stop();
      videoRef.current?.stop();
      sessionRef.current?.disconnect();
      playerRef.current?.dispose();
    };
  }, []);

  const handleConnectMCP = useCallback(async (url?: string, token?: string) => {
    const status = await connectMCP(url ?? settingsRef.current.mcpUrl, token ?? settingsRef.current.mcpToken);
    setMcpStatus(status);
    return status;
  }, []);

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
    if (liveAmp > 0.01) return liveAmp;
    return 0;
  }, []);

  const getMicLevel = useCallback((): number => {
    return micRef.current?.getInputLevel() ?? 0;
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
    vrmUrl,
    vrmName,
    startLive,
    stopLive,
    startAiDialogue,
    stopAiDialogue,
    toggleMic,
    toggleCamera,
    flipCamera,
    toggleScreen,
    stopVision,
    sendMessage,
    initiateConversation,
    connectMCP: handleConnectMCP,
    loadVrmFile,
    clearVrm,
    clearChat,
    exportSoul,
    importSoul,
    getVocalAmplitude,
    getMicLevel,
    noteActivity,
  };
}
