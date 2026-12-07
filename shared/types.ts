export type SpeakerRole = 'user' | 'zohar' | 'yuki_mcp' | 'system';

export interface ConversationTurn {
  role: SpeakerRole;
  content: string;
  speakerName?: string;
  timestamp?: number;
}

export type ZoharAction =
  | 'chat'
  | 'perceive_stream'
  | 'talk_to_yuki'
  | 'initiate'
  | 'extract_evolution';

export interface WorldAction {
  goTo?: 'studio' | 'computer' | 'terrace' | 'portal' | 'center' | 'orb';
  emote?: 'wave' | 'sit' | 'work' | 'excited';
  weather?: 'storm_meadow' | 'cyber_night' | 'golden_dusk' | 'neon_rain' | 'sakura_dawn';
}

export interface EvolutionProposal {
  id: string;
  createdAt: string;
  source: 'zohar_yuki_mcp' | 'live_vision' | 'user';
  category: 'runtime_behavior' | 'vision_tuning' | 'code_architecture' | 'memory';
  title: string;
  detail: string;
  appliedLive: boolean;
}

export interface ZoharRequest {
  action: ZoharAction;
  history: ConversationTurn[];
  memory: string[];
  /** Live upgrades previously learned from Zohar <-> Yuki conversations! */
  activeUpgrades: string[];
  /** Chronological burst of 1–8 frames captured from the 8 FPS temporal buffer. */
  visionFrames?: string[];
  /** Rolling summary of what the StreamingVLM engine has observed over the last minute. */
  streamTimeline?: string[];
  /** Motion/scene-cut trigger reason (e.g. "scene_cut", "motion_burst", "manual"). */
  visionEvent?: string;
  /** True ONLY when Yuki is genuinely connected through her external MCP connector. */
  yukiConnected: boolean;
  yukiName?: string;
  yukiMcpTools?: string[];
  dialogueTopic?: string;
  idleMinutes?: number;
  localTime?: string;
}

export interface ZoharResponse {
  reply?: string;
  /** Concise 1-line scene understanding written to the live Vision Telemetry ticker. */
  sceneUnderstanding?: string;
  memory?: string[];
  proposals?: EvolutionProposal[];
  worldAction?: WorldAction;
  mode: 'gemini' | 'streaming_vlm' | 'offline';
  provider?: string;
}
