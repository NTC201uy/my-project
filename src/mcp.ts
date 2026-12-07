// Minimal MCP (Model Context Protocol) client for Yuki's connector.
// Speaks the Streamable HTTP transport: initialize -> initialized -> tools/list.
// Not done yet: calling tools from chat, OAuth sign-in, legacy SSE servers.

export interface MCPTool {
  name: string;
  description?: string;
}

export type MCPConnection =
  | { status: 'not-connected'; message: string }
  | { status: 'connected'; serverName: string; serverVersion?: string; tools: MCPTool[] }
  | { status: 'error'; message: string };

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

const PROTOCOL_VERSION = '2025-06-18';

async function readRpcResponse(response: Response, id: number): Promise<JsonRpcResponse> {
  const type = response.headers.get('content-type') ?? '';
  const text = await response.text();

  if (type.includes('text/event-stream')) {
    // Server-Sent Events: find the "data:" line that carries our response.
    for (const block of text.split(/\n\n/)) {
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('');
      if (!data) continue;
      try {
        const parsed = JSON.parse(data) as JsonRpcResponse;
        if (parsed.id === id) return parsed;
      } catch {
        // ignore non-JSON events
      }
    }
    throw new Error('No response found in the event stream.');
  }
  return JSON.parse(text) as JsonRpcResponse;
}

export async function connectMCP(url?: string, token?: string): Promise<MCPConnection> {
  if (!url?.trim()) {
    console.log('MCP not connected yet');
    return { status: 'not-connected', message: 'MCP not connected yet' };
  }

  const endpoint = url.trim();
  let sessionId: string | null = null;
  let nextId = 1;

  const post = async (payload: Record<string, unknown>) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': PROTOCOL_VERSION,
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    if (token?.trim()) headers.Authorization = `Bearer ${token.trim()}`;
    return fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload) });
  };

  const request = async (method: string, params: Record<string, unknown> = {}) => {
    const id = nextId++;
    const response = await post({ jsonrpc: '2.0', id, method, params });
    if (response.status === 401 || response.status === 403) {
      throw new Error('The connector needs sign-in or a token (got 401/403).');
    }
    if (!response.ok) {
      throw new Error(`${method} failed with HTTP ${response.status}.`);
    }
    sessionId = response.headers.get('Mcp-Session-Id') ?? sessionId;
    const rpc = await readRpcResponse(response, id);
    if (rpc.error) throw new Error(`${method}: ${rpc.error.message}`);
    return rpc.result ?? {};
  };

  try {
    const init = await request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'Animate', version: '0.2.0' },
    });
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' });

    const list = await request('tools/list');
    const tools = Array.isArray(list.tools)
      ? (list.tools as MCPTool[]).map((tool) => ({ name: tool.name, description: tool.description }))
      : [];
    const info = (init.serverInfo ?? {}) as { name?: string; version?: string };

    return {
      status: 'connected',
      serverName: info.name ?? 'MCP server',
      serverVersion: info.version,
      tools,
    };
  } catch (err) {
    const message =
      err instanceof TypeError
        ? "Couldn't reach the connector from the browser. It may block browser requests (CORS) or the URL may be wrong."
        : err instanceof Error
          ? err.message
          : 'Unknown error connecting to MCP.';
    return { status: 'error', message };
  }
}
