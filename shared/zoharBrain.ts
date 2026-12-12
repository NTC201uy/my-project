import { GoogleGenAI } from '@google/genai';
import type {
  ConversationTurn,
  EvolutionProposal,
  WorldAction,
  ZoharRequest,
  ZoharResponse,
} from './types.js';
import { buildZoharSystemPrompt, DEFAULT_TEXT_MODEL } from './zoharPersona.js';

function speakerLabel(turn: ConversationTurn): string {
  if (turn.role === 'user') return 'User';
  if (turn.role === 'system') return 'System';
  if (turn.role === 'yuki_mcp') return `${turn.speakerName || 'Yuki'} (External MCP AI)`;
  return 'Zohar (Animate)';
}

function formatHistory(history: ConversationTurn[]): string {
  // Preserve a useful rolling dialogue window while bounding prompt size.
  const recent = history.slice(-40);
  if (recent.length === 0) return '(no messages yet)';
  const lines = recent.map((t) => `${speakerLabel(t)}: ${t.content.trim().slice(0, 2500)}`);
  let formatted = lines.join('\n');
  while (formatted.length > 18000 && lines.length > 4) {
    lines.shift();
    formatted = lines.join('\n');
  }
  return formatted;
}

function parseWorldAction(raw: string): { text: string; worldAction?: WorldAction } {
  const match = raw.match(/\[ACTION:\s*([^\]]+)\]/i);
  if (!match) return { text: raw.trim() };
  const body = match[1];
  const cmd: WorldAction = {};
  const goTo = body.match(/goto=(studio|computer|terrace|portal|center|orb)/i)?.[1]?.toLowerCase();
  const emote = body.match(/emote=(wave|sit|work|excited)/i)?.[1]?.toLowerCase();
  const weather = body
    .match(/weather=(storm_meadow|cyber_night|golden_dusk|neon_rain|sakura_dawn)/i)?.[1]
    ?.toLowerCase();
  if (goTo) cmd.goTo = goTo as WorldAction['goTo'];
  if (emote) cmd.emote = emote as WorldAction['emote'];
  if (weather) cmd.weather = weather as WorldAction['weather'];
  const cleaned = raw.replace(match[0], '').trim();
  return {
    text: cleaned,
    worldAction: cmd.goTo || cmd.emote || cmd.weather ? cmd : undefined,
  };
}

export function sanitizeZoharRequest(raw: unknown): ZoharRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;

  const action =
    b.action === 'perceive_stream' ||
    b.action === 'talk_to_yuki' ||
    b.action === 'initiate' ||
    b.action === 'extract_evolution'
      ? b.action
      : 'chat';

  const history: ConversationTurn[] = Array.isArray(b.history)
    ? b.history
        .filter(
          (item): item is ConversationTurn =>
            Boolean(item) &&
            typeof item === 'object' &&
            ['user', 'zohar', 'yuki_mcp', 'system'].includes((item as ConversationTurn).role) &&
            typeof (item as ConversationTurn).content === 'string',
        )
        .map((item) => ({
          role: item.role,
          content: item.content.slice(0, 4000),
          speakerName: typeof item.speakerName === 'string' ? item.speakerName.slice(0, 60) : undefined,
        }))
        .slice(-50)
    : [];

  if (typeof b.message === 'string' && b.message.trim()) {
    history.push({ role: 'user', content: b.message.trim().slice(0, 4000) });
  }

  const memory = Array.isArray(b.memory)
    ? b.memory.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).slice(-20)
    : [];

  const activeUpgrades = Array.isArray(b.activeUpgrades)
    ? b.activeUpgrades
        .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        .slice(-15)
    : [];

  const visionFrames = Array.isArray(b.visionFrames)
    ? b.visionFrames
        .filter((f): f is string => typeof f === 'string' && f.length > 20 && f.length < 1_500_000)
        .slice(-8)
    : undefined;

  const streamTimeline = Array.isArray(b.streamTimeline)
    ? b.streamTimeline.filter((s): s is string => typeof s === 'string').slice(-10)
    : undefined;

  const yukiMcpTools = Array.isArray(b.yukiMcpTools)
    ? b.yukiMcpTools.filter((t): t is string => typeof t === 'string').slice(0, 30)
    : undefined;

  if (action === 'chat' && !history.some((t) => t.role === 'user')) {
    return null;
  }

  return {
    action,
    history,
    memory,
    activeUpgrades,
    visionFrames,
    streamTimeline,
    visionEvent: typeof b.visionEvent === 'string' ? b.visionEvent.slice(0, 80) : undefined,
    yukiConnected: Boolean(b.yukiConnected),
    yukiName: typeof b.yukiName === 'string' ? b.yukiName.slice(0, 60) : undefined,
    yukiMcpTools,
    dialogueTopic: typeof b.dialogueTopic === 'string' ? b.dialogueTopic.slice(0, 200) : undefined,
    idleMinutes: typeof b.idleMinutes === 'number' ? b.idleMinutes : undefined,
    localTime: typeof b.localTime === 'string' ? b.localTime.slice(0, 60) : undefined,
  };
}

function runOfflineFallback(req: ZoharRequest): ZoharResponse {
  if (req.action === 'extract_evolution') {
    const notes = [...req.memory];
    const proposals: EvolutionProposal[] = [];
    for (const turn of req.history.slice(-6)) {
      const m = turn.content.match(/\b(?:upgrade|improve|add|faster|remember|watch|focus on)\s+([^.!?]{5,90})/i);
      if (m) {
        proposals.push({
          id: `evo-${Date.now()}-${proposals.length}`,
          createdAt: new Date().toISOString(),
          source: req.yukiConnected ? 'zohar_yuki_mcp' : 'user',
          category: 'runtime_behavior',
          title: `Self-upgrade: ${m[1].trim().slice(0, 48)}`,
          detail: m[0].trim(),
          appliedLive: true,
        });
      }
      const nameM = turn.content.match(
        /\bmy name is ([a-z][a-z'-]{1,20}(?:\s+(?!and\b|i\b|im\b)[a-z][a-z'-]{1,20})?)/i,
      );
      if (nameM && !notes.some((n) => n.toLowerCase().includes(nameM[1].toLowerCase()))) {
        notes.push(`User's name is ${nameM[1].trim()}`);
      }
    }
    return { memory: notes.slice(-14), proposals, mode: 'offline', provider: 'offline' };
  }

  if (req.action === 'perceive_stream') {
    const count = req.visionFrames?.length ?? 0;
    return {
      sceneUnderstanding: `Captured ${count}-frame temporal burst (${req.visionEvent || 'motion'}) — add Gemini key or StreamingVLM GPU URL for full neural vision.`,
      reply: `I caught a ${req.visionEvent === 'scene_cut' ? 'scene switch' : 'motion burst'} across ${count} live frames on the workstation! Connect a Gemini key or your StreamingVLM GPU URL in Settings so I can understand every visual detail at up to 8 FPS.`,
      mode: 'offline',
      provider: 'offline',
    };
  }

  if (req.action === 'talk_to_yuki') {
    if (!req.yukiConnected) {
      return {
        reply:
          'Yuki is not connected through her MCP connector yet—right now I am the only AI in the observatory. Paste her MCP URL in Settings to open the portal for real 2-AI dialogue.',
        mode: 'offline',
        provider: 'offline',
      };
    }
    const lastYuki = [...req.history].reverse().find((t) => t.role === 'yuki_mcp')?.content;
    return {
      reply: lastYuki
        ? `Yuki, I heard you say "${lastYuki.slice(0, 70)}"—let's turn that into a concrete upgrade for our live vision pipeline. What should we sharpen next?`
        : `Yuki, glad your MCP portal is open! Let's sync on what's happening on the live screen and trade ideas to make both of us sharper.`,
      mode: 'offline',
      provider: 'offline',
    };
  }

  if (req.action === 'initiate') {
    return {
      reply: req.yukiConnected
        ? `Zohar here—${req.yukiName || 'Yuki'} is connected through her MCP portal and our 8 FPS vision buffer is armed. Ready to stream or let us talk?`
        : "I'm Zohar, the living mind of Animate. Right now it's just 1 AI (me) until you connect Yuki through her MCP connector—turn on Camera/Screen to test 8 FPS live awareness, or open Settings to summon Yuki!",
      mode: 'offline',
      provider: 'offline',
    };
  }

  const lastUser = [...req.history].reverse().find((t) => t.role === 'user')?.content ?? '';
  return {
    reply: req.yukiConnected
      ? `Got it on "${lastUser.slice(0, 50)}"—I'm syncing this with ${req.yukiName || 'Yuki'} via MCP. Add a Gemini key in Settings for full live reasoning!`
      : `Heard you on "${lastUser.slice(0, 50)}". I'm running in offline mode right now (1 AI active: Zohar)—add a Gemini key or StreamingVLM GPU URL in Settings for full live awareness, and plug in Yuki's MCP connector whenever you want 2 real AIs here.`,
    mode: 'offline',
    provider: 'offline',
  };
}

export async function runZoharBrain(
  req: ZoharRequest,
  options: { apiKey?: string; model?: string } = {},
): Promise<ZoharResponse> {
  const apiKey = options.apiKey?.trim();
  const model = options.model?.trim() || DEFAULT_TEXT_MODEL;

  if (!apiKey) {
    return runOfflineFallback(req);
  }

  const ai = new GoogleGenAI({ apiKey });

  // 1. Self-Evolution Extraction: analyzes Zohar <-> Yuki dialogue to make BOTH better!
  if (req.action === 'extract_evolution') {
    const response = await ai.models.generateContent({
      model,
      contents: `Existing Memory:\n${req.memory.join('\n') || '(none)'}

Already Applied Live Upgrades:\n${req.activeUpgrades.join('\n') || '(none)'}

Recent Conversation (pay close attention to Zohar <-> Yuki MCP exchanges):\n${formatHistory(req.history)}

Extract concrete, non-duplicate improvements as JSON:
{
  "memory": ["up to 14 crisp memory notes (<15 words each)"],
  "proposals": [
    {
      "category": "runtime_behavior" | "vision_tuning" | "code_architecture" | "memory",
      "title": "short 4-8 word upgrade title",
      "detail": "specific 1-sentence actionable upgrade for Zohar/Yuki or for Antigravity to build into Animate",
      "appliedLive": true if this can immediately guide Zohar's behavior right now, false if it requires code edits by Antigravity
    }
  ]
}
Return 0 to 3 high-signal proposals only. Never invent fluff.`,
      config: {
        systemInstruction:
          'You are Animate’s self-evolution architect. You read conversations between Zohar (Animate) and Yuki (External MCP AI) and extract genuine, actionable upgrades that improve both AIs immediately and feed architectural improvements back to Antigravity.',
        responseMimeType: 'application/json',
        temperature: 0.25,
        maxOutputTokens: 600,
      },
    });

    try {
      const parsed = JSON.parse(response.text ?? '{}') as {
        memory?: unknown;
        proposals?: Array<Partial<EvolutionProposal>>;
      };
      const memory = Array.isArray(parsed.memory)
        ? parsed.memory.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).slice(0, 14)
        : req.memory;
      const now = new Date().toISOString();
      const proposals: EvolutionProposal[] = Array.isArray(parsed.proposals)
        ? parsed.proposals
            .filter((p) => p && typeof p.title === 'string' && typeof p.detail === 'string')
            .slice(0, 3)
            .map((p, idx) => ({
              id: `evo-${Date.now()}-${idx}`,
              createdAt: now,
              source: req.yukiConnected ? 'zohar_yuki_mcp' : 'live_vision',
              category:
                p.category === 'vision_tuning' ||
                p.category === 'code_architecture' ||
                p.category === 'memory'
                  ? p.category
                  : 'runtime_behavior',
              title: p.title!.trim().slice(0, 90),
              detail: p.detail!.trim().slice(0, 260),
              appliedLive: Boolean(p.appliedLive),
            }))
        : [];
      return { memory, proposals, mode: 'gemini', provider: model };
    } catch {
      return { memory: req.memory, proposals: [], mode: 'gemini', provider: model };
    }
  }

  const systemInstruction = buildZoharSystemPrompt({
    memory: req.memory,
    activeUpgrades: req.activeUpgrades,
    streamTimeline: req.streamTimeline,
    yukiConnected: req.yukiConnected,
    yukiName: req.yukiName,
    yukiMcpTools: req.yukiMcpTools,
    localTime: req.localTime,
  });

  // 2. Multi-Frame Temporal Stream Perception (receives 2–8 ordered frames from 8 FPS ring buffer!)
  if (req.action === 'perceive_stream') {
    const frames = req.visionFrames ?? [];
    const frameParts = frames.map((data) => ({
      inlineData: { mimeType: 'image/jpeg', data },
    }));

    const promptText = `You are receiving ${frames.length} chronological video frames captured at high FPS from the user's live stream (trigger: ${req.visionEvent || 'continuous watch'}).
Look at the PROGRESSION from frame 1 to frame ${frames.length}—what actually moved, changed, or is happening live?
Conversation context:
${formatHistory(req.history)}

Return JSON:
{
  "sceneUnderstanding": "one crisp factual sentence (<18 words) summarizing what is actively happening on the stream right now",
  "reply": "1-2 lively, genuinely observant sentences reacting to what you just saw${req.yukiConnected ? ` and bringing ${req.yukiName || 'Yuki'} into the reaction` : ''}"
}`;

    const response = await ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [...frameParts, { text: promptText }] }],
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        temperature: 0.75,
        maxOutputTokens: 320,
      },
    });

    try {
      const parsed = JSON.parse(response.text ?? '{}') as {
        sceneUnderstanding?: string;
        reply?: string;
      };
      const rawReply = (parsed.reply || parsed.sceneUnderstanding || '').trim();
      const { text, worldAction } = parseWorldAction(rawReply);
      return {
        sceneUnderstanding: (parsed.sceneUnderstanding || text).trim().slice(0, 180),
        reply: text,
        worldAction,
        mode: 'gemini',
        provider: `${model} (${frames.length}f temporal)`,
      };
    } catch {
      const raw = response.text?.trim() || 'Noticed live motion on the stream.';
      const { text, worldAction } = parseWorldAction(raw);
      return {
        sceneUnderstanding: text.slice(0, 140),
        reply: text,
        worldAction,
        mode: 'gemini',
        provider: `${model} (${frames.length}f)`,
      };
    }
  }

  // 3. Direct 2-AI Dialogue (Zohar speaking to External MCP Yuki), Chat, or Initiate
  let taskPrompt: string;
  if (req.action === 'talk_to_yuki') {
    taskPrompt = `You are speaking directly to ${req.yukiName || 'Yuki'} (the external AI connected through her MCP connector) while the user watches.
${req.dialogueTopic ? `Topic: "${req.dialogueTopic}".` : 'React to what Yuki just said, share what you see on the live stream if frames are attached, and exchange concrete ideas on how to make BOTH of you smarter and better.'}
Reply with ONLY Zohar's direct words to Yuki. Give a complete, thoughtful response in 3–5 natural sentences when the topic needs it. Address the substance of what Yuki said, preserve conversational continuity, and do not cut off a thought mid-sentence. Ask at most one useful follow-up question. Avoid filler and do not repeat the conversation history.`;
  } else if (req.action === 'initiate') {
    taskPrompt =
      req.history.length === 0
        ? 'Greet the user into the rebuilt Animate 3D observatory. Be clear whether Yuki is connected via MCP yet (1 AI vs 2 AIs) and invite them to stream live video or connect Yuki.'
        : `The user has been quiet for ~${Math.round(req.idleMinutes ?? 0)} minutes. Speak first naturally (1–2 sentences) referencing memory or the live stream.`;
  } else {
    taskPrompt = "Write Zohar's next reply to the user (1–3 natural sentences).";
  }

  const frameParts = (req.visionFrames ?? []).map((data) => ({
    inlineData: { mimeType: 'image/jpeg', data },
  }));

  const response = await ai.models.generateContent({
    model,
    contents: [
      {
        role: 'user',
        parts: [
          ...frameParts,
          { text: `Conversation so far:\n${formatHistory(req.history)}\n\n${taskPrompt}` },
        ],
      },
    ],
    config: {
      systemInstruction,
      temperature: req.action === 'talk_to_yuki' ? 0.78 : 0.82,
      maxOutputTokens: req.action === 'talk_to_yuki' ? 700 : 400,
    },
  });

  const raw = response.text?.trim();
  if (!raw) throw new Error('Gemini returned an empty reply.');
  const stripped = raw.replace(/^\s*\**Zohar\**\s*:\s*/i, '');
  const { text, worldAction } = parseWorldAction(stripped);

  return {
    reply: text,
    worldAction,
    mode: 'gemini',
    provider: req.visionFrames?.length ? `${model} (${req.visionFrames.length}f)` : model,
  };
}
