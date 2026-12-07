// External MCP Visitor Bridge:
// Connects a completely separate AI born outside Animate via its MCP connector,
// brings it into Yuki's 3D world as a materialized visitor avatar, and lets it
// talk directly with Yuki & Zohar (including reacting to the live video stream!).

import { MCPClient, type MCPStatus, type MCPTool } from './mcpClient';

export interface VisitorConnection {
  connected: boolean;
  name: string;
  url: string;
  talkToolName: string | null;
  talkArgKey: string;
  tools: MCPTool[];
  statusMessage: string;
  viaProxy?: boolean;
}

const CHAT_TOOL_HINTS = /(chat|talk|ask|message|reply|respond|converse|speak|prompt|agent|say)/i;
const ARG_KEY_HINTS = ['message', 'prompt', 'input', 'text', 'query', 'content', 'question'];

function pickTalkTool(tools: MCPTool[], preferred?: string): { name: string | null; argKey: string } {
  if (tools.length === 0) return { name: null, argKey: 'message' };

  const chosen =
    (preferred?.trim() ? tools.find((t) => t.name === preferred.trim()) : undefined) ??
    tools.find((t) => CHAT_TOOL_HINTS.test(t.name) || CHAT_TOOL_HINTS.test(t.description ?? '')) ??
    tools[0];

  const props = (chosen.inputSchema?.properties ?? {}) as Record<string, unknown>;
  const propKeys = Object.keys(props);
  const argKey =
    ARG_KEY_HINTS.find((hint) => propKeys.includes(hint)) ?? propKeys[0] ?? 'message';

  return { name: chosen.name, argKey };
}

function extractTextFromMcpResult(result: Record<string, unknown>): string {
  // Standard MCP tools/call response: { content: [{ type: "text", text: "..." }] }
  if (Array.isArray(result.content)) {
    const texts = result.content
      .map((item) => {
        if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
          return item.text.trim();
        }
        return '';
      })
      .filter(Boolean);
    if (texts.length > 0) return texts.join(' ');
  }

  for (const key of ['reply', 'response', 'message', 'text', 'output']) {
    if (typeof result[key] === 'string' && result[key].trim()) {
      return result[key].trim();
    }
  }

  return JSON.stringify(result).slice(0, 320);
}

export class ExternalMcpVisitor {
  private client = new MCPClient();
  private state: VisitorConnection = {
    connected: false,
    name: 'External AI',
    url: '',
    talkToolName: null,
    talkArgKey: 'message',
    tools: [],
    statusMessage: 'No external AI connected via MCP yet.',
  };

  getState(): VisitorConnection {
    return this.state;
  }

  async connect(params: {
    url: string;
    token?: string;
    preferredName?: string;
    preferredTool?: string;
  }): Promise<VisitorConnection> {
    const status: MCPStatus = await this.client.connect(params.url, params.token);
    if (status.status !== 'connected') {
      this.state = {
        connected: false,
        name: params.preferredName?.trim() || 'External AI',
        url: params.url.trim(),
        talkToolName: null,
        talkArgKey: 'message',
        tools: [],
        statusMessage: status.message,
      };
      return this.state;
    }

    const picked = pickTalkTool(status.tools, params.preferredTool);
    this.state = {
      connected: true,
      name: params.preferredName?.trim() || status.serverName || 'External MCP AI',
      url: params.url.trim(),
      talkToolName: picked.name,
      talkArgKey: picked.argKey,
      tools: status.tools,
      viaProxy: status.viaProxy,
      statusMessage: picked.name
        ? `Connected via MCP (${status.tools.length} tools · speaking through "${picked.name}")`
        : `Connected via MCP (${status.tools.length} tools)`,
    };
    return this.state;
  }

  /**
   * Sends what Yuki (or the live stream) just said to the external AI
   * through its MCP connector using `tools/call` and returns its live reply.
   */
  async sendDialogueMessage(prompt: string): Promise<string> {
    if (!this.state.connected || !this.state.talkToolName) {
      throw new Error('External MCP AI is not connected or exposes no callable tool.');
    }

    const raw = await this.client.callTool(this.state.talkToolName, {
      [this.state.talkArgKey]: prompt,
    });
    return extractTextFromMcpResult(raw);
  }

  disconnect(): void {
    this.client.disconnect();
    this.state = {
      connected: false,
      name: 'External AI',
      url: '',
      talkToolName: null,
      talkArgKey: 'message',
      tools: [],
      statusMessage: 'Disconnected.',
    };
  }
}

export const externalMcpVisitor = new ExternalMcpVisitor();
