// Server-side Yuki MCP auto-authentication helper (shared by Vercel /api/* and local Vite server).
// Allows configuring YUKI_MCP_TOKEN (and optional OAuth refresh credentials) once in Vercel
// Environment Variables or .env so every browser/device connects to Yuki automatically with zero sign-ins.

export const DEFAULT_YUKI_MCP_URL = 'https://mcp.animates.ai/mcp/yuki';

export interface YukiServerAuthEnv {
  YUKI_MCP_TOKEN?: string;
  YUKI_MCP_REFRESH_TOKEN?: string;
  YUKI_MCP_CLIENT_ID?: string;
  YUKI_MCP_TOKEN_ENDPOINT?: string;
  YUKI_MCP_URL?: string;
  YUKI_MCP_NAME?: string;
}

interface CachedServerToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

let cachedToken: CachedServerToken | null = null;
let inflightRefresh: Promise<string | null> | null = null;

export function getServerYukiConfig(env: YukiServerAuthEnv): {
  configuredUrl: string;
  configuredName: string;
  hasToken: boolean;
  hasRefresh: boolean;
  enabled: boolean;
} {
  const configuredUrl = (env.YUKI_MCP_URL || DEFAULT_YUKI_MCP_URL).trim();
  const configuredName = (env.YUKI_MCP_NAME || 'Yuki').trim();
  const hasToken = Boolean((cachedToken?.accessToken || env.YUKI_MCP_TOKEN || '').trim());
  const hasRefresh = Boolean(
    (cachedToken?.refreshToken || env.YUKI_MCP_REFRESH_TOKEN || '').trim() &&
      (env.YUKI_MCP_CLIENT_ID || '').trim() &&
      (env.YUKI_MCP_TOKEN_ENDPOINT || '').trim(),
  );
  return {
    configuredUrl,
    configuredName,
    hasToken,
    hasRefresh,
    enabled: hasToken || hasRefresh,
  };
}

/**
 * Security guard: only attach server-side Yuki credentials when proxying to the configured
 * MCP server origin (e.g. https://mcp.animates.ai), never to arbitrary third-party URLs.
 */
export function canUseServerAuthForUrl(targetUrl: string, env: YukiServerAuthEnv): boolean {
  try {
    const target = new URL(targetUrl);
    const configured = new URL((env.YUKI_MCP_URL || DEFAULT_YUKI_MCP_URL).trim());
    return target.origin.toLowerCase() === configured.origin.toLowerCase();
  } catch {
    return false;
  }
}

export async function refreshServerYukiToken(
  env: YukiServerAuthEnv,
  resourceUrl?: string,
): Promise<string | null> {
  const refreshToken = (cachedToken?.refreshToken || env.YUKI_MCP_REFRESH_TOKEN || '').trim();
  const clientId = (env.YUKI_MCP_CLIENT_ID || '').trim();
  const tokenEndpoint = (env.YUKI_MCP_TOKEN_ENDPOINT || '').trim();
  if (!refreshToken || !clientId || !tokenEndpoint) return null;

  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      const form = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
      });
      const resource = (resourceUrl || env.YUKI_MCP_URL || DEFAULT_YUKI_MCP_URL).trim();
      if (resource) form.set('resource', resource);

      const res = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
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

export async function resolveServerYukiToken(
  env: YukiServerAuthEnv,
  targetUrl: string,
): Promise<string | null> {
  if (!canUseServerAuthForUrl(targetUrl, env)) return null;

  // If we have a cached refreshed token that isn't expiring in the next 2 minutes, use it.
  if (cachedToken?.accessToken) {
    if (!cachedToken.expiresAt || Date.now() < cachedToken.expiresAt - 120_000) {
      return cachedToken.accessToken;
    }
    const refreshed = await refreshServerYukiToken(env, targetUrl);
    if (refreshed) return refreshed;
    return cachedToken.accessToken;
  }

  const envToken = (env.YUKI_MCP_TOKEN || '').trim();
  if (envToken) return envToken;

  return refreshServerYukiToken(env, targetUrl);
}
