import type { IncomingMessage, ServerResponse } from 'node:http';
import { runZoharBrain, sanitizeZoharRequest } from '../shared/zoharBrain.js';

interface ApiRequest extends IncomingMessage {
  body?: unknown;
}

function send(res: ServerResponse, statusCode: number, data: unknown): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export default async function handler(req: ApiRequest, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    send(res, 405, { error: 'Use POST /api/chat.' });
    return;
  }
  try {
    let body = req.body;
    if (typeof body === 'string' && body.trim()) {
      body = JSON.parse(body);
    } else if (body === undefined) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? JSON.parse(raw) : {};
    }
    const request = sanitizeZoharRequest(body);
    if (!request) {
      send(res, 400, { error: 'A non-empty message is required.' });
      return;
    }
    const result = await runZoharBrain(request, {
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL,
    });
    send(res, 200, result);
  } catch (err) {
    console.error('[Animate /api/chat]', err);
    send(res, 500, { error: err instanceof Error ? err.message : 'Something went wrong.' });
  }
}
