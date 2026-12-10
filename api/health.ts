import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerYukiConfig } from '../shared/yukiServerAuth.js';

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  const yukiCfg = getServerYukiConfig(process.env);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      ok: true,
      mcpOAuth: true,
      mcpOAuthRedirect: true,
      mcpProxy: true,
      vlmStream: true,
      thinkStream: true,
      yukiServerAuth: yukiCfg.enabled,
      yukiMcpUrl: yukiCfg.configuredUrl,
      yukiMcpName: yukiCfg.configuredName,
    }),
  );
}
