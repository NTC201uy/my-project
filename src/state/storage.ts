import { useEffect, useState } from 'react';
import type { Speaker } from '../../shared/types';

export interface StudioMessage {
  id: string;
  role: Speaker;
  content: string;
  createdAt: number;
  unprompted?: boolean;
  live?: boolean;
}

export interface StudioSettings {
  geminiKey: string;
  liveModel: string;
  textModel: string;
  talkFirst: boolean;
  idleMinutes: number;
  proactiveAudio: boolean;
  videoFps: number;
  mcpUrl: string;
  mcpToken: string;
  browserVoiceFallback: boolean;
}

export const DEFAULT_SETTINGS: StudioSettings = {
  geminiKey: '',
  liveModel: '',
  textModel: '',
  talkFirst: true,
  idleMinutes: 3,
  proactiveAudio: true,
  videoFps: 1.5,
  mcpUrl: '',
  mcpToken: '',
  browserVoiceFallback: false,
};

const PREFIX = 'animate.v2.';

export function loadStored<T>(key: string, fallback: T): T {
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

export function saveStored<T>(key: string, value: T): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // private browsing or quota full
  }
}

export function useStoredState<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => loadStored(key, fallback));
  useEffect(() => {
    saveStored(key, value);
  }, [key, value]);
  return [value, setValue] as const;
}
