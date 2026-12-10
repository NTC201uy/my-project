// Yuki's Real MCP Connector Bridge (Streamable HTTP + SSE + auto /api/mcp-proxy fallback).
// CRITICAL ARCHITECTURE RULE:
// Zohar is Animate itself (AI #1). Yuki is an external AI who enters Animate ONLY through
// this MCP connector (AI #2). If this bridge is disconnected, there is only 1 AI in the room.

import { resolveApiUrl } from './mcpOAuth';

export interface MCPTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface YukiMcpStatus {
  connected: boolean;
  name: string;
  serverVersion?: string;
  url: string;
  talkTool: string | null;
  talkArgKey: string;
  tools: MCPTool[];
  viaProxy: boolean;
  latencyMs?: number;
  message: string;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

const PROTOCOL_VERSION = '2025-06-18';
const TALK_TOOL_RE = /(chat|talk|ask|message|reply|respond|converse|speak|prompt|agent|say|yuki)/i;
const ARG_HINTS = ['message', 'prompt', 'input', 'text', 'query', 'content', 'question'];

async function parseRpc(response: Response, id: number): Promise<JsonRpcResponse> {
  const type = response.headers.get('content-type') ?? '';
  const text = await response.text();
  if (type.includes('text/event-stream')) {
    for (const block of text.split(/\n\n/)) {
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (!data) continue;
      try {
        const parsed = JSON.parse(data) as JsonRpcResponse;
        if (parsed.id === id) return parsed;
      } catch {
        // ignore non-JSON SSE events
      }
    }
    throw new Error('No matching JSON-RPC reply found in MCP event stream.');
  }
  return text ? (JSON.parse(text) as JsonRpcResponse) : { jsonrpc: '2.0', id, result: {} };
}

function chooseTalkTool(tools: MCPTool[], preferred?: string): { name: string | null; argKey: string } {
  if (tools.length === 0) return { name: null, argKey: 'message' };
  const chosen =
    (preferred?.trim() ? tools.find((t) => t.name === preferred.trim()) : undefined) ??
    tools.find((t) => TALK_TOOL_RE.test(t.name) || TALK_TOOL_RE.test(t.description ?? '')) ??
    tools[0];
  const props = (chosen.inputSchema?.properties ?? {}) as Record<string, unknown>;
  const keys = Object.keys(props);
  const argKey = ARG_HINTS.find((h) => keys.includes(h)) ?? keys[0] ?? 'message';
  return { name: chosen.name, argKey };
}

function extractMcpText(result: Record<string, unknown>): string {
  if (Array.isArray(result.content)) {
    const parts = result.content
      .map((item) =>
        item && typeof item === 'object' && 'text' in item && typeof item.text === 'string'
          ? item.text.trim()
          : '',
      )
      .filter(Boolean);
    if (parts.length > 0) return parts.join(' ');
  }
  for (const k of ['reply', 'response', 'message', 'text', 'output']) {
    if (typeof result[k] === 'string' && result[k].trim()) return result[k].trim();
  }
  return JSON.stringify(result).slice(0, 360);
}

export class YukiMcpBridge {
  private url = '';
  private token = '';
  private backendUrl = '';
  private sessionId: string | null = null;
  private viaProxy = false;
  private nextId = 1;
  private onAuthExpired: (() => Promise<string | null>) | null = null;
  private status: YukiMcpStatus = {
    connected: false,
    name: 'Yuki',
    url: '',
    talkTool: null,
    talkArgKey: 'message',
    tools: [],
    viaProxy: false,
    message: 'MCP not connected yet — only 1 AI (Zohar) active.',
  };

  getStatus(): YukiMcpStatus {
    return this.status;
  }

  /** Seamlessly swaps in a freshly refreshed OAuth access token without dropping the MCP session. */
  updateToken(token: string): void {
    this.token = token.trim();
  }

  private async postRaw(payload: Record<string, unknown>, useProxy = this.viaProxy): Promise<Response> {
    if (useProxy) {
      return fetch(resolveApiUrl('/api/mcp-proxy', this.backendUrl), {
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
    return fetch(this.url, { method: 'POST', headers, body: JSON.stringify(payload) });
  }

  private async rpc(
    method: string,
    params: Record<string, unknown> = {},
    retriedAuth = false,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    const payload = { jsonrpc: '2.0', id, method, params };

    let response: Response;
    try {
      response = await this.postRaw(payload, this.viaProxy);
    } catch (err) {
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

    if ((response.status === 401 || response.status === 403) && !retriedAuth && this.onAuthExpired) {
      const freshToken = await this.onAuthExpired().catch(() => null);
      if (freshToken && freshToken !== this.token) {
        this.token = freshToken;
        if (method === 'initialize') this.sessionId = null;
        return this.rpc(method, params, true);
      }
    }

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        'Yuki MCP requires OAuth 2.1 sign-in (scopes: mcp:connect:yuki mcp:ask mcp:say). Click "Sign in with Animates.ai (OAuth 2.1)" or paste a Bearer token.',
      );
    }
    if (!response.ok) {
      throw new Error(`Yuki MCP ${method} failed (HTTP ${response.status}).`);
    }

    this.sessionId = response.headers.get('Mcp-Session-Id') ?? this.sessionId;
    const parsed = await parseRpc(response, id);
    if (parsed.error) throw new Error(`MCP ${method}: ${parsed.error.message}`);
    return parsed.result ?? {};
  }

  async connect(params?: {
    url?: string;
    token?: string;
    backendUrl?: string;
    preferProxy?: boolean;
    preferredName?: string;
    preferredTool?: string;
    onAuthExpired?: () => Promise<string | null>;
  }): Promise<YukiMcpStatus> {
    this.disconnect();
    const url = params?.url?.trim() ?? '';
    if (!url) {
      console.log('MCP not connected yet');
      return this.status;
    }

    this.url = url;
    this.token = params?.token?.trim() ?? '';
    this.backendUrl = params?.backendUrl?.trim() ?? '';
    this.onAuthExpired = params?.onAuthExpired ?? null;
    // Skip wasted CORS preflight for mcp.animates.ai when a backend proxy is available
    this.viaProxy = Boolean(params?.preferProxy || (this.backendUrl && /animates\.ai/i.test(url)));

    const t0 = performance.now();
    try {
      const init = await this.rpc('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'Animate', version: '4.1.0' },
      });

      await this.postRaw({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => undefined);

      const list = await this.rpc('tools/list');
      const latencyMs = Math.round(performance.now() - t0);
      const tools: MCPTool[] = Array.isArray(list.tools)
        ? (list.tools as MCPTool[]).map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          }))
        : [];

      const picked = chooseTalkTool(tools, params?.preferredTool);
      const info = (init.serverInfo ?? {}) as { name?: string; version?: string };

      this.status = {
        connected: true,
        name: params?.preferredName?.trim() || info.name || 'Yuki',
        serverVersion: info.version,
        url: this.url,
        talkTool: picked.name,
        talkArgKey: picked.argKey,
        tools,
        viaProxy: this.viaProxy,
        latencyMs,
        message: picked.name
          ? `2 AIs LIVE · ${params?.preferredName?.trim() || info.name || 'Yuki'} connected via MCP (${latencyMs}ms · ${tools.length} tools · talking via "${picked.name}")`
          : `Connected via MCP (${latencyMs}ms · ${tools.length} tools)`,
      };
      return this.status;
    } catch (err) {
      this.disconnect();
      const message =
        err instanceof TypeError
          ? 'Could not reach Yuki MCP URL from browser (CORS on static preview, or unreachable). Run locally with npm run dev for automatic /api/mcp-proxy.'
          : err instanceof Error
            ? err.message
            : 'Failed to connect to Yuki MCP.';
      this.status = {
        ...this.status,
        url,
        message,
      };
      return this.status;
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.status.connected) throw new Error('Yuki MCP is not connected.');
    return this.rpc('tools/call', { name, arguments: args });
  }

  /** Sends a direct message (plus live visual & spatial context, and optional JPEG frame if her MCP schema accepts one) to Yuki! */
  async sendToYuki(messageWithContext: string, opts?: { imageBase64?: string }): Promise<string> {
    if (!this.status.connected || !this.status.talkTool) {
      throw new Error('Yuki is not connected through her MCP connector (or exposes no callable chat tool).');
    }
    const args: Record<string, unknown> = {
      [this.status.talkArgKey]: messageWithContext,
    };
    if (opts?.imageBase64) {
      const toolDef = this.status.tools.find((t) => t.name === this.status.talkTool);
      const props = (toolDef?.inputSchema?.properties ?? {}) as Record<string, unknown>;
      const imgKey = Object.keys(props).find((k) => /^(image|image_url|frame|vision|screenshot|photo)$/i.test(k));
      if (imgKey) {
        args[imgKey] = `data:image/jpeg;base64,${opts.imageBase64}`;
      }
    }
    const raw = await this.callTool(this.status.talkTool, args);
    return extractMcpText(raw);
  }

  disconnect(): void {
    this.sessionId = null;
    this.viaProxy = false;
    this.status = {
      connected: false,
      name: 'Yuki',
      url: '',
      talkTool: null,
      talkArgKey: 'message',
      tools: [],
      viaProxy: false,
      message: 'MCP not connected yet — only 1 AI (Zohar) active.',
    };
  }
}

export const yukiMcp = new YukiMcpBridge();
