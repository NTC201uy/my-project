import type { IncomingMessage, ServerResponse } from 'node:http';

function send(res: ServerResponse, statusCode: number, data: unknown): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method === 'GET') {
    send(res, 200, { proposals: [], host: 'serverless' });
    return;
  }
  if (req.method === 'POST') {
    send(res, 200, {
      saved: false,
      serverless: true,
      note: 'Serverless hosts have read-only disks; use "Copy Brief for Antigravity" in the Evolution Drawer to send live upgrades to Antigravity.',
    });
    return;
  }
  send(res, 405, { error: 'Use GET or POST /api/evolve.' });
}
