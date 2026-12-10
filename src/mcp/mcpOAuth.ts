// Official MCP OAuth 2.1 + PKCE (S256) + Dynamic Client Registration (RFC 9728 / RFC 8414 / RFC 7591)
// Pre-engineered for https://mcp.animates.ai/mcp/yuki and any OAuth 2.1 MCP connector!
// Includes persistent session storage, deduplicated silent refresh, cross-tab sync, and Vercel backend auto-linking.

export const YUKI_DEFAULT_MCP_URL = 'https://mcp.animates.ai/mcp/yuki';

export const ANIMATES_COMPANIONS = [
  { id: 'yuki', name: 'Yuki', url: 'https://mcp.animates.ai/mcp/yuki' },
  { id: 'ani', name: 'Ani', url: 'https://mcp.animates.ai/mcp/ani' },
  { id: 'mika', name: 'Mika', url: 'https://mcp.animates.ai/mcp/mika' },
  { id: 'nixie', name: 'Nixie', url: 'https://mcp.animates.ai/mcp/nixie' },
  { id: 'jareth', name: 'Jareth', url: 'https://mcp.animates.ai/mcp/jareth' },
  { id: 'valentine', name: 'Valentine', url: 'https://mcp.animates.ai/mcp/valentine' },
] as const;

export interface OAuthTokenBundle {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  clientId?: string;
  tokenEndpoint?: string;
  resource?: string;
  mcpUrl?: string;
  companionName?: string;
  backendUrl?: string;
  savedAt?: number;
}

export interface BackendHealthInfo {
  ok: boolean;
  yukiServerAuth: boolean;
  yukiMcpUrl?: string;
  yukiMcpName?: string;
}

interface PendingOAuthSession {
  state: string;
  codeVerifier: string;
  clientId: string;
  tokenEndpoint: string;
  redirectUri: string;
  mcpUrl: string;
  companionName: string;
  backendUrl?: string;
  createdAt: number;
}

const PENDING_KEY = 'animate.mcp.oauth.pending';
const TOKEN_KEY = 'animate.mcp.oauth.token';
const BACKEND_URL_KEY = 'animate.vercel.backendUrl';
const AUTH_CHANNEL_NAME = 'animate-mcp-oauth-sync';

let activeRefreshPromise: Promise<OAuthTokenBundle | null> | null = null;

export function normalizeBackendUrl(backendUrl?: string): string {
  const raw = backendUrl?.trim().replace(/\/+$/, '') ?? '';
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
}

export function resolveApiUrl(path: string, backendUrl?: string): string {
  const base = normalizeBackendUrl(backendUrl);
  return base ? `${base}${path}` : path;
}

export function loadSavedBackendUrl(): string {
  try {
    return normalizeBackendUrl(localStorage.getItem(BACKEND_URL_KEY) ?? '');
  } catch {
    return '';
  }
}

export function saveBackendUrl(backendUrl?: string): void {
  try {
    const clean = normalizeBackendUrl(backendUrl);
    if (clean) localStorage.setItem(BACKEND_URL_KEY, clean);
  } catch {
    // ignore storage errors
  }
}

/**
 * Reads `?backend=https://...vercel.app` (or `?vercel=...`) from the URL on load,
 * persists it cleanly in localStorage, and strips the query param from the address bar.
 */
export function consumeBackendUrlFromQuery(): string | null {
  try {
    const url = new URL(window.location.href);
    const raw = url.searchParams.get('backend') ?? url.searchParams.get('vercel');
    if (!raw?.trim()) return null;
    const clean = normalizeBackendUrl(raw);
    if (!clean) return null;
    saveBackendUrl(clean);
    url.searchParams.delete('backend');
    url.searchParams.delete('vercel');
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState({}, document.title, nextUrl);
    return clean;
  } catch {
    return null;
  }
}

export async function probeBackendHealth(backendUrl?: string): Promise<BackendHealthInfo> {
  try {
    const res = await fetch(resolveApiUrl('/api/health', backendUrl), { method: 'GET' });
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok || !ct.includes('application/json')) {
      return { ok: false, yukiServerAuth: false };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      yukiServerAuth?: boolean;
      yukiMcpUrl?: string;
      yukiMcpName?: string;
    };
    return {
      ok: Boolean(data.ok),
      yukiServerAuth: Boolean(data.yukiServerAuth),
      yukiMcpUrl: typeof data.yukiMcpUrl === 'string' ? data.yukiMcpUrl : undefined,
      yukiMcpName: typeof data.yukiMcpName === 'string' ? data.yukiMcpName : undefined,
    };
  } catch {
    return { ok: false, yukiServerAuth: false };
  }
}

export async function checkBackendHealth(backendUrl?: string): Promise<boolean> {
  const info = await probeBackendHealth(backendUrl);
  return info.ok;
}

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  const verifier = base64Url(random);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

async function postOAuthProxy(
  action: string,
  payload: Record<string, unknown>,
  backendUrl?: string,
): Promise<Record<string, unknown>> {
  const endpoint = resolveApiUrl('/api/mcp-oauth', backendUrl);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload }),
    });
  } catch {
    throw new Error(
      `Could not reach OAuth backend (${endpoint}). Deploy Animate on Vercel (1-click button below) or run npm run dev locally so Animates.ai sign-in works without browser CORS blocks.`,
    );
  }
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('application/json')) {
    throw new Error(
      'You are on the static preview host, which only serves static files and cannot run the OAuth backend (/api/mcp-oauth). Tap "Deploy Backend on Vercel" below (30 sec, free) or run `npm run dev` locally to sign in to Animates.ai!',
    );
  }
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(data.error || `OAuth ${action} failed (HTTP ${res.status})`));
  }
  return data;
}

export function loadSavedOAuthToken(): OAuthTokenBundle | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    return raw ? (JSON.parse(raw) as OAuthTokenBundle) : null;
  } catch {
    return null;
  }
}

function broadcastTokenUpdate(bundle: OAuthTokenBundle | null): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_CHANNEL_NAME);
      ch.postMessage({ type: 'oauth-token', bundle });
      ch.close();
    }
  } catch {
    // ignore BroadcastChannel issues in restricted WebViews
  }
}

export function saveOAuthToken(bundle: OAuthTokenBundle | null): void {
  try {
    if (!bundle) {
      localStorage.removeItem(TOKEN_KEY);
    } else {
      const enriched: OAuthTokenBundle = { ...bundle, savedAt: bundle.savedAt ?? Date.now() };
      localStorage.setItem(TOKEN_KEY, JSON.stringify(enriched));
      if (enriched.backendUrl) saveBackendUrl(enriched.backendUrl);
    }
  } catch {
    // ignore storage limits
  }
  broadcastTokenUpdate(bundle);
}

export function isTokenExpiringSoon(bundle: OAuthTokenBundle | null, marginMs = 5 * 60_000): boolean {
  if (!bundle?.accessToken) return true;
  if (!bundle.expiresAt) return false;
  return Date.now() >= bundle.expiresAt - marginMs;
}

/**
 * Subscribes to OAuth token completions/refreshes from OTHER tabs (critical when Animates.ai
 * login opens in a new tab from inside an iframe or mobile WebView!).
 */
export function subscribeToOAuthTokenUpdates(
  onUpdate: (bundle: OAuthTokenBundle | null) => void,
): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== TOKEN_KEY) return;
    try {
      const parsed = e.newValue ? (JSON.parse(e.newValue) as OAuthTokenBundle) : null;
      onUpdate(parsed);
    } catch {
      onUpdate(null);
    }
  };
  window.addEventListener('storage', onStorage);

  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channel.onmessage = (ev: MessageEvent<{ type?: string; bundle?: OAuthTokenBundle | null }>) => {
        if (ev.data?.type === 'oauth-token') {
          onUpdate(ev.data.bundle ?? null);
        }
      };
    }
  } catch {
    channel = null;
  }

  return () => {
    window.removeEventListener('storage', onStorage);
    try {
      channel?.close();
    } catch {
      // ignore
    }
  };
}

/**
 * Builds the exact Vercel Environment Variables block for zero-sign-in server-side Yuki auto-login.
 */
export function buildVercelEnvSnippet(
  bundle: OAuthTokenBundle | null,
  mcpUrl: string,
  companionName = 'Yuki',
): string {
  const lines = [
    `YUKI_MCP_URL=${bundle?.mcpUrl || mcpUrl || YUKI_DEFAULT_MCP_URL}`,
    `YUKI_MCP_NAME=${bundle?.companionName || companionName || 'Yuki'}`,
  ];
  if (bundle?.accessToken) lines.push(`YUKI_MCP_TOKEN=${bundle.accessToken}`);
  if (bundle?.refreshToken) lines.push(`YUKI_MCP_REFRESH_TOKEN=${bundle.refreshToken}`);
  if (bundle?.clientId) lines.push(`YUKI_MCP_CLIENT_ID=${bundle.clientId}`);
  if (bundle?.tokenEndpoint) lines.push(`YUKI_MCP_TOKEN_ENDPOINT=${bundle.tokenEndpoint}`);
  return lines.join('\n');
}

/**
 * Starts full MCP OAuth 2.1 + PKCE + Dynamic Client Registration flow:
 * 1. Discovers Protected Resource Metadata + Auth Server Metadata
 * 2. Dynamically registers Animate as a public PKCE client
 * 3. Redirects user cleanly to Animates.ai consent page
 */
export async function startMcpOAuthFlow(
  mcpUrl: string,
  companionName = 'Yuki',
  backendUrl?: string,
): Promise<{ authUrl: string; openedExternally: boolean }> {
  const inIframe = window.self !== window.top;
  const cleanBackend = normalizeBackendUrl(backendUrl);
  // Keep redirectUri on the current origin so localStorage PKCE verifier matches when Animates.ai redirects back!
  const redirectUri = `${window.location.origin}${window.location.pathname}`;

  const { verifier, challenge } = await createPkcePair();
  const stateBytes = new Uint8Array(16);
  crypto.getRandomValues(stateBytes);
  const state = base64Url(stateBytes);

  const prep = await postOAuthProxy(
    'prepare',
    {
      mcpUrl: mcpUrl.trim(),
      redirectUri,
    },
    cleanBackend || undefined,
  );

  const authorizationEndpoint = String(prep.authorizationEndpoint || '');
  const tokenEndpoint = String(prep.tokenEndpoint || '');
  const clientId = String(prep.clientId || '');
  const scope = String(prep.scope || 'mcp:connect:yuki mcp:ask mcp:say mcp:events offline_access');
  const resource = String(prep.resource || mcpUrl.trim());

  if (!authorizationEndpoint || !tokenEndpoint || !clientId) {
    throw new Error('Incomplete OAuth 2.1 discovery response from MCP authorization server.');
  }

  const pending: PendingOAuthSession = {
    state,
    codeVerifier: verifier,
    clientId,
    tokenEndpoint,
    redirectUri,
    mcpUrl: mcpUrl.trim(),
    companionName,
    backendUrl: cleanBackend || undefined,
    createdAt: Date.now(),
  };
  // Persist in localStorage (not sessionStorage!) so mobile & WebView redirects never wipe PKCE state
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending));

  const authUrl = new URL(authorizationEndpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', scope);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('resource', resource);

  const finalUrl = authUrl.toString();

  // mcp.animates.ai sets X-Frame-Options: SAMEORIGIN — if running inside an iframe,
  // open in a top-level tab instead of navigating the iframe!
  if (inIframe) {
    window.open(finalUrl, '_blank', 'noopener');
    return { authUrl: finalUrl, openedExternally: true };
  }

  window.location.assign(finalUrl);
  return { authUrl: finalUrl, openedExternally: false };
}

/**
 * Checks if the current URL contains an OAuth 2.1 `?code=...&state=...` callback,
 * exchanges it via PKCE for a real Bearer + Refresh token, and cleans the URL bar.
 */
export async function completeMcpOAuthIfPresent(): Promise<{
  bundle: OAuthTokenBundle;
  mcpUrl: string;
  companionName: string;
  backendUrl?: string;
} | null> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  const errParam = params.get('error');

  if (errParam) {
    const desc = params.get('error_description') || errParam;
    window.history.replaceState({}, document.title, window.location.pathname);
    throw new Error(`MCP OAuth sign-in declined: ${desc}`);
  }

  if (!code || !state) return null;

  const rawPending = localStorage.getItem(PENDING_KEY) ?? sessionStorage.getItem(PENDING_KEY);
  localStorage.removeItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  window.history.replaceState({}, document.title, window.location.pathname);

  if (!rawPending) {
    throw new Error(
      'OAuth sign-in returned a code, but the PKCE session was on a different domain/tab. Open your Vercel URL directly in Safari/Chrome and tap "Sign in with Animates.ai" there!',
    );
  }

  const pending = JSON.parse(rawPending) as PendingOAuthSession;
  if (pending.state !== state) {
    throw new Error('OAuth state mismatch — aborted for security.');
  }
  if (pending.createdAt && Date.now() - pending.createdAt > 20 * 60 * 1000) {
    throw new Error('OAuth PKCE session expired after 20 minutes. Tap Sign In again.');
  }

  const data = await postOAuthProxy(
    'exchange',
    {
      tokenEndpoint: pending.tokenEndpoint,
      clientId: pending.clientId,
      code,
      codeVerifier: pending.codeVerifier,
      redirectUri: pending.redirectUri,
      resource: pending.mcpUrl,
    },
    pending.backendUrl,
  );

  const accessToken = String(data.access_token || '');
  if (!accessToken) throw new Error('Token endpoint did not return an access_token.');

  const expiresIn = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  const bundle: OAuthTokenBundle = {
    accessToken,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
    expiresAt: Date.now() + expiresIn * 1000,
    scope: typeof data.scope === 'string' ? data.scope : undefined,
    clientId: pending.clientId,
    tokenEndpoint: pending.tokenEndpoint,
    resource: pending.mcpUrl,
    mcpUrl: pending.mcpUrl,
    companionName: pending.companionName,
    backendUrl: pending.backendUrl,
    savedAt: Date.now(),
  };
  saveOAuthToken(bundle);
  return {
    bundle,
    mcpUrl: pending.mcpUrl,
    companionName: pending.companionName,
    backendUrl: pending.backendUrl,
  };
}

/**
 * Silently refreshes an expired OAuth 2.1 access token using `offline_access` refresh_token.
 * Deduplicated so concurrent RPCs/timers never double-spend a rotating refresh token.
 */
export async function refreshMcpOAuthToken(
  bundle: OAuthTokenBundle,
  backendUrl?: string,
): Promise<OAuthTokenBundle | null> {
  if (!bundle.refreshToken || !bundle.tokenEndpoint || !bundle.clientId) return null;
  if (activeRefreshPromise) return activeRefreshPromise;

  const effectiveBackend = normalizeBackendUrl(backendUrl || bundle.backendUrl) || undefined;

  activeRefreshPromise = (async () => {
    try {
      const data = await postOAuthProxy(
        'refresh',
        {
          tokenEndpoint: bundle.tokenEndpoint,
          clientId: bundle.clientId,
          refreshToken: bundle.refreshToken,
          resource: bundle.resource || bundle.mcpUrl,
        },
        effectiveBackend,
      );
      const accessToken = String(data.access_token || '');
      if (!accessToken) return null;
      const expiresIn = typeof data.expires_in === 'number' ? data.expires_in : 3600;
      const next: OAuthTokenBundle = {
        ...bundle,
        accessToken,
        refreshToken:
          typeof data.refresh_token === 'string' && data.refresh_token.trim()
            ? data.refresh_token
            : bundle.refreshToken,
        expiresAt: Date.now() + expiresIn * 1000,
        backendUrl: effectiveBackend ?? bundle.backendUrl,
        savedAt: Date.now(),
      };
      saveOAuthToken(next);
      return next;
    } catch {
      return null;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}
