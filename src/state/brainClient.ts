import { runBrain } from '../../shared/brain';
import type { BrainRequest, BrainResult, LiveTokenResponse } from '../../shared/types';

let serverChatAvailable = true;

export async function askBrain(
  request: BrainRequest,
  options: { geminiKey?: string; model?: string },
): Promise<BrainResult> {
  if (options.geminiKey?.trim()) {
    return runBrain(request, { apiKey: options.geminiKey, model: options.model });
  }

  if (serverChatAvailable) {
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const data = (await response.json()) as BrainResult & { error?: string };
        if (!response.ok) {
          throw new Error(data.error || `Chat request failed (${response.status})`);
        }
        return data;
      }
      serverChatAvailable = false;
    } catch (err) {
      if (err instanceof TypeError) {
        serverChatAvailable = false;
      } else {
        throw err;
      }
    }
  }

  return runBrain(request, {});
}

/** Requests a short-lived ephemeral token from /api/live-token when no client key is set. */
export async function fetchServerLiveToken(model?: string): Promise<LiveTokenResponse | null> {
  try {
    const response = await fetch('/api/live-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;
    const data = (await response.json()) as LiveTokenResponse;
    if (!response.ok || !data.token) {
      return { error: data.error || 'Server live token unavailable.' };
    }
    return data;
  } catch {
    return null;
  }
}
