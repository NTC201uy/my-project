// Official MCP OAuth 2.1 + PKCE (S256) + Dynamic Client Registration (RFC 9728 / RFC 8414 / RFC 7591)
// Pre-engineered for https://mcp.animates.ai/mcp/yuki and any OAuth 2.1 MCP connector!
// Includes server-assisted HttpOnly-cookie redirect flow (immune to iOS popup blocking & iframe storage partitioning),
// persistent session storage, deduplicated silent refresh, cross-tab sync, and Vercel backend auto-linking.

export const YUKI_DEFAULT_MCP_URL = 'https://mcp.animates.ai/mcp/yuki';
export const DEFAULT_VERCEL_BACKEND_URL = 'https://my-project-jcmv.vercel.app';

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
  mcpOAuthRedirect: boolean;
  yukiServerAuth: boolean;
  yukiMcpUrl?: string;
  yukiMcpName?: string;
  /** HTTP status code from /api/health when reachable. */
  status?: number;
  /** Human-readable diagnostic when ok === false. */
  detail?: string;
  /** Present when health succeeded by falling back to same-origin (e.g. saved backendUrl was stale). */
  fallbackToSameOrigin?: boolean;
  /** Present when same-origin had no /api backend and health succeeded on DEFAULT_VERCEL_BACKEND_URL. */
  fallbackBackendUrl?: string;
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

export interface OAuthCompletionResult {
  bundle: OAuthTokenBundle;
  mcpUrl: string;
  companionName: string;
  backendUrl?: string;
}

const PENDING_KEY = 'animate.mcp.oauth.pending';
const TOKEN_KEY = 'animate.mcp.oauth.token';
const BACKEND_URL_KEY = 'animate.vercel.backendUrl';
const AUTH_CHANNEL_NAME = 'animate-mcp-oauth-sync';

let activeRefreshPromise: Promise<OAuthTokenBundle | null> | null = null;
let activeCallbackPromise: Promise<OAuthCompletionResult | null> | null = null;

export function normalizeBackendUrl(backendUrl?: string): string {
  const raw = backendUrl?.trim() ?? '';
  if (!raw) return '';
  const withProto = /^https?:\/\//i.test(raw)
    ? raw
    : /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(raw)
      ? `http://${raw}`
      : `https://${raw}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return withProto.replace(/\/+$/, '');
  }
}

export function isStaticPreviewHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'antigravity.luch.dev' || host.endsWith('.luch.dev');
}

export function getDefaultBackendUrl(): string {
  return isStaticPreviewHost() ? DEFAULT_VERCEL_BACKEND_URL : '';
}

export function resolveApiUrl(path: string, backendUrl?: string): string {
  const base = normalizeBackendUrl(backendUrl) || getDefaultBackendUrl();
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
    if (backendUrl === '') {
      localStorage.removeItem(BACKEND_URL_KEY);
      return;
    }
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

async function fetchSingleHealth(backendUrl?: string): Promise<BackendHealthInfo> {
  const effectiveBase = normalizeBackendUrl(backendUrl) || getDefaultBackendUrl();
  const endpoint = resolveApiUrl('/api/health', backendUrl);
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
    });
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok) {
      let detail = `Backend returned HTTP ${res.status} on ${endpoint}.`;
      if (res.status === 401 || res.status === 403) {
        detail = `HTTP ${res.status} — Vercel Deployment Protection is blocking ${endpoint}. Turn off Vercel Authentication under Project Settings → Deployment Protection, or use your public Production Vercel URL.`;
      } else if (res.status === 404 && !effectiveBase) {
        detail = 'Static preview host (no /api backend on this domain).';
      }
      return { ok: false, mcpOAuthRedirect: false, yukiServerAuth: false, status: res.status, detail };
    }
    if (!ct.includes('application/json')) {
      return {
        ok: false,
        mcpOAuthRedirect: false,
        yukiServerAuth: false,
        status: res.status,
        detail: effectiveBase
          ? `${endpoint} returned HTML instead of JSON — check that this is your Animate Vercel URL.`
          : 'Static preview host (no /api backend on this domain).',
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      mcpOAuthRedirect?: boolean;
      yukiServerAuth?: boolean;
      yukiMcpUrl?: string;
      yukiMcpName?: string;
    };
    return {
      ok: Boolean(data.ok),
      mcpOAuthRedirect: Boolean(data.mcpOAuthRedirect),
      yukiServerAuth: Boolean(data.yukiServerAuth),
      yukiMcpUrl: typeof data.yukiMcpUrl === 'string' ? data.yukiMcpUrl : undefined,
      yukiMcpName: typeof data.yukiMcpName === 'string' ? data.yukiMcpName : undefined,
      status: res.status,
    };
  } catch {
    return {
      ok: false,
      mcpOAuthRedirect: false,
      yukiServerAuth: false,
      detail: `Could not reach ${endpoint} (network error, offline, or blocked by CORS/Vercel protection).`,
    };
  }
}

export async function probeBackendHealth(backendUrl?: string): Promise<BackendHealthInfo> {
  const clean = normalizeBackendUrl(backendUrl);
  const primary = await fetchSingleHealth(clean || undefined);
  if (primary.ok) return primary;

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin.toLowerCase() : '';

  // If a saved/pasted external backend URL is stale or unreachable, check if the current origin IS a live backend!
  if (clean && currentOrigin && clean.toLowerCase() !== currentOrigin) {
    const sameOrigin = await fetchSingleHealth(undefined);
    if (sameOrigin.ok) {
      return { ...sameOrigin, fallbackToSameOrigin: true };
    }
  }

  // If same-origin has no /api backend (static host), fall back automatically to our live Vercel backend!
  if (
    !clean &&
    !getDefaultBackendUrl() &&
    DEFAULT_VERCEL_BACKEND_URL &&
    currentOrigin !== DEFAULT_VERCEL_BACKEND_URL.toLowerCase()
  ) {
    const hosted = await fetchSingleHealth(DEFAULT_VERCEL_BACKEND_URL);
    if (hosted.ok) {
      return { ...hosted, fallbackBackendUrl: DEFAULT_VERCEL_BACKEND_URL };
    }
  }

  return primary;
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

function decodeBase64UrlJson<T>(raw: string): T | null {
  try {
    const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const bin = atob(normalized + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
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
      'You are on the static preview host, which only serves static files and cannot run the OAuth backend (/api/mcp-oauth). Tap "Deploy Backend on Vercel" below (30 sec, free) or paste your Vercel URL to sign in to Animates.ai!',
    );
  }
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const detail =
      typeof data.error_description === 'string' && data.error_description.trim()
        ? `${String(data.error || 'OAuth error')}: ${data.error_description}`
        : String(data.error || `OAuth ${action} failed (HTTP ${res.status})`);
    throw new Error(detail);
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
      if (enriched.backendUrl) {
        const cleanBackend = normalizeBackendUrl(enriched.backendUrl);
        if (cleanBackend && cleanBackend.toLowerCase() !== window.location.origin.toLowerCase()) {
          saveBackendUrl(cleanBackend);
        }
      }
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
 * Builds the synchronous server-assisted OAuth start URL (`/api/mcp-oauth?action=start&...`).
 * Opening this URL directly requires zero prior async `fetch`, so iOS Safari never blocks popups
 * and PKCE state lives safely in an HttpOnly SameSite=Lax cookie on the backend!
 */
export function buildServerOAuthStartUrl(opts: {
  mcpUrl: string;
  companionName?: string;
  backendUrl?: string;
  returnTo?: string;
}): string {
  const cleanMcp = (opts.mcpUrl.trim() || YUKI_DEFAULT_MCP_URL).replace(/\/+$/, '');
  const base = resolveApiUrl('/api/mcp-oauth', opts.backendUrl);
  const full = new URL(base, window.location.origin);
  full.searchParams.set('action', 'start');
  full.searchParams.set('mcpUrl', cleanMcp);
  full.searchParams.set('companionName', opts.companionName?.trim() || 'Yuki');
  full.searchParams.set('returnTo', opts.returnTo || `${window.location.origin}${window.location.pathname}`);
  return full.toString();
}

/**
 * Starts full MCP OAuth 2.1 + PKCE + Dynamic Client Registration flow:
 * - Preferred path (when backend supports `mcpOAuthRedirect`): navigates synchronously to
 *   `GET /api/mcp-oauth?action=start`, which performs discovery + DCR + sets a sealed HttpOnly
 *   SameSite=Lax PKCE cookie + redirects to Animates.ai, then exchanges the code server-side.
 *   This eliminates iOS popup blocking, iframe storage partitioning, and StrictMode double-exchange!
 * - Fallback path (for older Vercel deploys): uses `POST /api/mcp-oauth` (`prepare` -> `exchange`).
 */
export async function startMcpOAuthFlow(
  mcpUrl: string,
  companionName = 'Yuki',
  backendUrl?: string,
  opts?: { preferServerRedirect?: boolean },
): Promise<{ authUrl: string; openedExternally: boolean; popupBlocked: boolean }> {
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }
  const cleanBackend = normalizeBackendUrl(backendUrl);
  const cleanMcp = (mcpUrl.trim() || YUKI_DEFAULT_MCP_URL).replace(/\/+$/, '');

  // Preferred zero-await server-assisted flow (synchronous user-gesture navigation!)
  if (opts?.preferServerRedirect) {
    const startUrl = buildServerOAuthStartUrl({
      mcpUrl: cleanMcp,
      companionName,
      backendUrl: cleanBackend || undefined,
    });
    if (inIframe) {
      const popup = window.open(startUrl, '_blank');
      return { authUrl: startUrl, openedExternally: true, popupBlocked: !popup };
    }
    window.location.assign(startUrl);
    return { authUrl: startUrl, openedExternally: false, popupBlocked: false };
  }

  // Fallback client-PKCE flow (for legacy backends without GET /api/mcp-oauth?action=start)
  const redirectUri = `${window.location.origin}${window.location.pathname}`;
  const preOpenedPopup = inIframe ? window.open('', '_blank') : null;

  try {
    const { verifier, challenge } = await createPkcePair();
    const stateBytes = new Uint8Array(16);
    crypto.getRandomValues(stateBytes);
    const state = base64Url(stateBytes);

    const prep = await postOAuthProxy(
      'prepare',
      {
        mcpUrl: cleanMcp,
        redirectUri,
      },
      cleanBackend || undefined,
    );

    const authorizationEndpoint = String(prep.authorizationEndpoint || '');
    const tokenEndpoint = String(prep.tokenEndpoint || '');
    const clientId = String(prep.clientId || '');
    const scope = String(prep.scope || 'mcp:connect:yuki mcp:ask mcp:say mcp:events offline_access');
    const resource = String(prep.resource || cleanMcp);

    if (!authorizationEndpoint || !tokenEndpoint || !clientId) {
      throw new Error('Incomplete OAuth 2.1 discovery response from MCP authorization server.');
    }

    const pending: PendingOAuthSession = {
      state,
      codeVerifier: verifier,
      clientId,
      tokenEndpoint,
      redirectUri,
      mcpUrl: cleanMcp,
      companionName,
      backendUrl: cleanBackend || undefined,
      createdAt: Date.now(),
    };
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    try {
      sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    } catch {
      // ignore sessionStorage errors
    }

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

    if (inIframe) {
      if (preOpenedPopup && !preOpenedPopup.closed) {
        preOpenedPopup.location.href = finalUrl;
        return { authUrl: finalUrl, openedExternally: true, popupBlocked: false };
      }
      const popup = window.open(finalUrl, '_blank');
      return { authUrl: finalUrl, openedExternally: true, popupBlocked: !popup };
    }

    window.location.assign(finalUrl);
    return { authUrl: finalUrl, openedExternally: false, popupBlocked: false };
  } catch (err) {
    if (preOpenedPopup && !preOpenedPopup.closed) {
      preOpenedPopup.close();
    }
    throw err;
  }
}

function stripOAuthParamsFromUrl(): void {
  try {
    const url = new URL(window.location.href);
    for (const k of ['code', 'state', 'error', 'error_description', 'iss']) {
      url.searchParams.delete(k);
    }
    if (url.hash.startsWith('#animate_oauth=') || url.hash.startsWith('#animate_oauth_error=')) {
      url.hash = '';
    }
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  } catch {
    window.history.replaceState({}, document.title, window.location.pathname);
  }
}

async function runCompleteMcpOAuthIfPresent(): Promise<OAuthCompletionResult | null> {
  // 1. Check server-assisted OAuth hash callback (`#animate_oauth=...` or `#animate_oauth_error=...`)
  const rawHash = window.location.hash || '';
  if (rawHash.startsWith('#animate_oauth_error=')) {
    const errMsg = decodeURIComponent(rawHash.slice('#animate_oauth_error='.length)) || 'Animates.ai sign-in failed.';
    stripOAuthParamsFromUrl();
    throw new Error(errMsg);
  }
  if (rawHash.startsWith('#animate_oauth=')) {
    const encoded = decodeURIComponent(rawHash.slice('#animate_oauth='.length));
    stripOAuthParamsFromUrl();
    const parsed = decodeBase64UrlJson<OAuthTokenBundle>(encoded);
    if (!parsed?.accessToken) {
      throw new Error('OAuth callback returned an invalid session payload. Please tap Sign In again.');
    }
    const cleanBackend =
      parsed.backendUrl &&
      normalizeBackendUrl(parsed.backendUrl).toLowerCase() !== window.location.origin.toLowerCase()
        ? normalizeBackendUrl(parsed.backendUrl)
        : undefined;
    const bundle: OAuthTokenBundle = {
      ...parsed,
      backendUrl: cleanBackend,
      savedAt: parsed.savedAt ?? Date.now(),
    };
    saveOAuthToken(bundle);
    return {
      bundle,
      mcpUrl: bundle.mcpUrl || YUKI_DEFAULT_MCP_URL,
      companionName: bundle.companionName || 'Yuki',
      backendUrl: cleanBackend,
    };
  }

  // 2. Check legacy query callback (`?code=...&state=...` or `?error=...`)
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  const errParam = params.get('error');

  if (errParam) {
    const desc = params.get('error_description') || errParam;
    stripOAuthParamsFromUrl();
    throw new Error(`MCP OAuth sign-in declined: ${desc}`);
  }

  if (!code || !state) return null;

  const rawPending = localStorage.getItem(PENDING_KEY) ?? sessionStorage.getItem(PENDING_KEY);
  stripOAuthParamsFromUrl();

  if (!rawPending) {
    throw new Error(
      'OAuth sign-in returned a code, but the PKCE session was in a different browser tab. Tap "Sign in with Animates.ai" again to use the upgraded cookie-backed flow!',
    );
  }

  const pending = JSON.parse(rawPending) as PendingOAuthSession;
  if (pending.state !== state) {
    localStorage.removeItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    throw new Error('OAuth state mismatch — aborted for security.');
  }
  if (pending.createdAt && Date.now() - pending.createdAt > 20 * 60 * 1000) {
    localStorage.removeItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    throw new Error('OAuth PKCE session expired after 20 minutes. Tap Sign In again.');
  }

  localStorage.removeItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);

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
 * Checks if the current URL contains an OAuth 2.1 callback (`#animate_oauth=...` or `?code=...&state=...`),
 * persists the token bundle, and cleans the URL bar. Deduplicated so React StrictMode double-mounts
 * never race or lose the OAuth code.
 */
export function completeMcpOAuthIfPresent(): Promise<OAuthCompletionResult | null> {
  if (!activeCallbackPromise) {
    activeCallbackPromise = runCompleteMcpOAuthIfPresent();
  }
  return activeCallbackPromise;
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
