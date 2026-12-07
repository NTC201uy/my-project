import type { IncomingMessage, ServerResponse } from 'node:http';
import { generateYukiReply, type ChatTurn } from '../server/yukiChat';

interface ApiRequest extends IncomingMessage {
  body?: {
    message?: unknown;
    history?: unknown;
  };
}

interface ApiResponse extends ServerResponse {
  status?: (code: number) => ApiResponse;
  json?: (data: unknown) => void;
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const send = (statusCode: number, data: unknown) => {
    if (res.status && res.json) {
      const responseWithStatus = res.status(statusCode);
      if (responseWithStatus.json) {
        responseWithStatus.json(data);
        return;
      }
    }
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(data));
  };

  if (req.method !== 'POST') {
    send(405, { error: 'Method not allowed. Use POST /api/chat.' });
    return;
  }

  try {
    let body = req.body;
    if (!body) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? JSON.parse(raw) : {};
    }

    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!message) {
      send(400, { error: 'A non-empty message is required.' });
      return;
    }

    const history: ChatTurn[] = Array.isArray(body?.history)
      ? body.history
          .filter(
            (item): item is ChatTurn =>
              Boolean(item) &&
              typeof item === 'object' &&
              ((item as ChatTurn).role === 'user' || (item as ChatTurn).role === 'yuki') &&
              typeof (item as ChatTurn).content === 'string',
          )
          .slice(-20)
      : [];

    const result = await generateYukiReply({
      message,
      history,
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    });

    send(200, result);
  } catch (err) {
    console.error('[Animate /api/chat] Error:', err);
    const errorMessage =
      err instanceof Error ? err.message : 'Something went wrong talking to Yuki.';
    send(500, { error: errorMessage });
  }
}
