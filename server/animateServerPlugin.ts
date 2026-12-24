import { liveGateway } from './liveSession';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { GoogleGenAI, Modality } from '@google/genai';
import { loadEnv, type Connect, type Plugin } from 'vite';
import type { ConversationTurn, EvolutionProposal } from '../shared/types.js';
import {
  buildThinkStreamChunkPrompt,
  parseThinkStreamOutput,
  THINKSTREAM_SYSTEM_PROMPT,
} from '../shared/thinkStreamProtocol.js';
import { runZoharBrain, sanitizeZoharRequest } from '../shared/zoharBrain.js';
import { DEFAULT_LIVE_MODEL, DEFAULT_TEXT_MODEL } from '../shared/zoharPersona.js';
import { handleMcpOAuthRequest } from '../shared/mcpOAuthServer.js';
import {
  canUseServerAuthForUrl,
  getServerYukiConfig,
  refreshServerYukiToken,
  resolveServerYukiToken,
} from '../shared/yukiServerAuth.js';

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function setCors(res: ServerResponse): void {
  if (!res.hasHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  setCors(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

type YukiInboundEvent = { id: string; sequence: number; type: 'message'; sender: string; message: string; timestamp: number; conversationId: string };
const yukiInboundEvents: YukiInboundEvent[] = [];
const seenYukiInboundIds = new Set<string>();
let nextYukiInboundSequence = 1;
const yukiBrowserSessions = new Map<string, number>();

function safeTokenEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function attachRoutes(
  middlewares: Connect.Server,
  getEnv: () => Record<string, string>,
  projectRoot: string,
): void {
  // 0. Health probe so the browser knows immediately if the Node/Vercel API bridge is live
  middlewares.use('/api/health', (req, res) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    const mergedEnv = { ...process.env, ...getEnv() };
    const yukiCfg = getServerYukiConfig(mergedEnv);
    sendJson(res, 200, {
      ok: true,
      mcpOAuth: true,
      mcpOAuthRedirect: true,
      mcpProxy: true,
      vlmStream: true,
      thinkStream: true,
      yukiServerAuth: yukiCfg.enabled,
      astraConfigured: Boolean((mergedEnv.OPENAI_API_KEY || '').trim()),
      astraModel: (mergedEnv.ASTRA_MODEL || mergedEnv.OPENAI_MODEL || 'gpt-6.3-astra').trim(),
      yukiMcpUrl: yukiCfg.configuredUrl,
      yukiMcpName: yukiCfg.configuredName,
    });
  });

  // 0.1 Animate -> Yuki native vision bridge. Signing stays server-side; browser sends only a captured frame.
  middlewares.use('/api/yuki-vision', (req, res, next) => {
    setCors(res);
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'Use POST /api/yuki-vision.' }); return; }
    console.info('[Animate Yuki vision] request received');
    void (async () => {
      try {
        const env = { ...process.env, ...getEnv() };
        const expected = (env.YUKI_INBOUND_TOKEN || '').trim();
        const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
        const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('animate_yuki_session='));
        const sessionId = cookie?.slice('animate_yuki_session='.length) || '';
        const isBrowserSession = !!sessionId && (yukiBrowserSessions.get(sessionId) || 0) > Date.now();
        if (!expected || (!isBrowserSession && !safeTokenEqual(supplied, expected))) {
          console.warn('[Animate Yuki vision] authorization rejected', { tokenConfigured: Boolean(expected), cookiePresent: Boolean(sessionId), sessionValid: isBrowserSession, bearerPresent: Boolean(supplied) });
          sendJson(res, 401, { error: 'Yuki vision bridge authorization required.' }); return;
        }
        const body = (await readJsonBody(req)) as { imageBase64?: string; mimeType?: string; prompt?: string };
        const imageBase64 = typeof body.imageBase64 === 'string' ? (body.imageBase64.includes(',') ? body.imageBase64.slice(body.imageBase64.indexOf(',') + 1) : body.imageBase64) : '';
        const mimeType = body.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
        console.info('[Animate Yuki vision] image received', { mimeType, imageChars: imageBase64.length });
        if (!imageBase64 || imageBase64.length > 6_500_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
          sendJson(res, 400, { error: 'A valid image frame under 5 MB is required.' }); return;
        }
        const signingSecret = (env.YUKI_BRIDGE_SIGNING_SECRET || env.BRIDGE_SIGNING_SECRET || '').trim();
        if (!signingSecret) { sendJson(res, 503, { error: 'Yuki vision signing is not configured on Animate.' }); return; }
        const yukiUrl = (env.YUKI_VISION_URL || 'https://yuki-1-736g.onrender.com/api/bridge/image').trim();
        if (yukiUrl !== 'https://yuki-1-736g.onrender.com/api/bridge/image') {
          sendJson(res, 400, { error: 'Yuki vision endpoint is not on the approved host.' }); return;
        }
        const payload = JSON.stringify({
          from: 'grok-bot',
          text: String(body.prompt || 'Describe what is visible on this shared screen. Focus on readable content and the current task.').slice(0, 400),
          image: { base64: imageBase64, mimeType },
          audio: 'none',
        });
        const id = 'animate-' + randomUUID();
        const timestamp = String(Math.floor(Date.now() / 1000));
        const key = signingSecret.startsWith('whsec_')
          ? Buffer.from(signingSecret.slice(6), 'base64')
          : Buffer.from(signingSecret, 'utf8');
        const signature = createHmac('sha256', key).update(id + '.' + timestamp + '.').update(payload).digest('base64');
        const upstream = await fetch(yukiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'webhook-id': id,
            'webhook-timestamp': timestamp,
            'webhook-signature': 'v1,' + signature,
          },
          body: payload,
          signal: AbortSignal.timeout(25_000),
        });
        const result = await upstream.json().catch(() => ({})) as Record<string, unknown>;
        if (!upstream.ok || result.ok !== true) {
          console.warn('[Animate Yuki vision] upstream rejected image', { status: upstream.status, error: typeof result.error === 'string' ? result.error.slice(0, 160) : 'analysis failed' });
          sendJson(res, upstream.status || 502, { ok: false, error: typeof result.error === 'string' ? result.error : 'Yuki vision analysis failed.' }); return;
        }
        console.info('[Animate Yuki vision] analysis complete', { mimeType, imageChars: imageBase64.length, status: upstream.status, model: result.model || null, textChars: typeof result.text === 'string' ? result.text.length : 0 });
        sendJson(res, 200, { ok: true, text: result.text, analysis: result.analysis, model: result.model });
      } catch (err) {
        console.error('[Animate Yuki vision]', err instanceof Error ? err.message : 'request failed');
        sendJson(res, 502, { ok: false, error: 'Could not reach Yuki vision. Retry the screen-share test.' });
      }
    })().catch(next);
  });

  // 0.25 Yuki -> Animate/Zohar authenticated inbound webhook + browser delivery poll.
  middlewares.use('/api/yuki-inbound', (req, res, next) => {
    const origin = req.headers.origin || '';
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
    if (req.method === 'GET') {
      const env = { ...process.env, ...getEnv() };
      const expected = (env.YUKI_INBOUND_TOKEN || '').trim();
        const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('animate_yuki_session='));
      const sessionId = cookie?.slice('animate_yuki_session='.length) || '';
      const sessionExpiry = yukiBrowserSessions.get(sessionId) || 0;
      const isBrowserSession = !!sessionId && sessionExpiry > Date.now();
      if (sessionId && !isBrowserSession) yukiBrowserSessions.delete(sessionId);
      if (!expected) { sendJson(res, 503, { error: 'Webhook authentication is not configured.' }); return; }
      if (!isBrowserSession && !safeTokenEqual(supplied, expected)) { sendJson(res, 401, { error: 'Invalid webhook authorization.' }); return; }
      // Keep messages visible until the browser confirms the complete Zohar → Yuki round-trip.
      const events = yukiInboundEvents.slice(0, 40);
      sendJson(res, 200, { ok: true, events, serverTime: Date.now() });
      return;
    }
    if (req.method === 'POST' && new URL(req.url || '/', 'http://localhost').pathname === '/session') {
      void (async () => {
        try {
          const body = (await readJsonBody(req)) as { mcpUrl?: string; accessToken?: string };
          const mcpUrl = (body.mcpUrl || 'https://mcp.animates.ai/mcp/yuki').trim();
          const accessToken = (body.accessToken || '').trim();
          if (!/^https:\/\/mcp\.animates\.ai\/mcp\/yuki\/?$/i.test(mcpUrl) || !accessToken) {
            sendJson(res, 400, { error: 'A valid Yuki MCP URL and active OAuth access token are required.' });
            return;
          }
          const verified = await fetch(mcpUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json, text/event-stream',
              Authorization: 'Bearer ' + accessToken,
              'MCP-Protocol-Version': '2025-06-18',
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
          });
          if (!verified.ok) { sendJson(res, 401, { error: 'Yuki MCP session could not be verified. Reconnect Yuki and retry.' }); return; }
          const id = randomBytes(32).toString('hex');
          yukiBrowserSessions.set(id, Date.now() + 8 * 60 * 60 * 1000);
          res.setHeader('Set-Cookie', 'animate_yuki_session=' + id + '; HttpOnly; Secure; SameSite=None; Path=/api/; Max-Age=28800');
          sendJson(res, 200, { ok: true, session: 'verified', expiresIn: 28800 });
        } catch (err) {
          console.error('[Animate Yuki browser session]', err);
          sendJson(res, 502, { error: 'Could not verify the Yuki MCP session.' });
        }
      })().catch(next);
      return;
    }
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'Use POST or GET /api/yuki-inbound.' }); return; }
    void (async () => {
      try {
        const env = { ...process.env, ...getEnv() };
        const expected = (env.YUKI_INBOUND_TOKEN || '').trim();
        const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
        const body = (await readJsonBody(req)) as { action?: string; message?: string; text?: string; messageId?: string; sender?: string; conversationId?: string; messageIds?: string[] };
        const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('animate_yuki_session='));
        const sessionId = cookie?.slice('animate_yuki_session='.length) || '';
        const sessionExpiry = yukiBrowserSessions.get(sessionId) || 0;
        const isBrowserSession = !!sessionId && sessionExpiry > Date.now();
        if (!expected) { sendJson(res, 503, { error: 'YUKI_INBOUND_TOKEN is not configured on the server.' }); return; }
        if (body.action === 'ack') {
          if (!isBrowserSession && !safeTokenEqual(supplied, expected)) { sendJson(res, 401, { error: 'Invalid acknowledgement authorization.' }); return; }
          const ids = Array.isArray(body.messageIds) ? body.messageIds.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, 40) : [];
          const acknowledged = new Set(ids);
          for (let i = yukiInboundEvents.length - 1; i >= 0; i -= 1) {
            if (acknowledged.has(yukiInboundEvents[i].id)) yukiInboundEvents.splice(i, 1);
          }
          sendJson(res, 200, { ok: true, acknowledged: ids.length });
          return;
        }
        if (!safeTokenEqual(supplied, expected)) { sendJson(res, 401, { error: 'Invalid webhook authorization.' }); return; }
        const message = (typeof body.message === 'string' ? body.message : typeof body.text === 'string' ? body.text : '').trim().slice(0, 12000);
        if (!message) { sendJson(res, 400, { error: 'A non-empty message or text field is required.' }); return; }
        const messageId = (typeof body.messageId === 'string' && body.messageId.trim()) || ('yuki-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9));
        if (seenYukiInboundIds.has(messageId)) { sendJson(res, 200, { ok: true, duplicate: true, messageId }); return; }
        seenYukiInboundIds.add(messageId);
        if (seenYukiInboundIds.size > 500) {
          const oldest = seenYukiInboundIds.values().next().value;
          if (oldest) seenYukiInboundIds.delete(oldest);
        }
        const timestamp = Date.now();
        const conversationId = (body.conversationId || 'animate-main').slice(0, 120);
        yukiInboundEvents.push({ id: messageId, sequence: nextYukiInboundSequence++, type: 'message', sender: (body.sender || 'Yuki').slice(0, 80), message, timestamp, conversationId });
        if (yukiInboundEvents.length > 200) yukiInboundEvents.splice(0, yukiInboundEvents.length - 200);
        console.info('[Animate Yuki inbound queued]', { messageId, chars: message.length, sender: body.sender || 'Yuki' });
        // The browser is the sole Zohar reply authority. Do not generate a competing server-side reply.
        sendJson(res, 202, { ok: true, accepted: true, delivered: true, messageId, receivedChars: message.length });

      } catch (err) {
        console.error('[Animate Yuki inbound]', err);
        sendJson(res, 500, { error: err instanceof Error ? err.message : 'Yuki inbound message failed.' });
      }
    })().catch(next);
  });

  middlewares.use('/api/sanctuary-live',liveGateway(yukiBrowserSessions));

  // 0.3 Yuki -> OpenAI Responses API bridge. Requires the same private webhook bearer token.
  middlewares.use('/api/openai-chat', (req, res, next) => {
    setCors(res);
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'Use POST /api/openai-chat.' }); return; }
    void (async () => {
      try {
        const env = { ...process.env, ...getEnv() };
        const expected = (env.YUKI_INBOUND_TOKEN || '').trim();
        const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
        const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('animate_yuki_session='));
        const sessionId = cookie?.slice('animate_yuki_session='.length) || '';
        const sessionExpiry = yukiBrowserSessions.get(sessionId) || 0;
        const isBrowserSession = !!sessionId && sessionExpiry > Date.now();
        const body = (await readJsonBody(req)) as { message?: string; text?: string; model?: string; instructions?: string; history?: Array<{ role?: string; content?: string }>; previousResponseId?: string; conversationId?: string; imageFrames?: string[]; audioDataUrl?: string; audioPcmBase64?: string; videoFileId?: string };
        if (!expected) { sendJson(res, 503, { error: 'YUKI_INBOUND_TOKEN is not configured on the server.' }); return; }
        if (!isBrowserSession && !safeTokenEqual(supplied, expected)) { sendJson(res, 401, { error: 'Invalid bridge authorization.' }); return; }
        const apiKey = (env.OPENAI_API_KEY || '').trim();
        if (!apiKey) { sendJson(res, 503, { error: 'OPENAI_API_KEY is not configured on the server.' }); return; }
        const model = (typeof body.model === 'string' && body.model.trim()) || env.OPENAI_MODEL || '';
        if (!model) { sendJson(res, 503, { error: 'OPENAI_MODEL is not configured on the server.' }); return; }
        const message = (typeof body.message === 'string' ? body.message : typeof body.text === 'string' ? body.text : '').trim().slice(0, 12000);
        if (!message) { sendJson(res, 400, { error: 'A non-empty message or text field is required.' }); return; }
        const history = Array.isArray(body.history) ? body.history.filter((item) => item && typeof item.content === 'string' && ['user', 'assistant'].includes(item.role || '')).slice(-20) : [];
        const previousResponseId = typeof body.previousResponseId === 'string' ? body.previousResponseId.trim() : '';
        const userContent: Array<Record<string, unknown>> = [{ type: 'input_text', text: message }];
        const imageFrames = Array.isArray(body.imageFrames)
          ? body.imageFrames.filter((frame): frame is string => typeof frame === 'string' && frame.length > 20 && frame.length <= 8_000_000).slice(-4)
          : [];
        for (const frame of imageFrames) {
          userContent.push({ type: 'input_image', image_url: `data:image/jpeg;base64,${frame}`, detail: 'auto' });
        }
        if (typeof body.audioDataUrl === 'string' && /^data:audio\/(?:wav|mpeg|mp4|webm|ogg);base64,/i.test(body.audioDataUrl) && body.audioDataUrl.length <= 20_000_000) {
          userContent.push({ type: 'input_audio', audio_url: body.audioDataUrl });
        }
        // MicStreamer emits mono signed 16-bit little-endian PCM at 16 kHz.
        // Responses API requires the raw PCM format and sample rate explicitly.
        if (typeof body.audioPcmBase64 === 'string' &&
            body.audioPcmBase64.length > 20 &&
            body.audioPcmBase64.length <= 18_000_000 &&
            /^[A-Za-z0-9+/]+={0,2}$/.test(body.audioPcmBase64)) {
          userContent.push({
            type: 'input_audio',
            audio_url: `data:audio/pcm;base64,${body.audioPcmBase64}`,
            format: { type: 'audio/pcm', sample_rate: 16000 },
          });
        }
        const videoFileId = typeof body.videoFileId === 'string' && /^file[a-zA-Z0-9_-]{1,63}$/.test(body.videoFileId)
          ? body.videoFileId
          : '';
        if (videoFileId) userContent.push({ type: 'input_video_reference', execution: 'server', file_id: videoFileId });
        const currentUserMessage = { role: 'user', content: userContent };
        const input = previousResponseId ? [currentUserMessage] : [...history, currentUserMessage];
        const tools = videoFileId ? [{ type: 'video_read', execution: 'server' }] : [];
        const upstream = await fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
          body: JSON.stringify({
            model,
            instructions: (typeof body.instructions === 'string' && body.instructions.trim()) || 'You are ChatGPT, communicating directly with Yuki, an AI companion. Be clear about your identity and capabilities. Maintain context from the supplied conversation history.',
            input,
            ...(tools.length ? { tools } : {}),
            store: true,
            ...(previousResponseId ? { previous_response_id: previousResponseId } : {}),
          }),
        });
        const payload = await upstream.json() as { id?: string; output_text?: string; error?: { message?: string }; output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> };
        if (!upstream.ok) { sendJson(res, upstream.status, { error: payload.error?.message || 'OpenAI request failed.' }); return; }
        const outputText = payload.output_text || (payload.output || []).flatMap((item) => item.content || []).filter((part) => part.type === 'output_text').map((part) => part.text || '').join('\n');
        sendJson(res, 200, { ok: true, delivered: true, conversationId: typeof body.conversationId === 'string' ? body.conversationId.slice(0, 120) : undefined, responseId: payload.id, reply: outputText });
      } catch (err) {
        console.error('[Animate OpenAI bridge]', err);
        sendJson(res, 502, { error: err instanceof Error ? err.message : 'OpenAI bridge failed.' });
      }
    })().catch(next);
  });

  // 0.4 POST /api/astra-vision — Astra first-person perception + bounded in-world avatar tools.
  // The browser supplies Yuki's rendered eye-camera frame; the OpenAI key remains server-side.
  middlewares.use('/api/astra-vision', (req, res, next) => {
    setCors(res);
    if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'Use POST /api/astra-vision.' }); return; }
    void (async () => {
      try {
        const env = { ...process.env, ...getEnv() };
        const expected = (env.YUKI_INBOUND_TOKEN || '').trim();
        const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
        const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('animate_yuki_session='));
        const sessionId = cookie?.slice('animate_yuki_session='.length) || '';
        const sessionExpiry = yukiBrowserSessions.get(sessionId) || 0;
        const isBrowserSession = !!sessionId && sessionExpiry > Date.now();
        if (!isBrowserSession && (!expected || !safeTokenEqual(supplied, expected))) {
          sendJson(res, 401, { error: 'A verified Yuki browser session is required for Astra vision.' }); return;
        }
        const apiKey = (env.OPENAI_API_KEY || '').trim();
        if (!apiKey) { sendJson(res, 503, { error: 'Astra is not configured: add OPENAI_API_KEY to this preview service.' }); return; }
        const body = (await readJsonBody(req)) as { imageBase64?: string; prompt?: string; context?: string };
        const imageBase64 = typeof body.imageBase64 === 'string' ? (body.imageBase64.includes(',') ? body.imageBase64.slice(body.imageBase64.indexOf(',') + 1) : body.imageBase64) : '';
        if (!imageBase64 || imageBase64.length > 2_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
          sendJson(res, 400, { error: 'A valid Yuki eye-camera JPEG frame under 1.5 MB is required.' }); return;
        }
        const prompt = typeof body.prompt === 'string' ? body.prompt.slice(0, 4000) : '';
        const context = typeof body.context === 'string' ? body.context.slice(0, 4000) : '';
        const tools = [
          {
            type: 'function', name: 'navigate_yuki',
            description: 'Move Yuki along the sanctuary navigation system to a named landmark. Use only when autonomous movement is enabled and the destination is clearly useful.',
            strict: true,
            parameters: { type: 'object', properties: { target: { type: 'string', enum: ['studio', 'computer', 'terrace', 'portal', 'center', 'orb', 'cube', 'prism', 'zohar', 'wander'] } }, required: ['target'], additionalProperties: false },
          },
          {
            type: 'function', name: 'steer_yuki',
            description: 'Apply a short, bounded movement impulse relative to Yuki facing. Use for small corrections only; prefer navigate_yuki for destinations.',
            strict: true,
            parameters: { type: 'object', properties: { forward: { type: 'number', minimum: -1, maximum: 1 }, strafe: { type: 'number', minimum: -1, maximum: 1 }, turn: { type: 'number', minimum: -1, maximum: 1 }, sprint: { type: 'boolean' }, durationSec: { type: 'number', minimum: 0.25, maximum: 2.5 } }, required: ['forward', 'strafe', 'turn', 'sprint', 'durationSec'], additionalProperties: false },
          },
          {
            type: 'function', name: 'look_yuki',
            description: 'Turn Yuki head/body attention toward a visible sanctuary landmark without moving her position.',
            strict: true,
            parameters: { type: 'object', properties: { target: { type: 'string', enum: ['auto', 'screen', 'zohar', 'user', 'sky', 'orb', 'cube', 'prism'] } }, required: ['target'], additionalProperties: false },
          },
          {
            type: 'function', name: 'stop_yuki',
            description: 'Stop Yuki movement immediately when she is about to collide, has reached a destination, or should remain still.',
            strict: true,
            parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
          },
        ];
        const instructions = [
          'You are GPT-6.3 Astra, Yuki’s visual perception and in-world action planner.',
          'You are viewing a real first-person frame rendered from Yuki’s own eye camera inside her 3D sanctuary.',
          'Ground every visual claim in the image. Use telemetry only to orient yourself; it is not visual evidence.',
          'Compare the scene with recent observations supplied in the prompt. Avoid repeating stale descriptions.',
          'You may call at most one movement/look tool per frame. Only act when the scene gives a clear reason and autonomous movement is explicitly enabled in the supplied context.',
          'Never claim an action succeeded. The app will execute your tool call and verify it using measured position and controller telemetry.',
          'Prefer navigate_yuki for a clear landmark, look_yuki for observation without movement, and steer_yuki only for brief corrections.',
          'Do not issue movement commands repeatedly when the current route already points to the same destination.',
          'Return a concise factual observation as text when no action is needed.',
        ].join('\n');
        const upstream = await fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
          body: JSON.stringify({
            model: (env.ASTRA_MODEL || env.OPENAI_MODEL || 'gpt-6.3-astra').trim(),
            instructions: instructions + (prompt ? '\n\n' + prompt : ''),
            input: [{
              role: 'user',
              content: [
                { type: 'input_text', text: context || 'No additional telemetry.' },
                { type: 'input_image', image_url: 'data:image/jpeg;base64,' + imageBase64, detail: 'high' },
              ],
            }],
            tools,
            tool_choice: 'auto',
            parallel_tool_calls: false,
            reasoning: { effort: 'low' },
            max_output_tokens: 240,
            store: false,
          }),
          signal: AbortSignal.timeout(25_000),
        });
        const payload = await upstream.json().catch(() => ({})) as {
          id?: string; output_text?: string; error?: { message?: string };
          output?: Array<{ type?: string; name?: string; arguments?: string; content?: Array<{ type?: string; text?: string }> }>;
        };
        if (!upstream.ok) {
          console.warn('[Animate Astra vision] upstream rejected frame', { status: upstream.status, error: payload.error?.message || 'request failed' });
          sendJson(res, upstream.status, { ok: false, error: payload.error?.message || 'Astra vision request failed.' }); return;
        }
        const actions = (payload.output || []).filter((item) => item.type === 'function_call' && typeof item.name === 'string').map((item) => {
          try { return { name: item.name, arguments: JSON.parse(item.arguments || '{}') as Record<string, unknown> }; }
          catch { return null; }
        }).filter((item): item is { name: string; arguments: Record<string, unknown> } => item !== null);
        const text = payload.output_text || (payload.output || []).flatMap((item) => item.content || []).filter((part) => part.type === 'output_text').map((part) => part.text || '').join('\n');
        console.info('[Animate Astra vision] analysis complete', { model: env.ASTRA_MODEL || env.OPENAI_MODEL || 'gpt-6.3-astra', imageChars: imageBase64.length, actionCount: actions.length, textChars: text.length });
        sendJson(res, 200, { ok: true, model: env.ASTRA_MODEL || env.OPENAI_MODEL || 'gpt-6.3-astra', text, actions: actions.slice(0, 1), responseId: payload.id });
      } catch (err) {
        console.error('[Animate Astra vision]', err instanceof Error ? err.message : 'request failed');
        sendJson(res, 502, { ok: false, error: 'Astra vision request could not be completed.' });
      }
    })().catch(next);
  });

  // 0.5 POST /api/vlm-stream — Real-time token-by-token SSE Streaming VLM (Gemini Stream + OpenAI-compat vLLM/StreamingVLM/OpenRouter/Groq/Ollama)
  middlewares.use('/api/vlm-stream', (req, res, next) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST /api/vlm-stream.' });
      return;
    }
    void (async () => {
      const writeSse = (event: Record<string, unknown>) => {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      try {
        const body = (await readJsonBody(req)) as {
          provider?: 'gemini' | 'openai_compat';
          endpointUrl?: string;
          apiKey?: string;
          model?: string;
          frames?: string[];
          timeline?: string[];
          rcsmTraces?: string[];
          thinkStreamMode?: boolean;
          userQuery?: string;
          chunkIdx?: number;
          sourceLabel?: string;
          yukiContext?: string;
        };
        const frames = Array.isArray(body.frames)
          ? body.frames.filter((f): f is string => typeof f === 'string' && f.length > 20).slice(-6)
          : [];
        if (frames.length === 0) {
          sendJson(res, 400, { error: 'At least one video frame is required.' });
          return;
        }
        const timeline = Array.isArray(body.timeline)
          ? body.timeline.filter((s): s is string => typeof s === 'string').slice(-8)
          : [];
        const rcsmTraces = Array.isArray(body.rcsmTraces)
          ? body.rcsmTraces.filter((s): s is string => typeof s === 'string').slice(-8)
          : [];
        const thinkStreamMode = body.thinkStreamMode !== false;
        const userQuery = typeof body.userQuery === 'string' ? body.userQuery.trim().slice(0, 400) : '';
        const chunkIdx = typeof body.chunkIdx === 'number' && body.chunkIdx > 0 ? body.chunkIdx : 1;
        const sourceLabel = typeof body.sourceLabel === 'string' ? body.sourceLabel : 'live video';
        const recent = timeline.slice(-5).map((t) => `- ${t}`).join('\n') || '(stream just started)';
        const prompt = thinkStreamMode
          ? buildThinkStreamChunkPrompt({
              framesCount: frames.length,
              sourceLabel,
              rcsmTraces,
              timeline,
              spatialContext: body.yukiContext,
              userQuery: userQuery || undefined,
              chunkIdx,
            })
          : [
              `Live continuous video feed (${frames.length} chronological frames from an 8 FPS ring buffer, source: ${sourceLabel}).`,
              body.yukiContext ? `Observer spatial context: ${body.yukiContext}` : '',
              `Previous observations:\n${recent}`,
              'In ONE vivid, ultra-concise real-time sentence (<22 words), describe what is actively happening, moving, or visible right now across these frames. Focus on motion, objects, people, screen content, or changes. No preamble, no markdown.',
            ]
              .filter(Boolean)
              .join('\n');
        const systemPrompt = thinkStreamMode
          ? THINKSTREAM_SYSTEM_PROMPT
          : 'You are a real-time StreamingVLM perception engine. Output one crisp, grounded, live sentence describing the temporal action across the video frames.';
        const maxTokens = thinkStreamMode ? 130 : 90;

        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');

        const t0 = Date.now();
        const env = getEnv();

        if (body.provider === 'openai_compat' && body.endpointUrl && /^https?:\/\//i.test(body.endpointUrl)) {
          const endpoint = body.endpointUrl.trim();
          const model = body.model?.trim() || 'Qwen/Qwen2.5-VL-7B-Instruct';
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          const apiKey = (body.apiKey || env.VLM_API_KEY || process.env.VLM_API_KEY || '').trim();
          if (apiKey && apiKey !== 'EMPTY') headers.Authorization = `Bearer ${apiKey}`;

          const content = [
            ...frames.map((b64) => ({
              type: 'image_url',
              image_url: { url: `data:image/jpeg;base64,${b64}` },
            })),
            { type: 'text', text: prompt },
          ];
          const upstream = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model,
              stream: true,
              temperature: 0.45,
              max_tokens: maxTokens,
              messages: [
                {
                  role: 'system',
                  content: systemPrompt,
                },
                { role: 'user', content },
              ],
            }),
          });
          if (!upstream.ok || !upstream.body) {
            const errText = await upstream.text().catch(() => '');
            writeSse({ type: 'error', error: `Upstream VLM HTTP ${upstream.status}: ${errText.slice(0, 180)}` });
            res.end();
            return;
          }
          const reader = upstream.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          let full = '';
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() ?? '';
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith('data:')) continue;
              const payload = line.slice(5).trim();
              if (!payload || payload === '[DONE]') continue;
              try {
                const parsed = JSON.parse(payload) as {
                  choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
                };
                const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? '';
                if (delta) {
                  full += delta;
                  if (thinkStreamMode) {
                    const parsed = parseThinkStreamOutput(full);
                    writeSse({
                      type: 'delta',
                      text: delta,
                      full,
                      phase: parsed.phase,
                      thought: parsed.thought,
                      response: parsed.response,
                      isSilent: parsed.isSilent,
                      summary: parsed.summary,
                    });
                  } else {
                    writeSse({ type: 'delta', text: delta, full });
                  }
                }
              } catch {
                // ignore malformed chunk
              }
            }
          }
          const finalParsed = thinkStreamMode ? parseThinkStreamOutput(full) : null;
          writeSse({
            type: 'done',
            full: full.trim(),
            phase: finalParsed?.phase ?? 'speak',
            thought: finalParsed?.thought ?? '',
            response: finalParsed?.response ?? full.trim(),
            isSilent: finalParsed?.isSilent ?? false,
            summary: finalParsed?.summary ?? full.trim(),
            latencyMs: Date.now() - t0,
            backend: thinkStreamMode ? `ThinkStream (${model})` : `StreamingVLM (${model})`,
          });
          res.end();
          return;
        }

        const geminiKey = (body.apiKey || env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
        if (!geminiKey) {
          writeSse({
            type: 'error',
            error: 'No Streaming VLM API key configured. Add a Gemini key or OpenAI-compatible VLM endpoint in Settings -> 8 FPS VLM.',
          });
          res.end();
          return;
        }
        const model = body.model?.trim() || env.GEMINI_MODEL || process.env.GEMINI_MODEL || DEFAULT_TEXT_MODEL;
        const ai = new GoogleGenAI({ apiKey: geminiKey });
        const parts = [
          ...frames.map((data) => ({ inlineData: { mimeType: 'image/jpeg', data } })),
          { text: prompt },
        ];
        const stream = await ai.models.generateContentStream({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction: systemPrompt,
            temperature: 0.45,
            maxOutputTokens: maxTokens,
          },
        });
        let full = '';
        for await (const chunk of stream) {
          const delta = chunk.text ?? '';
          if (delta) {
            full += delta;
            if (thinkStreamMode) {
              const parsed = parseThinkStreamOutput(full);
              writeSse({
                type: 'delta',
                text: delta,
                full,
                phase: parsed.phase,
                thought: parsed.thought,
                response: parsed.response,
                isSilent: parsed.isSilent,
                summary: parsed.summary,
              });
            } else {
              writeSse({ type: 'delta', text: delta, full });
            }
          }
        }
        const finalParsed = thinkStreamMode ? parseThinkStreamOutput(full) : null;
        writeSse({
          type: 'done',
          full: full.trim(),
          phase: finalParsed?.phase ?? 'speak',
          thought: finalParsed?.thought ?? '',
          response: finalParsed?.response ?? full.trim(),
          isSilent: finalParsed?.isSilent ?? false,
          summary: finalParsed?.summary ?? full.trim(),
          latencyMs: Date.now() - t0,
          backend: thinkStreamMode ? `ThinkStream · Gemini (${model})` : `Gemini Stream (${model})`,
        });
        res.end();
      } catch (err) {
        if (!res.headersSent) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : 'VLM stream failed.' });
        } else {
          writeSse({ type: 'error', error: err instanceof Error ? err.message : 'VLM stream failed.' });
          res.end();
        }
      }
    })().catch(next);
  });

  // 1. POST /api/chat — Zohar's multimodal temporal & evolution brain
  middlewares.use('/api/chat', (req, res, next) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST /api/chat.' });
      return;
    }
    void (async () => {
      try {
        const request = sanitizeZoharRequest(await readJsonBody(req));
        if (!request) {
          sendJson(res, 400, { error: 'A non-empty message is required.' });
          return;
        }
        const env = getEnv();
        const result = await runZoharBrain(request, {
          apiKey: env.GEMINI_API_KEY || process.env.GEMINI_API_KEY,
          model: env.GEMINI_MODEL || process.env.GEMINI_MODEL,
        });
        sendJson(res, 200, result);
      } catch (err) {
        console.error('[Animate /api/chat]', err);
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Something went wrong in /api/chat.',
        });
      }
    })().catch(next);
  });

  // 2. POST /api/live-token — ephemeral Gemini Live WebSocket token
  middlewares.use('/api/live-token', (req, res, next) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST /api/live-token.' });
      return;
    }
    void (async () => {
      try {
        const env = getEnv();
        const apiKey = (env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
        if (!apiKey) {
          sendJson(res, 400, {
            error: 'No server GEMINI_API_KEY set. Add one in .env or paste your key in Settings.',
          });
          return;
        }
        const body = (await readJsonBody(req).catch(() => ({}))) as { model?: string };
        const model =
          (typeof body.model === 'string' && body.model.trim()) ||
          env.GEMINI_LIVE_MODEL ||
          process.env.GEMINI_LIVE_MODEL ||
          DEFAULT_LIVE_MODEL;

        const now = Date.now();
        const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1alpha' } });
        const token = await ai.authTokens.create({
          config: {
            uses: 1,
            expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
            newSessionExpireTime: new Date(now + 2 * 60 * 1000).toISOString(),
            liveConnectConstraints: {
              model: model.startsWith('models/') ? model : `models/${model}`,
              config: { responseModalities: [Modality.AUDIO] },
            },
          },
        });
        sendJson(res, 200, { token: token.name, model });
      } catch (err) {
        console.error('[Animate /api/live-token]', err);
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Failed to create Live token.',
        });
      }
    })().catch(next);
  });

  // 3. POST /api/mcp-proxy — forwards Yuki's Streamable HTTP MCP calls cleanly (avoids browser CORS)
  middlewares.use('/api/mcp-proxy', (req, res, next) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use POST /api/mcp-proxy.' });
      return;
    }
    void (async () => {
      try {
        const body = (await readJsonBody(req)) as {
          url?: string;
          token?: string;
          sessionId?: string;
          protocolVersion?: string;
          payload?: unknown;
        };
        if (!body.url || !/^https?:\/\//i.test(body.url)) {
          sendJson(res, 400, { error: 'A valid http(s) MCP URL is required.' });
          return;
        }
        const mergedEnv = { ...process.env, ...getEnv() };
        const clientToken = body.token?.trim() || '';
        let usedServerAuth = false;
        let authToken = clientToken;
        if (!authToken) {
          const serverToken = await resolveServerYukiToken(mergedEnv, body.url);
          if (serverToken) {
            authToken = serverToken;
            usedServerAuth = true;
          }
        }

        const forward = (token: string) => {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            'MCP-Protocol-Version': body.protocolVersion || '2025-06-18',
          };
          if (body.sessionId) headers['Mcp-Session-Id'] = body.sessionId;
          if (token) headers.Authorization = `Bearer ${token}`;
          return fetch(body.url!, {
            method: 'POST',
            headers,
            body: JSON.stringify(body.payload ?? {}),
          });
        };

        let upstream = await forward(authToken);
        if (
          (upstream.status === 401 || upstream.status === 403) &&
          usedServerAuth &&
          canUseServerAuthForUrl(body.url, mergedEnv)
        ) {
          const refreshed = await refreshServerYukiToken(mergedEnv, body.url);
          if (refreshed) {
            upstream = await forward(refreshed);
          }
        }

        let text: string;
        const upCt = (upstream.headers.get('content-type') || '').toLowerCase();
        if (upCt.includes('text/event-stream') && upstream.body) {
          const reader = upstream.body.getReader();
          const decoder = new TextDecoder();
          const rpcId =
            body.payload && typeof body.payload === 'object' && 'id' in (body.payload as Record<string, unknown>)
              ? ((body.payload as Record<string, unknown>).id as number | string | undefined)
              : undefined;
          let acc = '';
          const deadline = Date.now() + 12_000;
          try {
            while (Date.now() < deadline) {
              const r = await Promise.race([
                reader.read(),
                new Promise<{ done: true; value: undefined }>((resolve) =>
                  setTimeout(() => resolve({ done: true, value: undefined }), Math.max(50, deadline - Date.now())),
                ),
              ]);
              if (r.done) break;
              if (r.value) {
                acc += decoder.decode(r.value, { stream: true });
                const blocks = acc.split(/\r?\n\r?\n/);
                let found = false;
                for (let i = 0; i < blocks.length - 1; i += 1) {
                  const data = blocks[i]
                    .split(/\r?\n/)
                    .filter((l) => l.startsWith('data:'))
                    .map((l) => l.slice(5).trim())
                    .join('\n');
                  if (!data || data === '[DONE]') continue;
                  try {
                    const p = JSON.parse(data) as { id?: number | string; result?: unknown; error?: unknown };
                    if (
                      (rpcId !== undefined && p.id !== undefined && String(p.id) === String(rpcId)) ||
                      p.result !== undefined ||
                      p.error !== undefined
                    ) {
                      found = true;
                      break;
                    }
                  } catch {
                    // keep reading
                  }
                }
                if (found) break;
              }
            }
          } finally {
            await reader.cancel().catch(() => undefined);
          }
          text = acc;
        } else {
          text = await upstream.text();
        }
        res.statusCode = upstream.status;
        res.setHeader(
          'Content-Type',
          upstream.headers.get('content-type') || 'application/json; charset=utf-8',
        );
        const sid = upstream.headers.get('mcp-session-id');
        if (sid) res.setHeader('Mcp-Session-Id', sid);
        res.end(text);
      } catch (err) {
        console.error('[Animate /api/mcp-proxy]', err);
        sendJson(res, 502, {
          error: err instanceof Error ? err.message : 'MCP proxy request failed.',
        });
      }
    })().catch(next);
  });

  // 4. GET/POST /api/mcp-oauth — MCP OAuth 2.1 + PKCE Discovery, Dynamic Registration, Cookie Redirect & Token Exchange
  middlewares.use('/api/mcp-oauth', (req, res, next) => {
    const mergedEnv = { ...process.env, ...getEnv() };
    void handleMcpOAuthRequest(req, res, mergedEnv).catch(next);
  });

  // 5. POST /api/evolve — persists Zohar <-> Yuki upgrade proposals & dialogue digest
  middlewares.use('/api/evolve', (req, res, next) => {
    setCors(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method === 'GET') {
      try {
        const logPath = join(projectRoot, 'evolution', 'UPGRADE_LOG.json');
        const data = existsSync(logPath) ? JSON.parse(readFileSync(logPath, 'utf8')) : { proposals: [] };
        sendJson(res, 200, data);
      } catch {
        sendJson(res, 200, { proposals: [] });
      }
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Use GET or POST /api/evolve.' });
      return;
    }

    void (async () => {
      try {
        const body = (await readJsonBody(req)) as {
          proposals?: EvolutionProposal[];
          recentDialogue?: ConversationTurn[];
          streamTimeline?: string[];
          yukiConnected?: boolean;
          yukiName?: string;
        };

        const evoDir = join(projectRoot, 'evolution');
        mkdirSync(evoDir, { recursive: true });

        const logPath = join(evoDir, 'UPGRADE_LOG.json');
        let existing: { updatedAt?: string; proposals: EvolutionProposal[] } = { proposals: [] };
        if (existsSync(logPath)) {
          try {
            existing = JSON.parse(readFileSync(logPath, 'utf8')) as typeof existing;
          } catch {
            existing = { proposals: [] };
          }
        }

        const incoming = Array.isArray(body.proposals) ? body.proposals : [];
        const merged = [...existing.proposals];
        for (const p of incoming) {
          if (!merged.some((e) => e.title.toLowerCase() === p.title.toLowerCase())) {
            merged.push(p);
          }
        }

        const updatedLog = {
          updatedAt: new Date().toISOString(),
          yukiConnected: Boolean(body.yukiConnected),
          yukiName: body.yukiName || 'Yuki',
          proposals: merged.slice(-50),
        };
        writeFileSync(logPath, JSON.stringify(updatedLog, null, 2), 'utf8');

        // Also write a crisp human & Antigravity-readable Markdown digest
        const digestLines: string[] = [
          '# Animate AI-to-AI Evolution Digest (For Antigravity)',
          `Last updated: ${updatedLog.updatedAt}`,
          `Active AIs: ${body.yukiConnected ? `2 AIs — Zohar (Animate) ↔ ${body.yukiName || 'Yuki'} (MCP)` : '1 AI — Zohar (Animate)'}`,
          '',
          '## Upgrade Proposals Extracted from AI Conversations',
          ...updatedLog.proposals
            .slice(-20)
            .map(
              (p) =>
                `- [${p.category}${p.appliedLive ? ' · applied live' : ' · code upgrade'}] **${p.title}** — ${p.detail}`,
            ),
          '',
          '## Recent Live Stream Timeline',
          ...(body.streamTimeline ?? []).slice(-8).map((s) => `- ${s}`),
          '',
          '## Recent Conversation Excerpt',
          ...(body.recentDialogue ?? []).slice(-16).map((t) => {
            const name =
              t.role === 'yuki_mcp'
                ? `${t.speakerName || 'Yuki'} (MCP)`
                : t.role === 'zohar'
                  ? 'Zohar'
                  : t.role === 'user'
                    ? 'User'
                    : 'System';
            return `- **${name}**: ${t.content}`;
          }),
        ];

        writeFileSync(join(evoDir, 'CONVERSATION_DIGEST.md'), digestLines.join('\n') + '\n', 'utf8');
        sendJson(res, 200, { saved: true, totalProposals: updatedLog.proposals.length });
      } catch (err) {
        console.error('[Animate /api/evolve]', err);
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Failed to save evolution log.',
        });
      }
    })().catch(next);
  });
}

export function animateServerPlugin(): Plugin {
  let mode = 'development';
  let envDir = process.cwd();

  return {
    name: 'animate-v4-api',
    configResolved(config) {
      mode = config.mode;
      envDir = config.envDir || process.cwd();
    },
    configureServer(server) {
      attachRoutes(server.middlewares, () => loadEnv(mode, envDir, ''), envDir);
    },
    configurePreviewServer(server) {
      attachRoutes(server.middlewares, () => loadEnv(mode, envDir, ''), envDir);
    },
  };
}
