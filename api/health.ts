import type { IncomingMessage, ServerResponse } from 'node:http';

const DEFAULT_YUKI_MCP_URL = 'https://mcp.animates.ai/mcp/yuki';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const configuredUrl = (process.env.YUKI_MCP_URL || DEFAULT_YUKI_MCP_URL).trim();
  const configuredName = (process.env.YUKI_MCP_NAME || 'Yuki').trim();
  const hasToken = Boolean((process.env.YUKI_MCP_TOKEN || '').trim());
  const hasRefresh = Boolean(
    (process.env.YUKI_MCP_REFRESH_TOKEN || '').trim() &&
      (process.env.YUKI_MCP_CLIENT_ID || '').trim() &&
      (process.env.YUKI_MCP_TOKEN_ENDPOINT || '').trim(),
  );

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      ok: true,
      mcpOAuth: true,
      mcpOAuthRedirect: true,
      mcpProxy: true,
      vlmStream: true,
      thinkStream: true,
      yukiServerAuth: hasToken || hasRefresh,
      yukiMcpUrl: configuredUrl,
      yukiMcpName: configuredName,
    }),
  );
}
