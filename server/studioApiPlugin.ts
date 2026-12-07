import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI, Modality } from '@google/genai';
import { loadEnv, type Connect, type Plugin } from 'vite';
import { runBrain, sanitizeBrainRequest } from '../shared/brain';
import { DEFAULT_LIVE_MODEL } from '../shared/entities';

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

function attachRoutes(middlewares: Connect.Server, getEnv: () => Record<string, string>): void {
  // 1. /api/chat — Yuki & Zohar text/memory/upgrade brain
  middlewares.use('/api/chat', (req, res, next) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST /api/chat.' });
      return;
    }

    void (async () => {
      try {
        const request = sanitizeBrainRequest(await readJsonBody(req));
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
        console.error('[Animate /api/chat]', err);
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Something went wrong in /api/chat.',
        });
      }
    })().catch(next);
  });

  // 2. /api/live-token — mints a short-lived ephemeral token for browser Gemini Live WebSocket
  middlewares.use('/api/live-token', (req, res, next) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST /api/live-token.' });
      return;
    }

    void (async () => {
      try {
        const env = getEnv();
        const apiKey = (env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
        if (!apiKey) {
          sendJson(res, 400, {
            error: 'No server GEMINI_API_KEY set. Add one in .env or paste your key in Settings.',
          });
          return;
        }

        const body = (await readJsonBody(req).catch(() => ({}))) as { model?: string };
        const model =
          (typeof body.model === 'string' && body.model.trim()) ||
          env.GEMINI_LIVE_MODEL ||
          process.env.GEMINI_LIVE_MODEL ||
          DEFAULT_LIVE_MODEL;

        const now = Date.now();
        const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
        const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { apiVersion: 'v1alpha' },
        });

        const token = await ai.authTokens.create({
          config: {
            uses: 1,
            expireTime,
            newSessionExpireTime,
            liveConnectConstraints: {
              model: model.startsWith('models/') ? model : `models/${model}`,
              config: {
                responseModalities: [Modality.AUDIO],
              },
            },
          },
        });

        sendJson(res, 200, { token: token.name, model });
      } catch (err) {
        console.error('[Animate /api/live-token]', err);
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Failed to create Gemini Live token.',
        });
      }
    })().catch(next);
  });

  // 3. /api/mcp-proxy — forwards MCP Streamable HTTP requests when remote servers block browser CORS
  middlewares.use('/api/mcp-proxy', (req, res, next) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST /api/mcp-proxy.' });
      return;
    }

    void (async () => {
      try {
        const body = (await readJsonBody(req)) as {
          url?: string;
          token?: string;
          sessionId?: string;
          protocolVersion?: string;
          payload?: unknown;
        };

        if (!body.url || !/^https?:\/\//i.test(body.url)) {
          sendJson(res, 400, { error: 'A valid http(s) MCP URL is required.' });
          return;
        }

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': body.protocolVersion || '2025-06-18',
        };
        if (body.sessionId) headers['Mcp-Session-Id'] = body.sessionId;
        if (body.token) headers.Authorization = `Bearer ${body.token}`;

        const upstream = await fetch(body.url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body.payload ?? {}),
        });

        const responseText = await upstream.text();
        res.statusCode = upstream.status;
        res.setHeader(
          'Content-Type',
          upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        );
        const upstreamSession = upstream.headers.get('mcp-session-id');
        if (upstreamSession) {
          res.setHeader('Mcp-Session-Id', upstreamSession);
        }
        res.end(responseText);
      } catch (err) {
        console.error('[Animate /api/mcp-proxy]', err);
        sendJson(res, 502, {
          error: err instanceof Error ? err.message : 'MCP proxy failed to reach server.',
        });
      }
    })().catch(next);
  });
}

export function studioApiPlugin(): Plugin {
  let mode = 'development';
  let envDir = process.cwd();

  return {
    name: 'animate-studio-api',
    configResolved(config) {
      mode = config.mode;
      envDir = config.envDir || process.cwd();
    },
    configureServer(server) {
      attachRoutes(server.middlewares, () => loadEnv(mode, envDir, ''));
    },
    configurePreviewServer(server) {
      attachRoutes(server.middlewares, () => loadEnv(mode, envDir, ''));
    },
  };
}
