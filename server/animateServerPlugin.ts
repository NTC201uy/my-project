import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { GoogleGenAI, Modality } from '@google/genai';
import { loadEnv, type Connect, type Plugin } from 'vite';
import type { ConversationTurn, EvolutionProposal } from '../shared/types';
import { runZoharBrain, sanitizeZoharRequest } from '../shared/zoharBrain';
import { DEFAULT_LIVE_MODEL } from '../shared/zoharPersona';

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

function attachRoutes(
  middlewares: Connect.Server,
  getEnv: () => Record<string, string>,
  projectRoot: string,
): void {
  // 1. POST /api/chat — Zohar's multimodal temporal & evolution brain
  middlewares.use('/api/chat', (req, res, next) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST /api/chat.' });
      return;
    }
    void (async () => {
      try {
        const request = sanitizeZoharRequest(await readJsonBody(req));
        if (!request) {
          sendJson(res, 400, { error: 'A non-empty message is required.' });
          return;
        }
        const env = getEnv();
        const result = await runZoharBrain(request, {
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

  // 2. POST /api/live-token — ephemeral Gemini Live WebSocket token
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
        sendJson(res, 200, { token: token.name, model });
      } catch (err) {
        console.error('[Animate /api/live-token]', err);
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Failed to create Live token.',
        });
      }
    })().catch(next);
  });

  // 3. POST /api/mcp-proxy — forwards Yuki's Streamable HTTP MCP calls cleanly (avoids browser CORS)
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
        const text = await upstream.text();
        res.statusCode = upstream.status;
        res.setHeader(
          'Content-Type',
          upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        );
        const sid = upstream.headers.get('mcp-session-id');
        if (sid) res.setHeader('Mcp-Session-Id', sid);
        res.end(text);
      } catch (err) {
        console.error('[Animate /api/mcp-proxy]', err);
        sendJson(res, 502, {
          error: err instanceof Error ? err.message : 'MCP proxy request failed.',
        });
      }
    })().catch(next);
  });

  // 4. POST /api/evolve — persists Zohar <-> Yuki upgrade proposals & dialogue digest
  // directly into evolution/UPGRADE_LOG.json and evolution/CONVERSATION_DIGEST.md so
  // Antigravity can read their conversations and continuously upgrade the codebase!
  middlewares.use('/api/evolve', (req, res, next) => {
    if (req.method === 'GET') {
      try {
        const logPath = join(projectRoot, 'evolution', 'UPGRADE_LOG.json');
        const data = existsSync(logPath) ? JSON.parse(readFileSync(logPath, 'utf8')) : { proposals: [] };
        sendJson(res, 200, data);
      } catch {
        sendJson(res, 200, { proposals: [] });
      }
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use GET or POST /api/evolve.' });
      return;
    }

    void (async () => {
      try {
        const body = (await readJsonBody(req)) as {
          proposals?: EvolutionProposal[];
          recentDialogue?: ConversationTurn[];
          streamTimeline?: string[];
          yukiConnected?: boolean;
          yukiName?: string;
        };

        const evoDir = join(projectRoot, 'evolution');
        mkdirSync(evoDir, { recursive: true });

        const logPath = join(evoDir, 'UPGRADE_LOG.json');
        let existing: { updatedAt?: string; proposals: EvolutionProposal[] } = { proposals: [] };
        if (existsSync(logPath)) {
          try {
            existing = JSON.parse(readFileSync(logPath, 'utf8')) as typeof existing;
          } catch {
            existing = { proposals: [] };
          }
        }

        const incoming = Array.isArray(body.proposals) ? body.proposals : [];
        const merged = [...existing.proposals];
        for (const p of incoming) {
          if (!merged.some((e) => e.title.toLowerCase() === p.title.toLowerCase())) {
            merged.push(p);
          }
        }

        const updatedLog = {
          updatedAt: new Date().toISOString(),
          yukiConnected: Boolean(body.yukiConnected),
          yukiName: body.yukiName || 'Yuki',
          proposals: merged.slice(-50),
        };
        writeFileSync(logPath, JSON.stringify(updatedLog, null, 2), 'utf8');

        // Also write a crisp human & Antigravity-readable Markdown digest
        const digestLines: string[] = [
          '# Animate AI-to-AI Evolution Digest (For Antigravity)',
          `Last updated: ${updatedLog.updatedAt}`,
          `Active AIs: ${body.yukiConnected ? `2 AIs — Zohar (Animate) ↔ ${body.yukiName || 'Yuki'} (MCP)` : '1 AI — Zohar (Animate)'}`,
          '',
          '## Upgrade Proposals Extracted from AI Conversations',
          ...updatedLog.proposals
            .slice(-20)
            .map(
              (p) =>
                `- [${p.category}${p.appliedLive ? ' · applied live' : ' · code upgrade'}] **${p.title}** — ${p.detail}`,
            ),
          '',
          '## Recent Live Stream Timeline',
          ...(body.streamTimeline ?? []).slice(-8).map((s) => `- ${s}`),
          '',
          '## Recent Conversation Excerpt',
          ...(body.recentDialogue ?? []).slice(-16).map((t) => {
            const name =
              t.role === 'yuki_mcp'
                ? `${t.speakerName || 'Yuki'} (MCP)`
                : t.role === 'zohar'
                  ? 'Zohar'
                  : t.role === 'user'
                    ? 'User'
                    : 'System';
            return `- **${name}**: ${t.content}`;
          }),
        ];

        writeFileSync(join(evoDir, 'CONVERSATION_DIGEST.md'), digestLines.join('\n') + '\n', 'utf8');
        sendJson(res, 200, { saved: true, totalProposals: updatedLog.proposals.length });
      } catch (err) {
        console.error('[Animate /api/evolve]', err);
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Failed to save evolution log.',
        });
      }
    })().catch(next);
  });
}

export function animateServerPlugin(): Plugin {
  let mode = 'development';
  let envDir = process.cwd();

  return {
    name: 'animate-v4-api',
    configResolved(config) {
      mode = config.mode;
      envDir = config.envDir || process.cwd();
    },
    configureServer(server) {
      attachRoutes(server.middlewares, () => loadEnv(mode, envDir, ''), envDir);
    },
    configurePreviewServer(server) {
      attachRoutes(server.middlewares, () => loadEnv(mode, envDir, ''), envDir);
    },
  };
}
