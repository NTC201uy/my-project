import type { IncomingMessage, ServerResponse } from 'node:http';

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

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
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
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
    const sid = upstream.headers.get('mcp-session-id');
    if (sid) res.setHeader('Mcp-Session-Id', sid);
    res.end(text);
  } catch (err) {
    console.error('[Animate /api/mcp-proxy]', err);
    sendJson(res, 502, { error: err instanceof Error ? err.message : 'MCP proxy failed.' });
  }
}
