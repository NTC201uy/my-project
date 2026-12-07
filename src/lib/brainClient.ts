import { runBrain } from '../../shared/brain';
import type { BrainRequest, BrainResult } from '../../shared/types';

export type BrainSource = 'server' | 'browser';

let serverAvailable = true;

/**
 * Asks Yuki's / Ezer's brain for a response.
 * 1. If you saved your own Gemini key in Settings, it runs right here in the browser.
 * 2. Otherwise it calls the /api/chat backend (which uses GEMINI_API_KEY).
 * 3. If there is no backend (static preview), it falls back to the offline brain.
 */
export async function askBrain(
  request: BrainRequest,
  options: { geminiKey?: string; model?: string },
): Promise<BrainResult & { source: BrainSource }> {
  if (options.geminiKey?.trim()) {
    const result = await runBrain(request, { apiKey: options.geminiKey, model: options.model });
    return { ...result, source: 'browser' };
  }

  if (serverAvailable) {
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
          throw new Error(data.error || `Request failed (${response.status})`);
        }
        return { ...data, source: 'server' };
      }
      serverAvailable = false;
    } catch (err) {
      if (err instanceof TypeError) {
        serverAvailable = false; // network error: no backend here
      } else {
        throw err;
      }
    }
  }

  const result = await runBrain(request, {});
  return { ...result, source: 'browser' };
}
