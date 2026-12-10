import type { ServerResponse } from 'node:http';
import { handleMcpOAuthRequest, type OAuthServerRequest } from '../shared/mcpOAuthServer.js';

export default async function handler(req: OAuthServerRequest, res: ServerResponse): Promise<void> {
  await handleMcpOAuthRequest(req, res, process.env);
}
