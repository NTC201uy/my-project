import { yukiMcp, type MCPTool, type YukiMcpStatus } from './mcp/yukiMcpBridge';

export type { MCPTool, YukiMcpStatus };
export { yukiMcp };

export async function connectMCP(url?: string, token?: string): Promise<YukiMcpStatus> {
  return yukiMcp.connect({ url, token });
}
