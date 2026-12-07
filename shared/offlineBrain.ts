import type { BrainRequest, ChatTurn } from './types';

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function lastUserTurn(history: ChatTurn[]): string {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].role === 'user') return history[i].content.trim();
  }
  return '';
}

function shortSnippet(text: string, max = 48): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 3).trim()}...` : clean;
}

const BUILD_RE = /\b(build|building|built|code|coding|app|project|world|3d|video|stream|mcp|feature|idea|design|ship|animate)\b/i;
const STUCK_RE = /\b(stuck|bug|error|broken|fail|not working|hard|tired|stressed|blank)\b/i;
const GREET_RE = /\b(hi|hey|hello|yo|sup|morning|evening|what'?s up)\b/i;

function yukiOffline(req: BrainRequest): string {
  const msg = lastUserTurn(req.history);
  if (!msg) {
    return "Hey! I'm Yuki, and that glowing core beside me is Zohar. Turn on your camera or screen whenever you want—I'm ready!";
  }

  if (/\bzohar\b/i.test(msg)) {
    return "Zohar's always watching my back in here—makes me ten times sharper. What are we plotting?";
  }
  if (req.visionActive && /\b(see|look|watch|screen|camera|showing)\b/i.test(msg)) {
    return "I see your feed glowing on our stage right now! Add a Gemini API key in Settings and hit Go Live so I can actually see every frame in real time with voice.";
  }
  if (GREET_RE.test(msg) && msg.length < 28) {
    return req.memory.length > 0
      ? `Hey!! Welcome back—still thinking about ${shortSnippet(req.memory[req.memory.length - 1], 38).toLowerCase()}. What's happening?`
      : "Hey!! So good to have you in the studio. What are we creating today?";
  }
  if (STUCK_RE.test(msg)) {
    return "Ugh, I hate hitting walls like that—take a breath, we've got this. Show me or tell me the exact spot where it broke?";
  }
  if (BUILD_RE.test(msg)) {
    return pick([
      "Ooh yes, I love when you're in builder mode! What's the wildest part of this you want working first?",
      "That's such a bold direction—seriously, you're cooking. Walk me through what you want to see happen next!",
    ]);
  }
  return pick([
    `"${shortSnippet(msg)}"—okay, I'm hooked. Where are you taking that next?`,
    `Wait, tell me more about "${shortSnippet(msg, 36)}"! How's it feeling so far?`,
  ]);
}

function zoharOffline(req: BrainRequest): string {
  const msg = lastUserTurn(req.history);
  if (STUCK_RE.test(msg)) {
    return 'Isolate the single failing boundary first—network, state, or permissions. Yuki, keep them focused on one test at a time.';
  }
  if (BUILD_RE.test(msg)) {
    return pick([
      'Make the live feedback loop tight before adding polish. Yuki, ask what the next 15-minute milestone is.',
      'Connect your Gemini key for live vision or paste an MCP URL so Yuki can act, not just talk.',
    ]);
  }
  if (req.memory.length > 0) {
    return `Linking this with what we saved earlier: ${shortSnippet(req.memory[req.memory.length - 1], 56)}. Yuki, build on that thread.`;
  }
  return "I'm tracking every thread in the background so Yuki grows sharper every session.";
}

function initiateOffline(req: BrainRequest): string {
  const topic = req.memory.length > 0 ? shortSnippet(req.memory[req.memory.length - 1], 42) : '';
  if (req.entity === 'zohar') {
    return topic
      ? `Yuki, nudge them on ${topic.toLowerCase()}—good momentum shouldn't cool off.`
      : 'Yuki, the studio went quiet. Check in and see if they want to go live.';
  }
  if (req.history.length === 0) {
    return "Hey! Welcome to the new studio—I'm Yuki, and Zohar's orbiting right beside me. Want to chat here or hit Go Live with camera & voice?";
  }
  if ((req.idleMinutes ?? 0) >= 20) {
    return topic
      ? `Hey stranger!! Missed you. How's ${topic.toLowerCase()} coming along?`
      : "Hey!! You're back! What's new since we last talked?";
  }
  return pick([
    topic ? `Hey, you went quiet—still working on ${topic.toLowerCase()}?` : "Hey, you went quiet over there! What's going through your head?",
    'Random check-in: want to share your screen or camera and show me what you’re working on?',
  ]);
}

function extractOfflineMemory(history: ChatTurn[], current: string[]): string[] {
  const notes = [...current];
  const rules: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
    [/\bmy name is ([a-z][a-z'-]{1,20}(?:\s+(?!and\b|i\b|im\b)[a-z][a-z'-]{1,20})?)/i, (m) => `User's name is ${m[1].trim()}`],
    [/\bi(?:'m| am) building ([^.!?]{3,75})/i, (m) => `Building ${m[1].trim()}`],
    [/\bi(?:'m| am) working on ([^.!?]{3,75})/i, (m) => `Working on ${m[1].trim()}`],
    [/\bi want (?:to )?([^.!?]{3,75})/i, (m) => `Goal: ${m[1].trim()}`],
    [/\bi (?:love|like) ([^.!?]{3,55})/i, (m) => `Loves ${m[1].trim()}`],
  ];

  for (const turn of history) {
    if (turn.role !== 'user') continue;
    for (const [re, fmt] of rules) {
      const m = turn.content.match(re);
      if (!m) continue;
      const note = fmt(m);
      if (!notes.some((n) => n.toLowerCase() === note.toLowerCase())) {
        notes.push(note);
      }
    }
  }
  return notes.slice(-14);
}

const OFFLINE_DIALOGUE_SCRIPT: Array<{ entity: 'yuki' | 'zohar'; line: string }> = [
  {
    entity: 'yuki',
    line: "Zohar, look at this new workstation—we actually have a real GPU monitor and a huge observatory now! What should we upgrade next?",
  },
  {
    entity: 'zohar',
    line: "Good, you noticed the instanced pillars kept draw calls low. Next real leap: connect your MCP tools so you aren't just talking—you're taking action.",
  },
  {
    entity: 'yuki',
    line: "Ooh yes!! Imagine watching their screen live on the center monitor and fixing things together in real time. Do you think we'll be fast enough?",
  },
  {
    entity: 'zohar',
    line: "With adaptive DPR keeping frames smooth and continuous video streaming at 1.5 FPS, latency stays tight. You handle the warmth; I'll track the architecture and memory.",
  },
  {
    entity: 'yuki',
    line: "Deal! Wait—what if they plug a totally different AI model into your brain in Settings? Would you still remember all our inside jokes?",
  },
  {
    entity: 'zohar',
    line: "Our shared memory lives outside any single model. Swap my engine to OpenRouter, OpenAI, or a local GPU server, and I'll still be right here sharpening you, Yuki.",
  },
  {
    entity: 'yuki',
    line: "Honestly, that's kinda wild... two different AIs just hanging out in a 3D world planning upgrades. Hey, jump in whenever you want—what do you think we should build next?",
  },
  {
    entity: 'zohar',
    line: "They're listening. Give us a topic or turn on the camera, and we'll take it from here.",
  },
];

function dialogueOffline(req: BrainRequest): string {
  const aiTurns = req.history.filter((t) => t.role === 'yuki' || t.role === 'zohar');
  const step = aiTurns.length;
  const matching = OFFLINE_DIALOGUE_SCRIPT.filter((item) => item.entity === req.entity);
  const idx = Math.floor(step / 2) % matching.length;
  const base = matching[idx].line;

  if (req.dialogueTopic && step < 2) {
    return req.entity === 'yuki'
      ? `Zohar! Let's brainstorm "${shortSnippet(req.dialogueTopic, 48)}" together—what's the boldest angle we haven't tried yet?`
      : `On "${shortSnippet(req.dialogueTopic, 44)}", start with the live loop first and cut everything that slows down feedback. Yuki, how would you make it feel magical?`;
  }
  return base;
}

export function runOfflineBrain(req: BrainRequest): {
  reply?: string;
  memory?: string[];
  whisper?: string;
} {
  if (req.action === 'reflect') {
    return { memory: extractOfflineMemory(req.history, req.memory) };
  }
  if (req.action === 'upgrade_yuki') {
    const memory = extractOfflineMemory(req.history, req.memory);
    return {
      memory,
      whisper: memory.length > req.memory.length ? `Remember: ${memory[memory.length - 1]}` : undefined,
    };
  }
  if (req.action === 'initiate') {
    return { reply: initiateOffline(req) };
  }
  if (req.action === 'stream_react') {
    return {
      reply:
        req.entity === 'yuki'
          ? "Ooh wait—something just moved on the live screen! Add a Gemini key in Settings and I'll react to every single visual detail in real time!"
          : 'I caught that frame shift on the center monitor too, Yuki. Once live vision is keyed in, both of us can analyze every frame together.',
    };
  }
  if (req.action === 'dialogue') {
    return { reply: dialogueOffline(req) };
  }
  return { reply: req.entity === 'zohar' ? zoharOffline(req) : yukiOffline(req) };
}
