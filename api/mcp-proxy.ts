import type { IncomingMessage, ServerResponse } from 'node:http';

const DEFAULT_YUKI_MCP_URL = 'https://mcp.animates.ai/mcp/yuki';

interface McpProxyBody {
  url?: string;
  token?: string;
  sessionId?: string;
  protocolVersion?: string;
  payload?: unknown;
}

interface ApiRequest extends IncomingMessage {
  body?: unknown;
}

interface CachedServerToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

let cachedToken: CachedServerToken | null = null;
let inflightRefresh: Promise<string | null> | null = null;

function canUseServerAuthForUrl(targetUrl: string): boolean {
  try {
    const target = new URL(targetUrl);
    const configured = new URL((process.env.YUKI_MCP_URL || DEFAULT_YUKI_MCP_URL).trim());
    return target.origin.toLowerCase() === configured.origin.toLowerCase();
  } catch {
    return false;
  }
}

async function refreshServerYukiToken(resourceUrl?: string): Promise<string | null> {
  const refreshToken = (cachedToken?.refreshToken || process.env.YUKI_MCP_REFRESH_TOKEN || '').trim();
  const clientId = (process.env.YUKI_MCP_CLIENT_ID || '').trim();
  const tokenEndpoint = (process.env.YUKI_MCP_TOKEN_ENDPOINT || '').trim();
  if (!refreshToken || !clientId || !tokenEndpoint) return null;

  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      const form = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
      });
      const resource = (resourceUrl || process.env.YUKI_MCP_URL || DEFAULT_YUKI_MCP_URL).trim();
      if (resource) form.set('resource', resource);

      const res = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: form.toString(),
      });
      if (!res.ok) return null;

      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const accessToken = typeof data.access_token === 'string' ? data.access_token.trim() : '';
      if (!accessToken) return null;

      const expiresIn = typeof data.expires_in === 'number' ? data.expires_in : 3600;
      cachedToken = {
        accessToken,
        refreshToken:
          typeof data.refresh_token === 'string' && data.refresh_token.trim()
            ? data.refresh_token.trim()
            : refreshToken,
        expiresAt: Date.now() + expiresIn * 1000,
      };
      return accessToken;
    } catch {
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

async function resolveServerYukiToken(targetUrl: string): Promise<string | null> {
  if (!canUseServerAuthForUrl(targetUrl)) return null;

  if (cachedToken?.accessToken) {
    if (!cachedToken.expiresAt || Date.now() < cachedToken.expiresAt - 120_000) {
      return cachedToken.accessToken;
    }
    const refreshed = await refreshServerYukiToken(targetUrl);
    if (refreshed) return refreshed;
    return cachedToken.accessToken;
  }

  const envToken = (process.env.YUKI_MCP_TOKEN || '').trim();
  if (envToken) return envToken;

  return refreshServerYukiToken(targetUrl);
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function readUpstreamMcpBody(upstream: Response, expectedId?: number | string): Promise<string> {
  const ct = (upstream.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('text/event-stream') || !upstream.body) {
    return upstream.text();
  }

  // Streamable HTTP MCP servers may keep an SSE stream open after emitting the JSON-RPC response.
  // Stop reading as soon as we receive the matching JSON-RPC reply so serverless never hangs until 504!
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let accumulated = '';
  const deadline = Date.now() + 12_000;

  try {
    while (Date.now() < deadline) {
      const remaining = Math.max(50, deadline - Date.now());
      const readRes = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), remaining),
        ),
      ]);
      if (readRes.done) break;
      if (readRes.value) {
        accumulated += decoder.decode(readRes.value, { stream: true });
        const blocks = accumulated.split(/\r?\n\r?\n/);
        // Check all complete blocks (all except the last partial trailing segment)
        for (let i = 0; i < blocks.length - 1; i += 1) {
          const data = blocks[i]
            .split(/\r?\n/)
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
            .join('\n');
          if (!data || data === '[DONE]') continue;
          try {
            const parsed = JSON.parse(data) as { id?: number | string; result?: unknown; error?: unknown };
            const idMatches =
              expectedId !== undefined && parsed.id !== undefined && String(parsed.id) === String(expectedId);
            if (idMatches || parsed.result !== undefined || parsed.error !== undefined) {
              await reader.cancel().catch(() => undefined);
              return accumulated;
            }
          } catch {
            // keep reading
          }
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return accumulated;
}

export default async function handler(req: ApiRequest, res: ServerResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Use POST /api/mcp-proxy.' });
    return;
  }
  try {
    let body: McpProxyBody;
    if (req.body && typeof req.body === 'object') {
      body = req.body as McpProxyBody;
    } else if (typeof req.body === 'string' && req.body.trim()) {
      body = JSON.parse(req.body) as McpProxyBody;
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? (JSON.parse(raw) as McpProxyBody) : {};
    }
    if (!body?.url || !/^https?:\/\//i.test(body.url)) {
      sendJson(res, 400, { error: 'A valid http(s) MCP URL is required.' });
      return;
    }

    const clientToken = body.token?.trim() || '';
    let usedServerAuth = false;
    let authToken = clientToken;
    if (!authToken) {
      const serverToken = await resolveServerYukiToken(body.url);
      if (serverToken) {
        authToken = serverToken;
        usedServerAuth = true;
      }
    }

    const forward = (token: string) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': body.protocolVersion || '2025-06-18',
      };
      if (body.sessionId) headers['Mcp-Session-Id'] = body.sessionId;
      if (token) headers.Authorization = `Bearer ${token}`;
      return fetch(body.url!, {
        method: 'POST',
        headers,
        body: JSON.stringify(body.payload ?? {}),
      });
    };

    let upstream = await forward(authToken);

    if ((upstream.status === 401 || upstream.status === 403) && usedServerAuth && canUseServerAuthForUrl(body.url)) {
      const refreshed = await refreshServerYukiToken(body.url);
      if (refreshed) {
        upstream = await forward(refreshed);
      }
    }

    const rpcId =
      body.payload && typeof body.payload === 'object' && 'id' in (body.payload as Record<string, unknown>)
        ? ((body.payload as Record<string, unknown>).id as number | string | undefined)
        : undefined;
    const text = await readUpstreamMcpBody(upstream, rpcId);
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
    const sid = upstream.headers.get('mcp-session-id');
    if (sid) res.setHeader('Mcp-Session-Id', sid);
    res.end(text);
  } catch (err) {
    console.error('[Animate /api/mcp-proxy]', err);
    sendJson(res, 502, { error: err instanceof Error ? err.message : 'MCP proxy failed.' });
  }
}
