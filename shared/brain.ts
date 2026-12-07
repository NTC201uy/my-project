import { GoogleGenAI } from '@google/genai';
import { DEFAULT_TEXT_MODEL, ENTITIES } from './entities';
import { runOfflineBrain } from './offlineBrain';
import type { BrainRequest, BrainResult, ChatTurn, ExternalAiConfig } from './types';

function labelFor(role: ChatTurn['role']): string {
  if (role === 'user') return 'User';
  if (role === 'system') return 'Studio';
  return ENTITIES[role].name;
}

function formatTranscript(history: ChatTurn[]): string {
  const recent = history.slice(-30);
  if (recent.length === 0) return '(no conversation yet)';
  return recent.map((t) => `${labelFor(t.role)}: ${t.content}`).join('\n');
}

function formatMemory(memory: string[]): string {
  if (memory.length === 0) return 'No saved long-term memories yet.';
  return `Saved memories:\n${memory.map((m) => `- ${m}`).join('\n')}`;
}

function stripSpeakerPrefix(text: string, name: string): string {
  return text.replace(new RegExp(`^\\s*\\**${name}\\**\\s*:\\s*`, 'i'), '').trim();
}

export function sanitizeBrainRequest(raw: unknown): BrainRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;

  const action =
    body.action === 'initiate' ||
    body.action === 'reflect' ||
    body.action === 'upgrade_yuki' ||
    body.action === 'dialogue'
      ? body.action
      : 'reply';
  const entity = body.entity === 'zohar' ? 'zohar' : 'yuki';

  const history: ChatTurn[] = Array.isArray(body.history)
    ? body.history
        .filter(
          (item): item is ChatTurn =>
            Boolean(item) &&
            typeof item === 'object' &&
            ['user', 'yuki', 'zohar', 'system'].includes((item as ChatTurn).role) &&
            typeof (item as ChatTurn).content === 'string',
        )
        .map((item) => ({ role: item.role, content: item.content.slice(0, 4000) }))
        .slice(-60)
    : [];

  if (typeof body.message === 'string' && body.message.trim()) {
    history.push({ role: 'user', content: body.message.trim().slice(0, 4000) });
  }

  const memory = Array.isArray(body.memory)
    ? body.memory
        .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        .map((m) => m.trim().slice(0, 240))
        .slice(-20)
    : [];

  const mcpToolNames = Array.isArray(body.mcpToolNames)
    ? body.mcpToolNames.filter((n): n is string => typeof n === 'string').slice(0, 30)
    : undefined;

  if (action === 'reply' && !history.some((t) => t.role === 'user')) {
    return null;
  }

  return {
    action,
    entity,
    history,
    memory,
    dialogueTopic: typeof body.dialogueTopic === 'string' ? body.dialogueTopic.slice(0, 200) : undefined,
    visionActive: Boolean(body.visionActive),
    mcpToolNames,
    idleMinutes: typeof body.idleMinutes === 'number' ? body.idleMinutes : undefined,
    localTime: typeof body.localTime === 'string' ? body.localTime.slice(0, 60) : undefined,
  };
}

/**
 * Calls any OpenAI-compatible chat completions endpoint (OpenAI, OpenRouter,
 * Groq, Together, local Ollama / vLLM) so Zohar can be a genuinely different AI
 * talking directly to Gemini-powered Yuki!
 */
async function callExternalOpenAICompatible(
  cfg: ExternalAiConfig,
  system: string,
  userPrompt: string,
): Promise<string> {
  const url = cfg.endpointUrl!.trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey?.trim()) {
    headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: cfg.model?.trim() || 'gpt-4o-mini',
      temperature: 0.85,
      max_tokens: 240,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Second AI endpoint failed (${response.status}): ${errText.slice(0, 220)}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const reply = data.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error('Second AI endpoint returned an empty reply.');
  return reply;
}

export async function runBrain(
  req: BrainRequest,
  options: {
    apiKey?: string;
    model?: string;
    zoharModel?: string;
    externalZohar?: ExternalAiConfig;
  } = {},
): Promise<BrainResult> {
  const apiKey = options.apiKey?.trim();
  const model =
    req.entity === 'zohar' && options.zoharModel?.trim()
      ? options.zoharModel.trim()
      : options.model?.trim() || DEFAULT_TEXT_MODEL;

  const useExternalForZohar =
    req.entity === 'zohar' &&
    req.action !== 'reflect' &&
    req.action !== 'upgrade_yuki' &&
    Boolean(options.externalZohar?.endpointUrl?.trim());

  if (!apiKey && !useExternalForZohar) {
    return { ...runOfflineBrain(req), mode: 'offline', provider: 'offline' };
  }

  // Background memory + upgrade whisper (uses Gemini)
  if (req.action === 'reflect' || req.action === 'upgrade_yuki') {
    if (!apiKey) {
      return { ...runOfflineBrain(req), mode: 'offline', provider: 'offline' };
    }
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model,
      contents: `${formatMemory(req.memory)}

Recent conversation:
${formatTranscript(req.history)}

Return JSON with:
{
  "memory": ["up to 14 crisp notes (<15 words each) about the user, projects, preferences, goals, feelings, open threads"],
  "whisper": "one short 1-sentence tactical insight (<20 words) Zohar whispers to Yuki to make her next response sharper, or empty string if none needed"
}`,
      config: {
        systemInstruction: `${ENTITIES.zohar.systemPrompt}\nYou are updating Yuki & Zohar's shared memory and optionally whispering one sharp insight to upgrade Yuki.`,
        responseMimeType: 'application/json',
        temperature: 0.25,
        maxOutputTokens: 512,
      },
    });

    try {
      const parsed = JSON.parse(response.text ?? '{}') as { memory?: unknown; whisper?: unknown };
      const memory = Array.isArray(parsed.memory)
        ? parsed.memory
            .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            .map((m) => m.trim())
            .slice(0, 14)
        : req.memory;
      const whisper =
        typeof parsed.whisper === 'string' && parsed.whisper.trim()
          ? parsed.whisper.trim()
          : undefined;
      return { memory, whisper, mode: 'gemini', provider: model };
    } catch {
      return { memory: req.memory, mode: 'gemini', provider: model };
    }
  }

  const profile = ENTITIES[req.entity];
  const partnerName = req.entity === 'yuki' ? 'Zohar' : 'Yuki';
  const visionNote = req.visionActive
    ? 'Live camera/screen vision is streaming on the giant studio computer screen.'
    : 'Live camera/screen is currently off.';
  const toolNote =
    req.mcpToolNames && req.mcpToolNames.length > 0
      ? `Connected MCP tools: ${req.mcpToolNames.join(', ')}.`
      : '';
  const timeNote = req.localTime ? `User local time: ${req.localTime}.` : '';

  let taskInstruction: string;
  if (req.action === 'dialogue') {
    taskInstruction = `You are having a live AI-to-AI conversation directly with ${partnerName} while the user watches in the 3D studio.
${req.dialogueTopic ? `Topic to explore together: "${req.dialogueTopic}".` : ' riff naturally on the user’s project, upgrades for Animate, or what you two are noticing.'}
Respond directly to ${partnerName}'s last point—build on it, challenge it playfully, or propose a concrete idea. Keep it punchy (1–2 natural sentences).`;
  } else if (req.action === 'initiate') {
    taskInstruction = `The user has been quiet for ~${Math.round(req.idleMinutes ?? 0)} minutes.
${req.history.length === 0 ? 'This is their first arrival in the expanded Animate studio with the giant 3D computer. Introduce yourself and Zohar warmly.' : 'Decide to speak first unprompted like a real friend: follow up on memory, ask a curious question, or suggest starting an AI-to-AI brainstorm or live video.'}`;
  } else {
    taskInstruction = `Write ${profile.name}'s next reply in this conversation.`;
  }

  const systemPrompt = [profile.systemPrompt, formatMemory(req.memory), visionNote, toolNote, timeNote]
    .filter(Boolean)
    .join('\n');

  const userPrompt = `Conversation so far:\n${formatTranscript(req.history)}\n\n${taskInstruction}\nReply with ONLY ${profile.name}'s words, no speaker label.`;

  // If Zohar is connected to a second independent AI provider (OpenAI / OpenRouter / Ollama / vLLM)
  if (useExternalForZohar && options.externalZohar) {
    const raw = await callExternalOpenAICompatible(options.externalZohar, systemPrompt, userPrompt);
    return {
      reply: stripSpeakerPrefix(raw, profile.name),
      mode: 'external',
      provider: options.externalZohar.model || 'second-ai',
    };
  }

  const ai = new GoogleGenAI({ apiKey: apiKey! });
  const response = await ai.models.generateContent({
    model,
    contents: userPrompt,
    config: {
      systemInstruction: systemPrompt,
      temperature: req.action === 'dialogue' ? 0.92 : 0.85,
      maxOutputTokens: 260,
    },
  });

  const text = response.text?.trim();
  if (!text) throw new Error('Gemini returned an empty reply.');

  return {
    reply: stripSpeakerPrefix(text, profile.name),
    mode: 'gemini',
    provider: model,
  };
}
