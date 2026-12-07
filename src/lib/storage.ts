import { useEffect, useState } from 'react';
import type { Speaker } from '../../shared/types';

export interface Message {
  id: string;
  role: Speaker;
  content: string;
  /** Unix time in ms. */
  createdAt: number;
  /** True when Yuki or Ezer spoke first, without being asked. */
  unprompted?: boolean;
}

export interface Settings {
  geminiKey: string;
  model: string;
  voiceOn: boolean;
  talkFirst: boolean;
  /** Minutes of quiet before Yuki may talk first. */
  idleMinutes: number;
  mcpUrl: string;
  mcpToken: string;
}

export const DEFAULT_SETTINGS: Settings = {
  geminiKey: '',
  model: '',
  voiceOn: false,
  talkFirst: true,
  idleMinutes: 3,
  mcpUrl: '',
  mcpToken: '',
};

const PREFIX = 'animate.';

export function loadValue<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw) as T;
    if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
      return { ...fallback, ...parsed };
    }
    return parsed;
  } catch {
    return fallback;
  }
}

export function saveValue<T>(key: string, value: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage full or blocked (private mode). The app keeps working in memory.
  }
}

/** useState that is saved in this browser, so Yuki remembers after a reload. */
export function usePersistentState<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => loadValue(key, fallback));
  useEffect(() => {
    saveValue(key, value);
  }, [key, value]);
  return [value, setValue] as const;
}
