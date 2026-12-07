// Full Streamable HTTP MCP client for Yuki's connector.
// Supports initialize -> notifications/initialized -> tools/list -> tools/call.
// Automatically retries via /api/mcp-proxy if a remote MCP server blocks browser CORS.

export interface MCPTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export type MCPStatus =
  | { status: 'disconnected'; message: string }
  | { status: 'connected'; serverName: string; serverVersion?: string; tools: MCPTool[]; viaProxy: boolean }
  | { status: 'error'; message: string };

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

const PROTOCOL_VERSION = '2025-06-18';

async function parseRpc(response: Response, id: number): Promise<JsonRpcResponse> {
  const type = response.headers.get('content-type') ?? '';
  const text = await response.text();

  if (type.includes('text/event-stream')) {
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
        // ignore non-JSON SSE events
      }
    }
    throw new Error('No matching JSON-RPC message in MCP event stream.');
  }

  return text ? (JSON.parse(text) as JsonRpcResponse) : { jsonrpc: '2.0', id, result: {} };
}

export class MCPClient {
  private url = '';
  private token = '';
  private sessionId: string | null = null;
  private viaProxy = false;
  private nextId = 1;
  private tools: MCPTool[] = [];
  private connected = false;

  isConnected(): boolean {
    return this.connected;
  }

  getTools(): MCPTool[] {
    return this.tools;
  }

  private async postRaw(payload: Record<string, unknown>, forceProxy = this.viaProxy): Promise<Response> {
    if (forceProxy) {
      return fetch('/api/mcp-proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: this.url,
          token: this.token || undefined,
          sessionId: this.sessionId || undefined,
          protocolVersion: PROTOCOL_VERSION,
          payload,
        }),
      });
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': PROTOCOL_VERSION,
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    return fetch(this.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  }

  private async rpc(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    const payload = { jsonrpc: '2.0', id, method, params };

    let response: Response;
    try {
      response = await this.postRaw(payload, this.viaProxy);
    } catch (err) {
      // Browser CORS failure — try our backend /api/mcp-proxy if available.
      if (!this.viaProxy && err instanceof TypeError) {
        const proxied = await this.postRaw(payload, true);
        if (proxied.status !== 404 && proxied.status !== 405) {
          this.viaProxy = true;
          response = proxied;
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    if (response.status === 401 || response.status === 403) {
      throw new Error('MCP server rejected credentials (HTTP 401/403). Add a Bearer token in Settings.');
    }
    if (!response.ok) {
      throw new Error(`MCP ${method} failed (HTTP ${response.status}).`);
    }

    this.sessionId = response.headers.get('Mcp-Session-Id') ?? this.sessionId;
    const parsed = await parseRpc(response, id);
    if (parsed.error) {
      throw new Error(`MCP ${method}: ${parsed.error.message}`);
    }
    return parsed.result ?? {};
  }

  async connect(url?: string, token?: string): Promise<MCPStatus> {
    this.disconnect();
    if (!url?.trim()) {
      console.log('MCP not connected yet');
      return { status: 'disconnected', message: 'MCP not connected yet' };
    }

    this.url = url.trim();
    this.token = token?.trim() ?? '';

    try {
      const init = await this.rpc('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'Animate', version: '2.0.0' },
      });

      await this.postRaw({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => undefined);

      const list = await this.rpc('tools/list');
      const rawTools = Array.isArray(list.tools) ? (list.tools as MCPTool[]) : [];
      this.tools = rawTools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
      this.connected = true;

      const info = (init.serverInfo ?? {}) as { name?: string; version?: string };
      return {
        status: 'connected',
        serverName: info.name ?? 'MCP Connector',
        serverVersion: info.version,
        tools: this.tools,
        viaProxy: this.viaProxy,
      };
    } catch (err) {
      this.disconnect();
      const message =
        err instanceof TypeError
          ? 'Browser could not reach this MCP URL (likely CORS on a static host, or URL unreachable). Run locally with npm run dev for automatic proxy.'
          : err instanceof Error
            ? err.message
            : 'Unknown MCP connection error.';
      return { status: 'error', message };
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.connected) {
      throw new Error('MCP connector is not connected.');
    }
    return this.rpc('tools/call', { name, arguments: args });
  }

  disconnect(): void {
    this.connected = false;
    this.sessionId = null;
    this.viaProxy = false;
    this.tools = [];
  }
}

export const sharedMCP = new MCPClient();
