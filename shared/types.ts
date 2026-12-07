export type CharacterId = 'yuki' | 'ezer';
export type Speaker = CharacterId | 'user';

export interface ChatTurn {
  role: Speaker;
  content: string;
}

/**
 * reply    - the character answers the conversation so far
 * initiate - the character talks first, without being asked
 * reflect  - Ezer reviews the chat and updates long-term memory notes
 */
export type BrainAction = 'reply' | 'initiate' | 'reflect';

export interface BrainRequest {
  action: BrainAction;
  character: CharacterId;
  history: ChatTurn[];
  memory: string[];
  /** Minutes since the user last said something (used by "initiate"). */
  idleMinutes?: number;
  /** Local time label from the user's device, e.g. "Monday 9:41 PM". */
  localTime?: string;
}

export interface BrainResult {
  reply?: string;
  memory?: string[];
  mode: 'gemini' | 'placeholder';
}
