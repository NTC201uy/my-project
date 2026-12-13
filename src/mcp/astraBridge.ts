import { resolveApiUrl } from './mcpOAuth';

export interface AstraTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AstraChatOptions {
  backendUrl?: string;
  conversationId: string;
  message: string;
  history: AstraTurn[];
  instructions: string;
  imageFrames?: string[];
  audioDataUrl?: string;
  audioPcmBase64?: string;
  videoFileId?: string;
}

/**
 * Calls the server-side OpenAI Responses bridge. The API key never enters the browser.
 * Returns null only when Astra is not configured yet, allowing the existing Zohar
 * brain to remain the no-cost fallback until the owner enables API billing.
 */
export async function sendAstraMessage(options: AstraChatOptions): Promise<string | null> {
  const storageKey = `animate.astra.response.${options.conversationId}`;
  let previousResponseId = '';
  try {
    previousResponseId = localStorage.getItem(storageKey) || '';
  } catch {
    // Persistence is optional; the supplied history remains the fallback.
  }

  const endpoint = resolveApiUrl('/api/openai-chat', options.backendUrl);
  const send = async (previousId: string) => fetch(endpoint, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      message: options.message,
      history: options.history.slice(-20),
      instructions: options.instructions,
      imageFrames: options.imageFrames?.slice(-4),
      audioDataUrl: options.audioDataUrl,
      audioPcmBase64: options.audioPcmBase64,
      videoFileId: options.videoFileId,
      conversationId: options.conversationId,
      ...(previousId ? { previousResponseId: previousId } : {}),
    }),
  });

  let response = await send(previousResponseId);
  // A stale Responses API pointer should not permanently strand this conversation.
  if (!response.ok && previousResponseId && response.status === 400) {
    try { localStorage.removeItem(storageKey); } catch { /* ignore */ }
    previousResponseId = '';
    response = await send('');
  }

  if (response.status === 404 || response.status === 503) return null;
  const payload = await response.json().catch(() => ({})) as {
    reply?: string;
    responseId?: string;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error || `Astra request failed (HTTP ${response.status}).`);
  }
  if (payload.responseId) {
    try { localStorage.setItem(storageKey, payload.responseId); } catch { /* ignore */ }
  }
  const reply = typeof payload.reply === 'string' ? payload.reply.trim() : '';
  if (!reply) throw new Error('Astra returned no readable text.');
  return reply;
}

export interface AstraVisionAction {
  name: 'navigate_yuki' | 'steer_yuki' | 'look_yuki' | 'stop_yuki';
  arguments: Record<string, unknown>;
}

export interface AstraVisionResult {
  text: string;
  actions: AstraVisionAction[];
  model: string;
}

/** Sends one Yuki-eye frame to the server-side Astra vision/action planner. */
export async function sendAstraVisionFrame(options: {
  backendUrl?: string;
  imageBase64: string;
  prompt: string;
  context: string;
}): Promise<AstraVisionResult | null> {
  const response = await fetch(resolveApiUrl('/api/astra-vision', options.backendUrl), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      imageBase64: options.imageBase64,
      prompt: options.prompt,
      context: options.context,
    }),
    signal: AbortSignal.timeout(28_000),
  });
  if (response.status === 404 || response.status === 503) return null;
  const payload = await response.json().catch(() => ({})) as {
    ok?: boolean;
    text?: string;
    actions?: Array<{ name?: string; arguments?: Record<string, unknown> }>;
    model?: string;
    error?: string;
  };
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || `Astra vision failed (HTTP ${response.status}).`);
  }
  const allowed = new Set<AstraVisionAction['name']>(['navigate_yuki', 'steer_yuki', 'look_yuki', 'stop_yuki']);
  const actions = (Array.isArray(payload.actions) ? payload.actions : [])
    .filter((item): item is { name: AstraVisionAction['name']; arguments: Record<string, unknown> } =>
      typeof item?.name === 'string' && allowed.has(item.name as AstraVisionAction['name']) &&
      !!item.arguments && typeof item.arguments === 'object')
    .slice(0, 1)
    .map((item) => ({ name: item.name, arguments: item.arguments }));
  return {
    text: typeof payload.text === 'string' ? payload.text.trim() : '',
    actions,
    model: typeof payload.model === 'string' ? payload.model : 'gpt-6.3-astra',
  };
}

