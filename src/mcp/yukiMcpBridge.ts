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
    let fallbackReply: JsonRpcResponse | null = null;
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('\n');
      if (!data || data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(data) as JsonRpcResponse;
        if (parsed.id !== undefined && String(parsed.id) === String(id)) return parsed;
        if (parsed.result !== undefined || parsed.error !== undefined) {
          fallbackReply = parsed;
        }
      } catch {
        // ignore non-JSON SSE events
      }
    }
    if (fallbackReply) return fallbackReply;
    throw new Error('No matching JSON-RPC reply found in MCP event stream.');
  }
  if (!text.trim()) return { jsonrpc: '2.0', id, result: {} };
  try {
    return JSON.parse(text) as JsonRpcResponse;
  } catch {
    throw new Error(`Unexpected non-JSON reply from MCP server (${text.trim().slice(0, 140)}).`);
  }
}

async function readErrorSummary(response: Response): Promise<string> {
  try {
    const ct = response.headers.get('content-type') ?? '';
    const text = (await response.text()).trim();
    if (!text) return '';
    if (ct.includes('application/json') || text.startsWith('{')) {
      const parsed = JSON.parse(text) as {
        error?: string | { message?: string };
        error_description?: string;
        message?: string;
      };
      if (typeof parsed.error === 'object' && parsed.error?.message) return parsed.error.message;
      if (typeof parsed.error_description === 'string' && parsed.error_description) return parsed.error_description;
      if (typeof parsed.error === 'string' && parsed.error) return parsed.error;
      if (typeof parsed.message === 'string' && parsed.message) return parsed.message;
    }
    if (ct.includes('text/html') || text.startsWith('<!DOCTYPE') || text.startsWith('<html')) {
      return 'HTML response (static host or proxy route unavailable)';
    }
    return text.slice(0, 180);
  } catch {
    return '';
  }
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
  private protocolVersion = PROTOCOL_VERSION;
  private viaProxy = false;
  private nextId = 1;
  private connectSeq = 0;
  private activeConnectPromise: Promise<YukiMcpStatus> | null = null;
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
          protocolVersion: this.protocolVersion,
          payload,
        }),
      });
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': this.protocolVersion,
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
        const proxyCt = (proxied.headers.get('content-type') ?? '').toLowerCase();
        const proxyLooksLikeSpaHtml = proxyCt.includes('text/html');
        if (proxied.status !== 404 && proxied.status !== 405 && !proxyLooksLikeSpaHtml) {
          this.viaProxy = true;
          response = proxied;
        } else if (proxyLooksLikeSpaHtml) {
          throw new Error(
            'This static preview host cannot run /api/mcp-proxy. Paste your Vercel Backend URL in Settings → Yuki MCP (or open your Vercel URL directly).',
          );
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
      const detail = await readErrorSummary(response);
      if (detail.includes('HTML response')) {
        throw new Error(
          `HTTP ${response.status} from ${resolveApiUrl('/api/mcp-proxy', this.backendUrl)} — Vercel Deployment Protection may be blocking API calls. Disable Vercel Authentication in Project Settings → Deployment Protection.`,
        );
      }
      throw new Error(
        `Yuki MCP auth failed (HTTP ${response.status}${detail ? `: ${detail}` : ''}). Tap "Sign in Once with Animates.ai" to authenticate.`,
      );
    }
    if (!response.ok) {
      const detail = await readErrorSummary(response);
      if (this.viaProxy && (response.status === 404 || detail.includes('HTML response'))) {
        throw new Error(
          'This static preview host cannot run /api/mcp-proxy. Paste your Vercel Backend URL in Settings → Yuki MCP (or open your Vercel URL directly).',
        );
      }
      throw new Error(`Yuki MCP ${method} failed (HTTP ${response.status}${detail ? `: ${detail}` : ''}).`);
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
    // Coalesce overlapping connect() calls so boot auto-connect and OAuth callback never clobber each other!
    if (this.activeConnectPromise) {
      return this.activeConnectPromise;
    }

    const seq = ++this.connectSeq;
    const run = (async (): Promise<YukiMcpStatus> => {
      this.resetConnectionState();
      const url = params?.url?.trim() ?? '';
      if (!url) {
        console.log('MCP not connected yet');
        return this.status;
      }

      this.url = url;
      this.token = params?.token?.trim() ?? '';
      this.backendUrl = params?.backendUrl?.trim() ?? '';
      this.protocolVersion = PROTOCOL_VERSION;
      this.onAuthExpired = params?.onAuthExpired ?? null;
      this.viaProxy = Boolean(params?.preferProxy || (this.backendUrl && /animates\.ai/i.test(url)));

      const t0 = performance.now();
      try {
        const init = await this.rpc('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'Animate', version: '4.1.0' },
        });
        if (seq !== this.connectSeq) return this.status;

        if (typeof init.protocolVersion === 'string' && init.protocolVersion.trim()) {
          this.protocolVersion = init.protocolVersion.trim();
        }

        await this.postRaw({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => undefined);

        const list = await this.rpc('tools/list');
        if (seq !== this.connectSeq) return this.status;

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
        if (seq !== this.connectSeq) return this.status;
        this.resetConnectionState();
        const message =
          err instanceof TypeError
            ? 'Could not reach Yuki MCP URL (CORS on static preview, or backend unreachable). Paste your Vercel Backend URL in Settings → Yuki MCP or open your Vercel app directly.'
            : err instanceof Error
              ? err.message
              : 'Failed to connect to Yuki MCP.';
        this.status = {
          ...this.status,
          url,
          message,
        };
        return this.status;
      } finally {
        if (seq === this.connectSeq) {
          this.activeConnectPromise = null;
        }
      }
    })();

    this.activeConnectPromise = run;
    return run;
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

  private resetConnectionState(): void {
    this.sessionId = null;
    this.viaProxy = false;
    this.protocolVersion = PROTOCOL_VERSION;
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

  disconnect(): void {
    this.connectSeq += 1;
    this.activeConnectPromise = null;
    this.resetConnectionState();
  }
}

export const yukiMcp = new YukiMcpBridge();
