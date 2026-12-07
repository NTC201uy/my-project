import type { IncomingMessage, ServerResponse } from 'node:http';

interface ApiRequest extends IncomingMessage {
  body?: Record<string, unknown>;
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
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
    sendJson(res, 405, { error: 'Use POST /api/mcp-oauth.' });
    return;
  }
  try {
    let body = req.body;
    if (!body) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    }

    const action = String(body.action || '');
    if (action === 'prepare') {
      const mcpUrl = String(body.mcpUrl || '').trim();
      const redirectUri = String(body.redirectUri || '').trim();
      const parsed = new URL(mcpUrl);
      const rmRes = await fetch(`${parsed.origin}/.well-known/oauth-protected-resource${parsed.pathname}`);
      const rm = (await rmRes.json()) as {
        resource?: string;
        authorization_servers?: string[];
        scopes_supported?: string[];
      };
      const authIssuer = rm.authorization_servers?.[0];
      if (!authIssuer) {
        sendJson(res, 502, { error: 'No authorization server discovered.' });
        return;
      }
      const asRes = await fetch(`${authIssuer.replace(/\/$/, '')}/.well-known/oauth-authorization-server`);
      const asMeta = (await asRes.json()) as {
        authorization_endpoint?: string;
        token_endpoint?: string;
        registration_endpoint?: string;
      };
      const regRes = await fetch(String(asMeta.registration_endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Animate 3D Observatory',
          redirect_uris: [redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        }),
      });
      const reg = (await regRes.json()) as { client_id?: string };
      sendJson(res, 200, {
        authorizationEndpoint: asMeta.authorization_endpoint,
        tokenEndpoint: asMeta.token_endpoint,
        clientId: reg.client_id,
        resource: rm.resource || mcpUrl,
        scope: (rm.scopes_supported ?? ['mcp:connect:yuki', 'mcp:ask', 'mcp:say', 'mcp:events', 'offline_access']).join(' '),
      });
      return;
    }

    if (action === 'exchange' || action === 'refresh') {
      const form = new URLSearchParams(
        action === 'exchange'
          ? {
              grant_type: 'authorization_code',
              client_id: String(body.clientId || ''),
              code: String(body.code || ''),
              code_verifier: String(body.codeVerifier || ''),
              redirect_uri: String(body.redirectUri || ''),
            }
          : {
              grant_type: 'refresh_token',
              client_id: String(body.clientId || ''),
              refresh_token: String(body.refreshToken || ''),
            },
      );
      if (body.resource) form.set('resource', String(body.resource));
      const tokRes = await fetch(String(body.tokenEndpoint || ''), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      sendJson(res, tokRes.status, await tokRes.json().catch(() => ({})));
      return;
    }

    sendJson(res, 400, { error: 'Unknown action.' });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'OAuth error.' });
  }
}
