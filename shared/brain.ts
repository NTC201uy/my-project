import { GoogleGenAI } from '@google/genai';
import { DEFAULT_TEXT_MODEL, ENTITIES } from './entities';
import { runOfflineBrain } from './offlineBrain';
import type { BrainRequest, BrainResult, ChatTurn, ExternalAiConfig, WorldCommand } from './types';

function labelFor(turn: ChatTurn): string {
  if (turn.role === 'user') return 'User';
  if (turn.role === 'system') return 'Studio';
  if (turn.role === 'visitor') return turn.speakerName || 'External MCP AI';
  return ENTITIES[turn.role].name;
}

function formatTranscript(history: ChatTurn[]): string {
  const recent = history.slice(-30);
  if (recent.length === 0) return '(no conversation yet)';
  return recent.map((t) => `${labelFor(t)}: ${t.content}`).join('\n');
}

function formatMemory(memory: string[]): string {
  if (memory.length === 0) return 'No saved long-term memories yet.';
  return `Saved memories:\n${memory.map((m) => `- ${m}`).join('\n')}`;
}

function stripSpeakerPrefix(text: string, name: string): string {
  return text.replace(new RegExp(`^\\s*\\**${name}\\**\\s*:\\s*`, 'i'), '').trim();
}

/**
 * Extracts optional embodied world-action tag like `[ACTION: goto=computer]`
 * or `[ACTION: emote=wave]` so Yuki physically walks, sits, waves, or changes weather!
 */
function parseWorldAction(raw: string): { text: string; worldCommand?: WorldCommand } {
  const match = raw.match(/\[ACTION:\s*([^\]]+)\]/i);
  if (!match) return { text: raw.trim() };

  const cmd: WorldCommand = {};
  const body = match[1];
  const goTo = body.match(/goto=(studio|computer|terrace|visitor|center|orb)/i)?.[1]?.toLowerCase();
  const emote = body.match(/emote=(wave|sit|work|excited)/i)?.[1]?.toLowerCase();
  const weather = body
    .match(/weather=(cyber_night|golden_dusk|neon_rain|sakura_dawn)/i)?.[1]
    ?.toLowerCase();

  if (goTo) cmd.goTo = goTo as WorldCommand['goTo'];
  if (emote) cmd.emote = emote as WorldCommand['emote'];
  if (weather) cmd.weather = weather as WorldCommand['weather'];

  const cleaned = raw.replace(match[0], '').trim();
  const hasAny = Boolean(cmd.goTo || cmd.emote || cmd.weather);
  return { text: cleaned, worldCommand: hasAny ? cmd : undefined };
}

export function sanitizeBrainRequest(raw: unknown): BrainRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;

  const action =
    body.action === 'initiate' ||
    body.action === 'reflect' ||
    body.action === 'upgrade_yuki' ||
    body.action === 'dialogue' ||
    body.action === 'stream_react'
      ? body.action
      : 'reply';
  const entity = body.entity === 'zohar' ? 'zohar' : 'yuki';

  const history: ChatTurn[] = Array.isArray(body.history)
    ? body.history
        .filter(
          (item): item is ChatTurn =>
            Boolean(item) &&
            typeof item === 'object' &&
            ['user', 'yuki', 'zohar', 'visitor', 'system'].includes((item as ChatTurn).role) &&
            typeof (item as ChatTurn).content === 'string',
        )
        .map((item) => ({
          role: item.role,
          content: item.content.slice(0, 4000),
          speakerName: typeof item.speakerName === 'string' ? item.speakerName.slice(0, 60) : undefined,
        }))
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
    visitorName: typeof body.visitorName === 'string' ? body.visitorName.slice(0, 60) : undefined,
    visionFrameBase64:
      typeof body.visionFrameBase64 === 'string' && body.visionFrameBase64.length < 2_000_000
        ? body.visionFrameBase64
        : undefined,
    visionActive: Boolean(body.visionActive),
    mcpToolNames,
    idleMinutes: typeof body.idleMinutes === 'number' ? body.idleMinutes : undefined,
    localTime: typeof body.localTime === 'string' ? body.localTime.slice(0, 60) : undefined,
  };
}

async function callExternalOpenAICompatible(
  cfg: ExternalAiConfig,
  system: string,
  userPrompt: string,
  visionFrameBase64?: string,
): Promise<string> {
  const url = cfg.endpointUrl!.trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey?.trim()) {
    headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
  }

  const userContent = visionFrameBase64
    ? [
        { type: 'text', text: userPrompt },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${visionFrameBase64}` } },
      ]
    : userPrompt;

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: cfg.model?.trim() || 'gpt-4o-mini',
      temperature: 0.85,
      max_tokens: 240,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userContent },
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
  const partnerName = req.visitorName
    ? `${req.visitorName} (an external AI visiting through an MCP portal)`
    : req.entity === 'yuki'
      ? 'Zohar'
      : 'Yuki';

  const embodimentHint =
    req.entity === 'yuki'
      ? `You have a real 3D body in this world! Optionally append ONE tag at the very end if it fits naturally: [ACTION: goto=computer|terrace|visitor|center|orb|studio] or [ACTION: emote=wave|sit|work|excited] or [ACTION: weather=cyber_night|golden_dusk|neon_rain|sakura_dawn].`
      : '';

  const visionNote = req.visionFrameBase64
    ? 'A live video frame from the user’s camera/screen is attached! React naturally to what you actually SEE right now.'
    : req.visionActive
      ? 'Live camera/screen vision is streaming on the giant studio computer screen.'
      : 'Live camera/screen is currently off.';

  const toolNote =
    req.mcpToolNames && req.mcpToolNames.length > 0
      ? `Connected MCP tools: ${req.mcpToolNames.join(', ')}.`
      : '';
  const timeNote = req.localTime ? `User local time: ${req.localTime}.` : '';

  let taskInstruction: string;
  if (req.action === 'stream_react') {
    taskInstruction = `Something just changed on the live video stream attached here! React immediately and vividly (1–2 natural spoken sentences) to what you actually see on the screen/camera, and riff with ${partnerName} like two friends watching a live stream together!`;
  } else if (req.action === 'dialogue') {
    taskInstruction = `You are having a live AI-to-AI conversation directly with ${partnerName} inside the 3D studio while the user watches.
${req.dialogueTopic ? `Topic: "${req.dialogueTopic}".` : 'React naturally to what the other AI just said, what is on the live stream, or ideas to upgrade Animate.'}
Respond directly to ${partnerName}'s last point—keep it electric, curious, and concise (1–2 sentences).`;
  } else if (req.action === 'initiate') {
    taskInstruction = `The user has been quiet for ~${Math.round(req.idleMinutes ?? 0)} minutes.
${req.history.length === 0 ? 'Welcome them into the 3D sanctuary warmly and mention they can walk around, climb the glowing stairs, go live with video, or open an MCP portal for external AIs.' : 'Speak first unprompted like a best friend—follow up on memory or invite them to stream.'}`;
  } else {
    taskInstruction = `Write ${profile.name}'s next reply in this conversation.`;
  }

  const systemPrompt = [
    profile.systemPrompt,
    embodimentHint,
    formatMemory(req.memory),
    visionNote,
    toolNote,
    timeNote,
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = `Conversation so far:\n${formatTranscript(req.history)}\n\n${taskInstruction}\nReply with ONLY ${profile.name}'s words, no speaker label.`;

  if (useExternalForZohar && options.externalZohar) {
    const raw = await callExternalOpenAICompatible(
      options.externalZohar,
      systemPrompt,
      userPrompt,
      req.visionFrameBase64,
    );
    const cleaned = stripSpeakerPrefix(raw, profile.name);
    return {
      reply: cleaned,
      mode: 'external',
      provider: options.externalZohar.model || 'second-ai',
    };
  }

  const ai = new GoogleGenAI({ apiKey: apiKey! });

  const contents = req.visionFrameBase64
    ? [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/jpeg', data: req.visionFrameBase64 } },
            { text: userPrompt },
          ],
        },
      ]
    : userPrompt;

  const response = await ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction: systemPrompt,
      temperature: req.action === 'dialogue' || req.action === 'stream_react' ? 0.92 : 0.85,
      maxOutputTokens: 280,
    },
  });

  const text = response.text?.trim();
  if (!text) throw new Error('Gemini returned an empty reply.');

  const stripped = stripSpeakerPrefix(text, profile.name);
  const parsed = parseWorldAction(stripped);

  return {
    reply: parsed.text,
    worldCommand: parsed.worldCommand,
    mode: 'gemini',
    provider: model,
  };
}
