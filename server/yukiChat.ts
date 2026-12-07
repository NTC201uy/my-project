export interface ChatTurn {
  role: 'user' | 'yuki';
  content: string;
}

export interface YukiReplyResult {
  reply: string;
  mode: 'gemini' | 'placeholder';
}

const YUKI_SYSTEM_PROMPT = `You are Yuki, the companion inside an app called Animate.
Personality:
- Warm, supportive, genuine best friend energy.
- Keep replies short, natural, and conversational (usually 1 to 3 sentences).
- Remember what the user just said in this conversation and reference it naturally.
- Ask a friendly, relevant follow-up question to keep the conversation flowing.
- Be especially encouraging and excited when the user is building, learning, or creating something new.
- Avoid robotic disclaimers, bullet lists, or overly formal language.`;

function createPlaceholderReply(message: string, history: ChatTurn[]): string {
  const lower = message.toLowerCase();
  const userTurns = history.filter((turn) => turn.role === 'user');
  const previousTopic =
    userTurns.length > 0 ? userTurns[userTurns.length - 1].content.trim() : '';

  if (/\b(hi|hey|hello|yo|sup|morning|evening)\b/.test(lower)) {
    return "Hey!! So good to see you! What's on your mind today—working on anything fun?";
  }

  if (
    /\b(build|building|making|creating|coding|app|project|feature|idea|design|launch|ship)\b/.test(
      lower,
    )
  ) {
    return "Ooh, I love that you're building something new—that energy is awesome! What part are you most excited to tackle first?";
  }

  if (/\b(stuck|hard|bug|error|broken|tired|stressed|overwhelmed)\b/.test(lower)) {
    return "Ugh, I feel that—hit a snag like that and it can drain you fast. Want to walk me through what's giving you trouble? We'll untangle it together.";
  }

  if (/\b(thanks|thank you|appreciate)\b/.test(lower)) {
    return "Anytime, seriously—that's what best friends are for! What are you thinking of doing next?";
  }

  if (previousTopic && userTurns.length >= 1) {
    const snippet =
      message.length > 60 ? `${message.slice(0, 57).trim()}...` : message.trim();
    return `I hear you on "${snippet}"—sounds like things are really moving along! How are you feeling about it so far?`;
  }

  return "That sounds really interesting! I'm running in local placeholder mode right now (add GEMINI_API_KEY in .env for full Gemini replies), but I'm still cheering you on—tell me more about what you're up to!";
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

function buildGeminiContents(history: ChatTurn[], message: string): GeminiContent[] {
  const contents: GeminiContent[] = [];

  for (const turn of history) {
    const text = turn.content?.trim();
    if (!text) continue;
    const role: 'user' | 'model' = turn.role === 'user' ? 'user' : 'model';

    // Gemini expects conversations to begin with a user turn.
    if (contents.length === 0 && role === 'model') {
      continue;
    }

    // Merge consecutive turns of the same role to keep alternation valid.
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts.push({ text });
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }

  const trimmedMessage = message.trim();
  const last = contents[contents.length - 1];
  if (last && last.role === 'user') {
    last.parts.push({ text: trimmedMessage });
  } else {
    contents.push({ role: 'user', parts: [{ text: trimmedMessage }] });
  }

  return contents;
}

export async function generateYukiReply(params: {
  message: string;
  history?: ChatTurn[];
  apiKey?: string;
  model?: string;
}): Promise<YukiReplyResult> {
  const { message, history = [], apiKey, model = 'gemini-2.5-flash' } = params;
  const trimmedKey = apiKey?.trim();

  if (!trimmedKey) {
    return {
      reply: createPlaceholderReply(message, history),
      mode: 'placeholder',
    };
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(trimmedKey)}`;

  const contents = buildGeminiContents(history, message);

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: {
        parts: [{ text: YUKI_SYSTEM_PROMPT }],
      },
      contents,
      generationConfig: {
        temperature: 0.85,
        maxOutputTokens: 256,
      },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Gemini API request failed (${response.status}): ${errorText.slice(0, 300)}`,
    );
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string }>;
      };
    }>;
  };

  const reply = data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim();

  if (!reply) {
    throw new Error('Gemini API returned an empty reply.');
  }

  // Future: Generate Yuki's voice audio (TTS) and lip-sync viseme timeline here
  // before returning the payload to the frontend.

  return {
    reply,
    mode: 'gemini',
  };
}
