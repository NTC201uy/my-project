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
