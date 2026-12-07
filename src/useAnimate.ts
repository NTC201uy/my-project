import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrainAction, ChatTurn, CharacterId, Speaker } from '../shared/types';
import { askBrain } from './lib/brainClient';
import { speak, stopSpeaking } from './lib/voice';
import { DEFAULT_SETTINGS, usePersistentState, type Message, type Settings } from './lib/storage';

const MAX_SAVED_MESSAGES = 200;
const MAX_UNPROMPTED_IN_A_ROW = 2;
const BUILD_OR_STUCK =
  /\b(build|building|making|creating|coding|app|project|feature|idea|plan|stuck|bug|error|broken|help|how do i|should i)\b/i;

function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function toTurns(messages: Message[]): ChatTurn[] {
  return messages.map((m) => ({ role: m.role, content: m.content }));
}

function localTimeLabel(): string {
  return new Date().toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' });
}

function trailingUnprompted(messages: Message[]): number {
  let count = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') break;
    if (messages[i].unprompted) count += 1;
  }
  return count;
}

export interface SoulFile {
  app: 'Animate';
  version: 1;
  exportedAt: string;
  memory: string[];
  messages: Message[];
}

export function useAnimate() {
  const [settings, setSettings] = usePersistentState<Settings>('settings', DEFAULT_SETTINGS);
  const [messages, setMessages] = usePersistentState<Message[]>('messages', []);
  const [memory, setMemory] = usePersistentState<string[]>('memory', []);
  const [thinking, setThinking] = useState<CharacterId | null>(null);
  const [speaking, setSpeaking] = useState<CharacterId | null>(null);
  const [brainMode, setBrainMode] = useState<'gemini' | 'placeholder' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const messagesRef = useRef(messages);
  const memoryRef = useRef(memory);
  const settingsRef = useRef(settings);
  const busyRef = useRef(false);
  const lastActivityRef = useRef(Date.now());
  const speakTimerRef = useRef<number | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    memoryRef.current = memory;
  }, [memory]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const pushMessage = useCallback(
    (role: Speaker, content: string, unprompted = false): Message => {
      const message: Message = { id: newId(role), role, content, createdAt: Date.now(), unprompted };
      messagesRef.current = [...messagesRef.current, message].slice(-MAX_SAVED_MESSAGES);
      setMessages(messagesRef.current);
      return message;
    },
    [setMessages],
  );

  /** Makes the character's mouth move in the 3D world (and speak aloud if voice is on). */
  const performSpeech = useCallback((character: CharacterId, text: string) => {
    if (speakTimerRef.current) window.clearTimeout(speakTimerRef.current);
    if (settingsRef.current.voiceOn) {
      speak(text, character, {
        onStart: () => setSpeaking(character),
        onEnd: () => setSpeaking((current) => (current === character ? null : current)),
      });
      return;
    }
    // TODO (Later): Lip sync and voice will go here. For now the mouth
    // animates for roughly as long as it would take to say the line.
    setSpeaking(character);
    speakTimerRef.current = window.setTimeout(
      () => setSpeaking((current) => (current === character ? null : current)),
      Math.min(7000, 900 + text.length * 45),
    );
  }, []);

  const runCharacter = useCallback(
    async (character: CharacterId, action: BrainAction, unprompted = false) => {
      setThinking(character);
      try {
        const lastMessage = messagesRef.current[messagesRef.current.length - 1];
        const idleMinutes = lastMessage ? (Date.now() - lastMessage.createdAt) / 60000 : 0;
        const result = await askBrain(
          {
            action,
            character,
            history: toTurns(messagesRef.current),
            memory: memoryRef.current,
            idleMinutes,
            localTime: localTimeLabel(),
          },
          { geminiKey: settingsRef.current.geminiKey, model: settingsRef.current.model },
        );
        setBrainMode(result.mode);
        if (result.reply) {
          pushMessage(character, result.reply, unprompted);
          performSpeech(character, result.reply);
        }
      } finally {
        setThinking(null);
      }
    },
    [performSpeech, pushMessage],
  );

  /** Ezer quietly updates the shared memory in the background. */
  const reflect = useCallback(async () => {
    try {
      const result = await askBrain(
        {
          action: 'reflect',
          character: 'ezer',
          history: toTurns(messagesRef.current),
          memory: memoryRef.current,
        },
        { geminiKey: settingsRef.current.geminiKey, model: settingsRef.current.model },
      );
      if (result.memory) setMemory(result.memory);
    } catch (err) {
      console.warn('[Animate] Memory update skipped:', err);
    }
  }, [setMemory]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || busyRef.current) return;

      busyRef.current = true;
      lastActivityRef.current = Date.now();
      setError(null);
      stopSpeaking();
      pushMessage('user', text);

      const userCount = messagesRef.current.filter((m) => m.role === 'user').length;
      const talksToEzerOnly = /\bezer\b/i.test(text) && !/\byuki\b/i.test(text);
      const ezerJoins = talksToEzerOnly || BUILD_OR_STUCK.test(text) || userCount % 3 === 0;
      const speakers: CharacterId[] = talksToEzerOnly ? ['ezer'] : ezerJoins ? ['yuki', 'ezer'] : ['yuki'];

      try {
        for (const character of speakers) {
          await runCharacter(character, 'reply');
        }
        if (userCount % 4 === 0) void reflect();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Something went wrong.');
      } finally {
        busyRef.current = false;
        lastActivityRef.current = Date.now();
      }
    },
    [pushMessage, reflect, runCharacter],
  );

  /** Yuki decides to talk first. */
  const initiate = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      await runCharacter('yuki', 'initiate', true);
    } catch (err) {
      console.warn('[Animate] Yuki could not start a conversation:', err);
    } finally {
      busyRef.current = false;
      lastActivityRef.current = Date.now();
    }
  }, [runCharacter]);

  // Greeting when the app opens: an intro on the first visit, or "welcome back".
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const last = messagesRef.current[messagesRef.current.length - 1];
      const awayMinutes = last ? (Date.now() - last.createdAt) / 60000 : Infinity;
      if (!last || (settingsRef.current.talkFirst && awayMinutes >= 30)) {
        void initiate();
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [initiate]);

  // Yuki's free will (for now): she can talk first when things go quiet.
  useEffect(() => {
    const interval = window.setInterval(() => {
      const s = settingsRef.current;
      if (!s.talkFirst || busyRef.current || document.visibilityState !== 'visible') return;
      const msgs = messagesRef.current;
      if (msgs.length === 0 || trailingUnprompted(msgs) >= MAX_UNPROMPTED_IN_A_ROW) return;

      const quietFor = Date.now() - Math.max(lastActivityRef.current, msgs[msgs.length - 1].createdAt);
      // A little randomness so it feels like her choice, not a timer.
      const threshold = s.idleMinutes * 60000 * (0.8 + Math.random() * 0.6);
      if (quietFor >= threshold) void initiate();
    }, 15000);
    return () => window.clearInterval(interval);
  }, [initiate]);

  const noteActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  const clearChat = useCallback(() => {
    stopSpeaking();
    messagesRef.current = [];
    setMessages([]);
    setError(null);
    window.setTimeout(() => void initiate(), 400);
  }, [initiate, setMessages]);

  const exportSoul = useCallback((): SoulFile => {
    return {
      app: 'Animate',
      version: 1,
      exportedAt: new Date().toISOString(),
      memory: memoryRef.current,
      messages: messagesRef.current,
    };
  }, []);

  const importSoul = useCallback(
    (data: unknown): boolean => {
      const soul = data as Partial<SoulFile>;
      if (!soul || soul.app !== 'Animate' || !Array.isArray(soul.messages) || !Array.isArray(soul.memory)) {
        return false;
      }
      messagesRef.current = soul.messages.slice(-MAX_SAVED_MESSAGES);
      setMessages(messagesRef.current);
      setMemory(soul.memory.filter((m): m is string => typeof m === 'string'));
      return true;
    },
    [setMemory, setMessages],
  );

  return {
    settings,
    setSettings,
    messages,
    memory,
    setMemory,
    thinking,
    speaking,
    brainMode,
    error,
    sendMessage,
    noteActivity,
    clearChat,
    exportSoul,
    importSoul,
  };
}
