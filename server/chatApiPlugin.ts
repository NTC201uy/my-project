import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv, type Connect, type Plugin } from 'vite';
import { runBrain, sanitizeRequest } from '../shared/brain';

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

function attachChatRoute(middlewares: Connect.Server, getEnv: () => Record<string, string>): void {
  middlewares.use('/api/chat', (req, res, next) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed. Use POST /api/chat.' });
      return;
    }

    void (async () => {
      try {
        const request = sanitizeRequest(await readJsonBody(req));
        if (!request) {
          sendJson(res, 400, { error: 'A non-empty message is required.' });
          return;
        }

        const env = getEnv();
        const result = await runBrain(request, {
          apiKey: env.GEMINI_API_KEY || process.env.GEMINI_API_KEY,
          model: env.GEMINI_MODEL || process.env.GEMINI_MODEL,
        });
        sendJson(res, 200, result);
      } catch (err) {
        console.error('[Animate /api/chat] Error:', err);
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Something went wrong.',
        });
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
