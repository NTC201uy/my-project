import type { IncomingMessage, ServerResponse } from 'node:http';

interface ApiRequest extends IncomingMessage {
  body?: unknown;
}

function setCors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  setCors(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function parseBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body) as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

export default async function handler(req: ApiRequest, res: ServerResponse): Promise<void> {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Use POST /api/mcp-oauth.' });
    return;
  }

  try {
    const body = await parseBody(req);
    const action = String(body.action || '');

    if (action === 'prepare') {
      const mcpUrl = String(body.mcpUrl || '').trim();
      const redirectUri = String(body.redirectUri || '').trim();
      if (!/^https?:\/\//i.test(mcpUrl)) {
        sendJson(res, 400, { error: 'Valid mcpUrl required.' });
        return;
      }

      const parsed = new URL(mcpUrl);
      let resourceMetaUrl = `${parsed.origin}/.well-known/oauth-protected-resource${parsed.pathname}`;

      const probe = await fetch(mcpUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      }).catch(() => null);

      const wwwAuth = probe?.headers.get('www-authenticate') ?? '';
      const rmMatch = wwwAuth.match(/resource_metadata="([^"]+)"/i);
      if (rmMatch?.[1]) resourceMetaUrl = rmMatch[1];

      const rmRes = await fetch(resourceMetaUrl);
      if (!rmRes.ok) {
        sendJson(res, 502, { error: `OAuth resource metadata fetch failed (${rmRes.status}).` });
        return;
      }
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
      if (!asRes.ok) {
        sendJson(res, 502, { error: `Auth server metadata failed (${asRes.status}).` });
        return;
      }
      const asMeta = (await asRes.json()) as {
        authorization_endpoint?: string;
        token_endpoint?: string;
        registration_endpoint?: string;
      };

      if (!asMeta.authorization_endpoint || !asMeta.token_endpoint || !asMeta.registration_endpoint) {
        sendJson(res, 502, { error: 'Auth server missing OAuth 2.1 endpoints.' });
        return;
      }

      const regRes = await fetch(asMeta.registration_endpoint, {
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
      if (!regRes.ok) {
        const errText = await regRes.text().catch(() => '');
        sendJson(res, 502, {
          error: `Dynamic client registration failed (${regRes.status}): ${errText.slice(0, 200)}`,
        });
        return;
      }
      const reg = (await regRes.json()) as { client_id?: string };
      if (!reg.client_id) {
        sendJson(res, 502, { error: 'Auth server did not return a client_id.' });
        return;
      }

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
      const tokData = (await tokRes.json().catch(() => ({}))) as Record<string, unknown>;
      sendJson(res, tokRes.status, tokData);
      return;
    }

    sendJson(res, 400, { error: `Unknown OAuth action: "${action}"` });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'OAuth error.' });
  }
}
