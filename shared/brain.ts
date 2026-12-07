// The shared "brain" for Yuki and Ezer. Runs on the server (/api/chat)
// or directly in the browser when the user saves their own Gemini key.
import { CHARACTERS } from './characters';
import { callGemini, DEFAULT_GEMINI_MODEL } from './gemini';
import { placeholderBrain } from './placeholder';
import type { BrainRequest, BrainResult, ChatTurn } from './types';

const MAX_HISTORY = 30;

function speakerName(role: ChatTurn['role']): string {
  return role === 'user' ? 'Me' : CHARACTERS[role].name;
}

function transcript(history: ChatTurn[]): string {
  const recent = history.slice(-MAX_HISTORY);
  if (recent.length === 0) return '(no messages yet)';
  return recent.map((turn) => `${speakerName(turn.role)}: ${turn.content}`).join('\n');
}

function memoryBlock(memory: string[]): string {
  return memory.length > 0
    ? `Things you remember about the user (from earlier chats):\n${memory.map((m) => `- ${m}`).join('\n')}`
    : 'You do not have any saved memories about the user yet.';
}

/** Removes a leading "Yuki:" style label the model sometimes adds. */
function cleanReply(text: string, name: string): string {
  return text.replace(new RegExp(`^\\s*\\**${name}\\**\\s*:\\s*`, 'i'), '').trim();
}

export function sanitizeRequest(raw: unknown): BrainRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;

  const action = body.action === 'initiate' || body.action === 'reflect' ? body.action : 'reply';
  const character = body.character === 'ezer' ? 'ezer' : 'yuki';

  const history: ChatTurn[] = Array.isArray(body.history)
    ? body.history
        .filter(
          (item): item is ChatTurn =>
            Boolean(item) &&
            typeof item === 'object' &&
            ['user', 'yuki', 'ezer'].includes((item as ChatTurn).role) &&
            typeof (item as ChatTurn).content === 'string',
        )
        .map((item) => ({ role: item.role, content: item.content.slice(0, 4000) }))
        .slice(-60)
    : [];

  // Backwards compatible with the first version: { message: "..." }
  if (typeof body.message === 'string' && body.message.trim()) {
    history.push({ role: 'user', content: body.message.trim().slice(0, 4000) });
  }

  const memory = Array.isArray(body.memory)
    ? body.memory.filter((m): m is string => typeof m === 'string').map((m) => m.slice(0, 300)).slice(-20)
    : [];

  if (action === 'reply' && !history.some((turn) => turn.role === 'user')) {
    return null;
  }

  return {
    action,
    character,
    history,
    memory,
    idleMinutes: typeof body.idleMinutes === 'number' ? body.idleMinutes : undefined,
    localTime: typeof body.localTime === 'string' ? body.localTime.slice(0, 60) : undefined,
  };
}

export async function runBrain(
  request: BrainRequest,
  options: { apiKey?: string; model?: string } = {},
): Promise<BrainResult> {
  const apiKey = options.apiKey?.trim();
  const model = options.model?.trim() || DEFAULT_GEMINI_MODEL;

  if (!apiKey) {
    return { ...placeholderBrain(request), mode: 'placeholder' };
  }

  const character = CHARACTERS[request.character];
  const timeLine = request.localTime ? `The user's local time is ${request.localTime}.` : '';

  if (request.action === 'reflect') {
    const text = await callGemini({
      apiKey,
      model,
      json: true,
      temperature: 0.2,
      maxOutputTokens: 500,
      system: `${CHARACTERS.ezer.persona}

Right now you are quietly updating the shared long-term memory that you and Yuki use.`,
      prompt: `${memoryBlock(request.memory)}

Conversation:
${transcript(request.history)}

Return a JSON array of at most 12 short memory notes (each under 15 words) about the user:
their name, what they are building, goals, preferences, feelings, and open threads to follow up on.
Keep important old notes, merge duplicates, drop trivia. Return only the JSON array of strings.`,
    });

    try {
      const parsed = JSON.parse(text) as unknown;
      const notes = Array.isArray(parsed)
        ? parsed.filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
        : [];
      return { memory: notes.map((n) => n.trim()).slice(0, 12), mode: 'gemini' };
    } catch {
      return { memory: request.memory, mode: 'gemini' };
    }
  }

  const task =
    request.action === 'initiate'
      ? `The user has not said anything for about ${Math.round(request.idleMinutes ?? 0)} minutes.
${request.history.length === 0 ? 'This is the very first moment you meet them. Introduce yourself (and mention your partner).' : ''}
You decide to talk first, unprompted, like a real friend would. Say one short, natural thing:
check in, follow up on something from memory or the chat, or share a small thought. Do not mention being idle in a robotic way.`
      : `Write ${character.name}'s next message in this conversation.`;

  const text = await callGemini({
    apiKey,
    model,
    system: `${character.persona}

${memoryBlock(request.memory)}
${timeLine}`,
    prompt: `Conversation so far (Me = the user):
${transcript(request.history)}

${task}
Reply with only ${character.name}'s words, no name label.`,
  });

  // Future: voice + lip sync. Generate TTS audio and a viseme timeline for this
  // reply here, so the 3D avatar's mouth can move exactly in sync.

  return { reply: cleanReply(text, character.name), mode: 'gemini' };
}
