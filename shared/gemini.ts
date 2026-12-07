export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

interface GeminiCallOptions {
  apiKey: string;
  model?: string;
  system: string;
  prompt: string;
  json?: boolean;
  maxOutputTokens?: number;
  temperature?: number;
}

/** Calls the Gemini REST API. Works in both the browser and Node 18+. */
export async function callGemini(options: GeminiCallOptions): Promise<string> {
  const {
    apiKey,
    model = DEFAULT_GEMINI_MODEL,
    system,
    prompt,
    json = false,
    maxOutputTokens = 300,
    temperature = 0.85,
  } = options;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature,
        maxOutputTokens,
        ...(json ? { responseMimeType: 'application/json' } : {}),
      },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`Gemini request failed (${response.status}): ${errorText.slice(0, 300)}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  const text = data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? '')
    .join('')
    .trim();

  if (!text) {
    throw new Error('Gemini returned an empty reply.');
  }
  return text;
}
