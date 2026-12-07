export type EntityId = 'yuki' | 'zohar';
export type Speaker = EntityId | 'user' | 'system';

export interface ChatTurn {
  role: Speaker;
  content: string;
}

export type BrainAction = 'reply' | 'initiate' | 'reflect' | 'upgrade_yuki' | 'dialogue';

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
  /** Optional topic when Yuki and Zohar talk directly to each other. */
  dialogueTopic?: string;
  /** True when the user's live camera or screen is currently streaming. */
  visionActive?: boolean;
  /** Short description of active MCP tools Yuki can use. */
  mcpToolNames?: string[];
  idleMinutes?: number;
  localTime?: string;
}

export interface BrainResult {
  reply?: string;
  memory?: string[];
  /** Private upgrade whisper Zohar sends to sharpen Yuki's live awareness. */
  whisper?: string;
  /** Which AI engine generated this turn (e.g. "gemini", "external-ai", "offline"). */
  provider?: string;
  mode: 'gemini' | 'external' | 'offline';
}

export interface LiveTokenResponse {
  token?: string;
  model?: string;
  error?: string;
}
