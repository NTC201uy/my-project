import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI, Modality } from '@google/genai';
import { DEFAULT_LIVE_MODEL } from '../shared/entities';

interface ApiRequest extends IncomingMessage {
  body?: { model?: string };
}

function send(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export default async function handler(req: ApiRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    send(res, 405, { error: 'Use POST /api/live-token.' });
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    send(res, 400, { error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }

  try {
    let body = req.body;
    if (body === undefined) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? (JSON.parse(raw) as { model?: string }) : {};
    }

    const model = body?.model?.trim() || process.env.GEMINI_LIVE_MODEL || DEFAULT_LIVE_MODEL;
    const now = Date.now();
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1alpha' } });
    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
        newSessionExpireTime: new Date(now + 2 * 60 * 1000).toISOString(),
        liveConnectConstraints: {
          model: model.startsWith('models/') ? model : `models/${model}`,
          config: { responseModalities: [Modality.AUDIO] },
        },
      },
    });
    send(res, 200, { token: token.name, model });
  } catch (err) {
    console.error('[Animate /api/live-token]', err);
    send(res, 500, { error: err instanceof Error ? err.message : 'Failed to create token.' });
  }
}
