// Self-contained Vercel Serverless Route: GET/POST /api/mcp-oauth
// ZERO cross-folder relative imports so @vercel/node compiles & runs cleanly under every TS/ESM config.
// Features:
//   - Compact AES-256-GCM sealed OAuth `state` (~215 chars) + HttpOnly SameSite=Lax cookie
//   - Works even if iOS Safari / WKWebView drops cookies or partitions iframe localStorage
//   - HTML callback trampoline writes token directly into localStorage + BroadcastChannel and redirects cleanly
//   - Full backward-compatible POST /api/mcp-oauth (`prepare`, `exchange`, `refresh`)

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const DEFAULT_YUKI_MCP_URL = 'https://mcp.animates.ai/mcp/yuki';
const ANIMATES_MCP_PREFIX = 'https://mcp.animates.ai/mcp/';
const ANIMATES_TOKEN_ENDPOINT = 'https://api.animates.ai/api/auth/oauth2/token';
const PKCE_COOKIE_NAME = 'animate_mcp_pkce';
const PKCE_TTL_MS = 20 * 60 * 1000;

interface ApiRequest extends IncomingMessage {
  body?: unknown;
  originalUrl?: string;
}

/** Compact serialized PKCE payload (~120 bytes plaintext -> ~215 chars sealed base64url). */
interface CompactSealedPayload {
  /** CSRF nonce (8 bytes b64url) */
  n: string;
  /** PKCE code_verifier (32 bytes b64url) */
  v: string;
  /** OAuth client_id */
  c: string;
  /** Token endpoint (omitted when equal to ANIMATES_TOKEN_ENDPOINT) */
  t?: string;
  /** MCP URL (short companion slug when under https://mcp.animates.ai/mcp/) */
  m: string;
  /** Companion display name (omitted when 'Yuki') */
  a?: string;
  /** Return URL (omitted when `${origin}/`) */
  u?: string;
  /** Expiry epoch seconds */
  e: number;
}

interface ProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
}

interface DiscoveryRegistrationResult {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  clientId: string;
  resource: string;
  scope: string;
}

const dcrCache = new Map<string, { res: DiscoveryRegistrationResult; at: number }>();
const DCR_CACHE_TTL_MS = 30 * 60 * 1000;

function setCors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  setCors(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

function deriveSealKey(host: string): Buffer {
  const seed = [
    process.env.OAUTH_STATE_SECRET,
    process.env.YUKI_MCP_CLIENT_ID,
    process.env.GEMINI_API_KEY,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    host,
    'animate-mcp-oauth-pkce-v3',
  ]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join('|');
  return createHash('sha256').update(seed).digest();
}

function sealPkcePayload(payload: CompactSealedPayload, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return base64UrlEncode(Buffer.concat([iv, tag, encrypted]));
}

function unsealPkcePayload(raw: string, key: Buffer): CompactSealedPayload | null {
  try {
    const packed = base64UrlDecode(raw);
    if (packed.length < 29) return null;
    const iv = packed.subarray(0, 12);
    const tag = packed.subarray(12, 28);
    const ciphertext = packed.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as CompactSealedPayload;
  } catch {
    return null;
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function buildCookieHeader(value: string, isHttps: boolean, maxAgeSeconds: number): string {
  const parts = [
    `${PKCE_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/api/mcp-oauth',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function resolveRequestOrigin(req: ApiRequest): { proto: 'http' | 'https'; host: string; origin: string } {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:5173')
    .split(',')[0]
    .trim();
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(rawHost);
  const proto: 'http' | 'https' =
    forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : isLocalHost
        ? 'http'
        : 'https';
  return { proto, host: rawHost, origin: `${proto}://${rawHost}` };
}

function sanitizeReturnTo(raw: string | null | undefined, backendOrigin: string): string {
  const fallback = `${backendOrigin}/`;
  if (!raw?.trim()) return fallback;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    const backendParsed = new URL(backendOrigin);
    const host = parsed.hostname.toLowerCase();
    const allowed =
      parsed.origin.toLowerCase() === backendParsed.origin.toLowerCase() ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.vercel.app') ||
      host === 'antigravity.luch.dev' ||
      host.endsWith('.luch.dev');
    if (!allowed) return fallback;
    for (const key of ['code', 'state', 'error', 'error_description', 'iss']) {
      parsed.searchParams.delete(key);
    }
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return fallback;
  }
}

function normalizeMcpUrl(raw: string): string {
  const parsed = new URL(raw.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('MCP URL must start with http:// or https://.');
  }
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  }
  parsed.hash = '';
  return parsed.toString();
}

function encodeMcpShort(mcpUrl: string): string {
  return mcpUrl.startsWith(ANIMATES_MCP_PREFIX) ? mcpUrl.slice(ANIMATES_MCP_PREFIX.length) : mcpUrl;
}

function decodeMcpShort(short: string): string {
  return /^https?:\/\//i.test(short) ? short : `${ANIMATES_MCP_PREFIX}${short}`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function safeJsonForScript(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function redirectWithHash(
  res: ServerResponse,
  returnTo: string,
  hashKey: 'animate_oauth' | 'animate_oauth_error',
  value: string,
  clearCookie?: string,
): void {
  const cleanReturn = returnTo.split('#')[0];
  const location = `${cleanReturn}#${hashKey}=${encodeURIComponent(value)}`;
  if (clearCookie) res.setHeader('Set-Cookie', clearCookie);
  res.statusCode = 302;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', location);
  res.end();
}

function sendOAuthSuccessTrampoline(
  res: ServerResponse,
  bundle: Record<string, unknown>,
  returnTo: string,
  sameOrigin: boolean,
  clearCookie: string,
): void {
  const cleanReturn = returnTo.split('#')[0];
  const targetUrl = sameOrigin
    ? cleanReturn
    : `${cleanReturn}#animate_oauth=${encodeURIComponent(base64UrlEncode(JSON.stringify(bundle)))}`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Signed in to Animate</title>
  <style>
    body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#050611;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;padding:24px;text-align:center}
    .card{max-width:380px;background:#0c1026;border:1px solid rgba(52,211,153,.35);border-radius:16px;padding:24px}
    a{display:inline-block;margin-top:16px;padding:10px 18px;border-radius:10px;background:#34d399;color:#020617;font-weight:600;text-decoration:none}
  </style>
</head>
<body>
  <div class="card">
    <h2 style="margin:0 0 8px;color:#fff;font-size:18px">Signed in to Animates.ai</h2>
    <p style="margin:0;font-size:13px;color:#94a3b8">Connecting Yuki and returning to Animate…</p>
    <a id="go" href="${escapeHtml(targetUrl)}">Open Animate Now</a>
  </div>
  <script>
    (function(){
      var bundle = ${safeJsonForScript(bundle)};
      try { localStorage.setItem('animate.mcp.oauth.token', JSON.stringify(bundle)); } catch (e) {}
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          var ch = new BroadcastChannel('animate-mcp-oauth-sync');
          ch.postMessage({ type: 'oauth-token', bundle: bundle });
          ch.close();
        }
      } catch (e) {}
      window.location.replace(${safeJsonForScript(targetUrl)});
    })();
  </script>
</body>
</html>`;

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Set-Cookie', clearCookie);
  res.end(html);
}

async function parseJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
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

async function fetchAuthServerMetadata(authIssuer: string): Promise<{
  authorization_endpoint?: string;
  token_endpoint?: string;
  registration_endpoint?: string;
}> {
  const parsedIssuer = new URL(authIssuer);
  const cleanPath = parsedIssuer.pathname.replace(/\/+$/, '');
  const trimmedIssuer = authIssuer.replace(/\/+$/, '');

  const candidates = Array.from(
    new Set([
      cleanPath
        ? `${parsedIssuer.origin}/.well-known/oauth-authorization-server${cleanPath}`
        : `${parsedIssuer.origin}/.well-known/oauth-authorization-server`,
      `${trimmedIssuer}/.well-known/oauth-authorization-server`,
      `${parsedIssuer.origin}/.well-known/oauth-authorization-server`,
      `${trimmedIssuer}/.well-known/openid-configuration`,
    ]),
  );

  let lastStatus = 0;
  for (const url of candidates) {
    const res = await fetch(url).catch(() => null);
    if (!res) continue;
    lastStatus = res.status;
    if (!res.ok) continue;
    const meta = (await res.json().catch(() => null)) as {
      authorization_endpoint?: string;
      token_endpoint?: string;
      registration_endpoint?: string;
    } | null;
    if (meta?.authorization_endpoint && meta?.token_endpoint) {
      return meta;
    }
  }
  throw new Error(`Auth server metadata discovery failed (${lastStatus || 'unreachable'}).`);
}

async function discoverAndRegisterOAuth(
  rawMcpUrl: string,
  redirectUri: string,
): Promise<DiscoveryRegistrationResult> {
  const mcpUrl = normalizeMcpUrl(rawMcpUrl);
  const parsedRedirect = new URL(redirectUri);
  if (parsedRedirect.protocol !== 'http:' && parsedRedirect.protocol !== 'https:') {
    throw new Error('Valid http(s) redirectUri is required.');
  }

  const cacheKey = `${mcpUrl}|${redirectUri}`;
  const cached = dcrCache.get(cacheKey);
  if (cached && Date.now() - cached.at < DCR_CACHE_TTL_MS) {
    return cached.res;
  }

  const parsedMcp = new URL(mcpUrl);
  const resourceMetaCandidates: string[] = [];

  const probe = await fetch(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  }).catch(() => null);

  const wwwAuth = probe?.headers.get('www-authenticate') ?? '';
  const rmMatch = wwwAuth.match(/resource_metadata="([^"]+)"/i);
  if (rmMatch?.[1]) resourceMetaCandidates.push(rmMatch[1]);
  resourceMetaCandidates.push(
    `${parsedMcp.origin}/.well-known/oauth-protected-resource${parsedMcp.pathname}`,
    `${parsedMcp.origin}/.well-known/oauth-protected-resource`,
  );

  let rm: ProtectedResourceMetadata | null = null;
  let lastRmStatus = 0;
  for (const candidate of Array.from(new Set(resourceMetaCandidates))) {
    const rmRes = await fetch(candidate).catch(() => null);
    if (!rmRes) continue;
    lastRmStatus = rmRes.status;
    if (!rmRes.ok) continue;
    const parsed = (await rmRes.json().catch(() => null)) as ProtectedResourceMetadata | null;
    if (parsed?.authorization_servers?.length) {
      rm = parsed;
      break;
    }
  }
  if (!rm?.authorization_servers?.[0]) {
    throw new Error(`OAuth resource metadata fetch failed (${lastRmStatus || 'no authorization_servers'}).`);
  }

  const asMeta = await fetchAuthServerMetadata(rm.authorization_servers[0]);
  if (!asMeta.authorization_endpoint || !asMeta.token_endpoint || !asMeta.registration_endpoint) {
    throw new Error('Auth server is missing required OAuth 2.1 endpoints.');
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
    throw new Error(`Dynamic client registration failed (${regRes.status}): ${errText.slice(0, 200)}`);
  }
  const reg = (await regRes.json()) as { client_id?: string };
  if (!reg.client_id) {
    throw new Error('Auth server did not return a client_id.');
  }

  const scopes =
    Array.isArray(rm.scopes_supported) && rm.scopes_supported.length > 0
      ? rm.scopes_supported
      : ['mcp:connect:yuki', 'mcp:ask', 'mcp:say', 'mcp:events', 'offline_access'];

  const result: DiscoveryRegistrationResult = {
    authorizationEndpoint: asMeta.authorization_endpoint,
    tokenEndpoint: asMeta.token_endpoint,
    clientId: reg.client_id,
    resource: rm.resource || mcpUrl,
    scope: scopes.join(' '),
  };
  dcrCache.set(cacheKey, { res: result, at: Date.now() });
  return result;
}

async function postTokenEndpoint(
  tokenEndpoint: string,
  form: URLSearchParams,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const parsed = new URL(tokenEndpoint);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Valid http(s) tokenEndpoint is required.');
  }
  const tokRes = await fetch(parsed.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
  });
  const text = await tokRes.text();
  let data: Record<string, unknown> = {};
  if (text.trim()) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text.slice(0, 200) };
    }
  }
  return { status: tokRes.status, data };
}

export default async function handler(req: ApiRequest, res: ServerResponse): Promise<void> {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method === 'GET') {
    const { proto, host, origin } = resolveRequestOrigin(req);
    const isHttps = proto === 'https';
    const callbackUri = `${origin}/api/mcp-oauth`;
    const reqUrl = new URL(req.originalUrl || req.url || '/api/mcp-oauth', origin);
    const action = reqUrl.searchParams.get('action') || '';
    const sealKey = deriveSealKey(host);
    const clearCookie = buildCookieHeader('', isHttps, 0);

    // 1. Start server-assisted OAuth redirect flow
    if (action === 'start') {
      const returnTo = sanitizeReturnTo(reqUrl.searchParams.get('returnTo'), origin);
      const rawMcpUrl = (reqUrl.searchParams.get('mcpUrl') || DEFAULT_YUKI_MCP_URL).trim();
      const companionName = (reqUrl.searchParams.get('companionName') || 'Yuki').trim() || 'Yuki';

      try {
        const mcpUrl = normalizeMcpUrl(rawMcpUrl);
        const prep = await discoverAndRegisterOAuth(mcpUrl, callbackUri);
        const nonce = base64UrlEncode(randomBytes(8));
        const codeVerifier = base64UrlEncode(randomBytes(32));
        const codeChallenge = base64UrlEncode(createHash('sha256').update(codeVerifier).digest());

        const compactPayload: CompactSealedPayload = {
          n: nonce,
          v: codeVerifier,
          c: prep.clientId,
          m: encodeMcpShort(mcpUrl),
          e: Math.floor((Date.now() + PKCE_TTL_MS) / 1000),
        };
        if (prep.tokenEndpoint !== ANIMATES_TOKEN_ENDPOINT) compactPayload.t = prep.tokenEndpoint;
        if (companionName !== 'Yuki') compactPayload.a = companionName;
        if (returnTo !== `${origin}/`) compactPayload.u = returnTo;

        const sealedState = sealPkcePayload(compactPayload, sealKey);

        const authUrl = new URL(prep.authorizationEndpoint);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('client_id', prep.clientId);
        authUrl.searchParams.set('redirect_uri', callbackUri);
        authUrl.searchParams.set('scope', prep.scope);
        authUrl.searchParams.set('state', sealedState);
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('resource', prep.resource);

        res.statusCode = 302;
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Set-Cookie', buildCookieHeader(nonce, isHttps, Math.floor(PKCE_TTL_MS / 1000)));
        res.setHeader('Location', authUrl.toString());
        res.end();
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not start Animates.ai OAuth sign-in.';
        redirectWithHash(res, returnTo, 'animate_oauth_error', msg, clearCookie);
        return;
      }
    }

    // 2. OAuth callback from Animates.ai
    const code = reqUrl.searchParams.get('code');
    const state = reqUrl.searchParams.get('state') || '';
    const oauthErr = reqUrl.searchParams.get('error');
    const oauthErrDesc = reqUrl.searchParams.get('error_description');

    const sealed = state ? unsealPkcePayload(state, sealKey) : null;
    const returnTo = sealed?.u ? sanitizeReturnTo(sealed.u, origin) : `${origin}/`;

    if (oauthErr) {
      const desc = oauthErrDesc ? `${oauthErr}: ${oauthErrDesc}` : oauthErr;
      redirectWithHash(res, returnTo, 'animate_oauth_error', `Animates.ai sign-in declined (${desc}).`, clearCookie);
      return;
    }

    if (!code || !state) {
      sendJson(res, 400, { error: 'Use GET /api/mcp-oauth?action=start or POST /api/mcp-oauth.' });
      return;
    }

    if (!sealed) {
      redirectWithHash(
        res,
        returnTo,
        'animate_oauth_error',
        'OAuth state mismatch or invalid session — tap "Sign in with Animates.ai" to try again.',
        clearCookie,
      );
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const cookieNonce = cookies[PKCE_COOKIE_NAME];
    if (cookieNonce && cookieNonce !== sealed.n) {
      redirectWithHash(res, returnTo, 'animate_oauth_error', 'OAuth state mismatch — aborted for security.', clearCookie);
      return;
    }

    if (Date.now() > sealed.e * 1000) {
      redirectWithHash(
        res,
        returnTo,
        'animate_oauth_error',
        'OAuth sign-in session expired after 20 minutes. Tap Sign In again.',
        clearCookie,
      );
      return;
    }

    const mcpUrl = decodeMcpShort(sealed.m);
    const tokenEndpoint = sealed.t || ANIMATES_TOKEN_ENDPOINT;
    const companionName = sealed.a || 'Yuki';

    try {
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: sealed.c,
        code,
        code_verifier: sealed.v,
        redirect_uri: callbackUri,
        resource: mcpUrl,
      });

      const { status, data } = await postTokenEndpoint(tokenEndpoint, form);
      const accessToken = typeof data.access_token === 'string' ? data.access_token.trim() : '';
      if (status < 200 || status >= 300 || !accessToken) {
        const errDetail =
          (typeof data.error_description === 'string' && data.error_description) ||
          (typeof data.error === 'string' && data.error) ||
          `Token exchange failed (HTTP ${status})`;
        redirectWithHash(res, returnTo, 'animate_oauth_error', errDetail, clearCookie);
        return;
      }

      const expiresIn = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;
      const sameOrigin = new URL(returnTo).origin.toLowerCase() === origin.toLowerCase();
      const bundle = {
        accessToken,
        refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
        expiresAt: Date.now() + expiresIn * 1000,
        scope: typeof data.scope === 'string' ? data.scope : undefined,
        clientId: sealed.c,
        tokenEndpoint,
        resource: mcpUrl,
        mcpUrl,
        companionName,
        backendUrl: sameOrigin ? undefined : origin,
        savedAt: Date.now(),
      };

      sendOAuthSuccessTrampoline(res, bundle, returnTo, sameOrigin, clearCookie);
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth token exchange failed.';
      redirectWithHash(res, returnTo, 'animate_oauth_error', msg, clearCookie);
      return;
    }
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Use GET or POST /api/mcp-oauth.' });
    return;
  }

  try {
    const body = await parseJsonBody(req);
    const action = String(body.action || '');

    if (action === 'prepare') {
      const mcpUrl = String(body.mcpUrl || '').trim();
      const redirectUri = String(body.redirectUri || '').trim();
      if (!/^https?:\/\//i.test(mcpUrl)) {
        sendJson(res, 400, { error: 'Valid mcpUrl required.' });
        return;
      }
      if (!/^https?:\/\//i.test(redirectUri)) {
        sendJson(res, 400, { error: 'Valid redirectUri required.' });
        return;
      }
      const prep = await discoverAndRegisterOAuth(mcpUrl, redirectUri);
      sendJson(res, 200, prep);
      return;
    }

    if (action === 'exchange' || action === 'refresh') {
      const tokenEndpoint = String(body.tokenEndpoint || '').trim();
      if (!/^https?:\/\//i.test(tokenEndpoint)) {
        sendJson(res, 400, { error: 'Valid tokenEndpoint required.' });
        return;
      }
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

      const { status, data } = await postTokenEndpoint(tokenEndpoint, form);
      sendJson(res, status, data);
      return;
    }

    sendJson(res, 400, { error: `Unknown OAuth action: "${action}"` });
  } catch (err) {
    console.error('[Animate /api/mcp-oauth]', err);
    sendJson(res, 502, { error: err instanceof Error ? err.message : 'OAuth error.' });
  }
}
