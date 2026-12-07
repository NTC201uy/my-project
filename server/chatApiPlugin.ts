import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv, type Plugin } from 'vite';
import { generateYukiReply, type ChatTurn } from './yukiChat';

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function attachChatRoute(
  middlewares: {
    use: (
      path: string,
      handler: (
        req: IncomingMessage,
        res: ServerResponse,
        next: (err?: unknown) => void,
      ) => void,
    ) => void;
  },
  getEnv: () => Record<string, string>,
): void {
  middlewares.use('/api/chat', (req, res, next) => {
    if (req.method !== 'POST') {
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      sendJson(res, 405, { error: 'Method not allowed. Use POST /api/chat.' });
      return;
    }

    void (async () => {
      try {
        const body = (await readJsonBody(req)) as {
          message?: unknown;
          history?: unknown;
        };

        const message = typeof body?.message === 'string' ? body.message.trim() : '';
        if (!message) {
          sendJson(res, 400, { error: 'A non-empty message is required.' });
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

        const env = getEnv();
        const apiKey = env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
        const model = env.GEMINI_MODEL || process.env.GEMINI_MODEL || 'gemini-2.5-flash';

        const result = await generateYukiReply({
          message,
          history,
          apiKey,
          model,
        });

        sendJson(res, 200, result);
      } catch (err) {
        console.error('[Animate /api/chat] Error:', err);
        const errorMessage =
          err instanceof Error ? err.message : 'Something went wrong talking to Yuki.';
        sendJson(res, 500, { error: errorMessage });
      }
    })().catch(next);
  });
}

export function chatApiPlugin(): Plugin {
  let mode = 'development';
  let envDir = process.cwd();

  return {
    name: 'animate-chat-api',
    configResolved(config) {
      mode = config.mode;
      envDir = config.envDir || process.cwd();
    },
    configureServer(server) {
      attachChatRoute(server.middlewares, () => loadEnv(mode, envDir, ''));
    },
    configurePreviewServer(server) {
      attachChatRoute(server.middlewares, () => loadEnv(mode, envDir, ''));
    },
  };
}
