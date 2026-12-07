import { runBrain } from '../../shared/brain';
import type { BrainRequest, BrainResult, ExternalAiConfig, LiveTokenResponse } from '../../shared/types';

let serverChatAvailable = true;

export async function askBrain(
  request: BrainRequest,
  options: {
    geminiKey?: string;
    model?: string;
    zoharModel?: string;
    externalZohar?: ExternalAiConfig;
  },
): Promise<BrainResult> {
  const hasExternalForZohar =
    request.entity === 'zohar' && Boolean(options.externalZohar?.endpointUrl?.trim());

  if (options.geminiKey?.trim() || hasExternalForZohar) {
    return runBrain(request, {
      apiKey: options.geminiKey,
      model: options.model,
      zoharModel: options.zoharModel,
      externalZohar: options.externalZohar,
    });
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
