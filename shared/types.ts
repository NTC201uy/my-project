export type EntityId = 'yuki' | 'zohar';
export type Speaker = EntityId | 'visitor' | 'user' | 'system';

export interface ChatTurn {
  role: Speaker;
  content: string;
  speakerName?: string;
}

export type BrainAction =
  | 'reply'
  | 'initiate'
  | 'reflect'
  | 'upgrade_yuki'
  | 'dialogue'
  | 'stream_react';

export interface ExternalAiConfig {
  endpointUrl?: string;
  apiKey?: string;
  model?: string;
}

export interface BrainRequest {
  action: BrainAction;
  entity: EntityId;
  history: ChatTurn[];
  memory: string[];
  /** Optional topic when Yuki and Zohar (or an external MCP AI) talk directly. */
  dialogueTopic?: string;
  /** Name of the connected external MCP AI visitor if present in the world. */
  visitorName?: string;
  /** Live JPEG frame from camera/screen so Yuki & Zohar actually SEE what's on stream! */
  visionFrameBase64?: string;
  /** True when the user's live camera or screen is currently streaming. */
  visionActive?: boolean;
  /** Short description of active MCP tools Yuki can use. */
  mcpToolNames?: string[];
  idleMinutes?: number;
  localTime?: string;
}

export interface WorldCommand {
  goTo?: 'studio' | 'computer' | 'terrace' | 'visitor' | 'center' | 'orb';
  emote?: 'wave' | 'sit' | 'work' | 'excited';
  weather?: 'cyber_night' | 'golden_dusk' | 'neon_rain' | 'sakura_dawn';
}

export interface BrainResult {
  reply?: string;
  memory?: string[];
  /** Private upgrade whisper Zohar sends to sharpen Yuki's live awareness. */
  whisper?: string;
  /** Optional embodied world action parsed from Yuki's intent! */
  worldCommand?: WorldCommand;
  /** Which AI engine generated this turn (e.g. "gemini", "external-ai", "offline"). */
  provider?: string;
  mode: 'gemini' | 'external' | 'offline';
}

export interface LiveTokenResponse {
  token?: string;
  model?: string;
  error?: string;
}
