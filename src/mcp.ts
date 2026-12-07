import { sharedMCP, type MCPStatus, type MCPTool } from './mcp/mcpClient';

export type { MCPStatus, MCPTool };
export { sharedMCP };

export async function connectMCP(url?: string, token?: string): Promise<MCPStatus> {
  return sharedMCP.connect(url, token);
}
