// Offline "brain" used when no Gemini key is available, so the app still feels alive.
import type { BrainRequest, ChatTurn } from './types';

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function lastUserMessage(history: ChatTurn[]): string {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].role === 'user') return history[i].content.trim();
  }
  return '';
}

function snippet(text: string, max = 50): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 3).trim()}...` : clean;
}

const BUILD = /\b(build|building|built|making|creating|coding|code|app|project|feature|idea|design|launch|ship|animate)\b/i;
const STUCK = /\b(stuck|hard|bug|error|broken|tired|stressed|overwhelmed|not working|doesn'?t work|blank)\b/i;
const GREET = /\b(hi|hey|hello|yo|sup|morning|evening|what'?s up)\b/i;
const THANKS = /\b(thanks|thank you|appreciate|ty)\b/i;

function yukiReply(history: ChatTurn[], memory: string[]): string {
  const message = lastUserMessage(history);
  if (!message) return "Hey! I'm here. What's on your mind?";

  if (/\bezer\b/i.test(message)) {
    return "Ezer's the best, right? Quiet, but always one step ahead. What do you want to ask us?";
  }
  if (GREET.test(message) && message.length < 30) {
    return memory.length > 0
      ? `Hey you!! I was just thinking about ${snippet(memory[memory.length - 1], 40).toLowerCase()}. How's it going?`
      : "Hey!! So good to see you! What's on your mind today, working on anything fun?";
  }
  if (STUCK.test(message)) {
    return "Ugh, I feel that. Snags like that drain you fast. Walk me through what's happening? We'll figure it out together.";
  }
  if (BUILD.test(message)) {
    return pick([
      "Ooh, I love that you're building something new. That energy is everything! What part are you most excited about?",
      "Wait, that's so cool. You're actually making it happen! What's the next piece you want to tackle?",
    ]);
  }
  if (THANKS.test(message)) {
    return "Anytime, seriously. That's what best friends are for! What's next?";
  }
  return pick([
    `"${snippet(message)}". Okay, I'm listening. Tell me more?`,
    `I hear you on "${snippet(message, 40)}". How are you feeling about it?`,
    "Mm, I like where your head's at. What made you think of that?",
  ]);
}

function ezerReply(history: ChatTurn[], memory: string[]): string {
  const message = lastUserMessage(history);
  if (STUCK.test(message)) {
    return "Say the exact error and the last thing that worked. Half of fixing it is that one sentence. Yuki, hold them to it.";
  }
  if (BUILD.test(message)) {
    return pick([
      "Small move: pick the one feature that makes it feel alive and ship only that today. Yuki will make sure you celebrate it.",
      "Write down what 'done' looks like for today. Yuki, ask them again in an hour.",
    ]);
  }
  if (memory.length > 0) {
    return `Noting this next to what I already remember: ${snippet(memory[memory.length - 1], 60)}. Yuki, that's connected.`;
  }
  return pick([
    "I'm keeping track of what matters here so Yuki never has to start from zero.",
    "Yuki's right to ask. What you say next tells us a lot.",
  ]);
}

function initiateLine(request: BrainRequest): string {
  const { character, memory, idleMinutes = 0, history } = request;
  const topic = memory.length > 0 ? snippet(memory[memory.length - 1], 45) : '';

  if (character === 'ezer') {
    return topic
      ? `Yuki, remind them about this: ${topic}. Momentum matters.`
      : 'Yuki, they went quiet. Maybe ask what they need right now.';
  }

  if (history.length === 0) {
    return "Hey! I'm Yuki, and that's Ezer, my partner in here. So glad you came by. What are we getting into today?";
  }
  if (idleMinutes >= 30) {
    return topic
      ? `Welcome back!! I missed you. Last time we talked about ${topic.toLowerCase()}. How's that going?`
      : 'Welcome back!! I missed you. What have you been up to?';
  }
  return pick([
    topic ? `Hey, you went quiet. Still thinking about ${topic.toLowerCase()}?` : 'Hey, you went quiet. Everything okay over there?',
    'Random thought: you should take a stretch break. Then tell me what you want to do next!',
    "Sooo... what are you working on right now? I'm curious.",
  ]);
}

function reflectNotes(history: ChatTurn[], memory: string[]): string[] {
  const notes = [...memory];
  const patterns: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
    [/\bmy name is ([a-z][a-z' -]{1,30})/i, (m) => `Their name is ${m[1].trim()}`],
    [/\bi(?:'m| am) building ([^.!?]{3,80})/i, (m) => `They are building ${m[1].trim()}`],
    [/\bi(?:'m| am) working on ([^.!?]{3,80})/i, (m) => `They are working on ${m[1].trim()}`],
    [/\bi (?:love|like|enjoy) ([^.!?]{3,60})/i, (m) => `They love ${m[1].trim()}`],
    [/\bi want (?:to )?([^.!?]{3,80})/i, (m) => `They want to ${m[1].trim()}`],
  ];

  for (const turn of history) {
    if (turn.role !== 'user') continue;
    for (const [regex, format] of patterns) {
      const match = turn.content.match(regex);
      if (match) {
        const note = format(match);
        if (!notes.some((existing) => existing.toLowerCase() === note.toLowerCase())) {
          notes.push(note);
        }
      }
    }
  }
  return notes.slice(-12);
}

export function placeholderBrain(request: BrainRequest): { reply?: string; memory?: string[] } {
  switch (request.action) {
    case 'reflect':
      return { memory: reflectNotes(request.history, request.memory) };
    case 'initiate':
      return { reply: initiateLine(request) };
    case 'reply':
    default:
      return {
        reply:
          request.character === 'ezer'
            ? ezerReply(request.history, request.memory)
            : yukiReply(request.history, request.memory),
      };
  }
}
