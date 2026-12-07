import { useEffect, useState } from 'react';
import type { ExternalAiConfig, Speaker } from '../../shared/types';
import type { WeatherTheme } from '../world/AtmosphereSky';
import type { GpuQualityMode } from '../world/gpuTelemetry';

export interface StudioMessage {
  id: string;
  role: Speaker;
  speakerName?: string;
  content: string;
  createdAt: number;
  unprompted?: boolean;
  live?: boolean;
  dialogue?: boolean;
  provider?: string;
}

export interface StudioSettings {
  geminiKey: string;
  liveModel: string;
  textModel: string;
  zoharModel: string;
  externalZohar: ExternalAiConfig;
  gpuMode: GpuQualityMode;
  weather: WeatherTheme;
  spatialAudioOn: boolean;
  streamAutoReact: boolean;
  talkFirst: boolean;
  idleMinutes: number;
  proactiveAudio: boolean;
  videoFps: number;
  mcpUrl: string;
  mcpToken: string;
  visitorMcpUrl: string;
  visitorMcpToken: string;
  visitorMcpName: string;
  visitorMcpTool: string;
  ue5SignallingUrl: string;
  browserVoiceFallback: boolean;
}

export const DEFAULT_SETTINGS: StudioSettings = {
  geminiKey: '',
  liveModel: '',
  textModel: '',
  zoharModel: '',
  externalZohar: {
    endpointUrl: '',
    apiKey: '',
    model: '',
  },
  gpuMode: 'auto',
  weather: 'cyber_night',
  spatialAudioOn: false,
  streamAutoReact: true,
  talkFirst: true,
  idleMinutes: 3,
  proactiveAudio: true,
  videoFps: 1.5,
  mcpUrl: '',
  mcpToken: '',
  visitorMcpUrl: '',
  visitorMcpToken: '',
  visitorMcpName: '',
  visitorMcpTool: '',
  ue5SignallingUrl: '',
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
