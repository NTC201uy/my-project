import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI } from '@google/genai';
import {
  buildThinkStreamChunkPrompt,
  parseThinkStreamOutput,
  THINKSTREAM_SYSTEM_PROMPT,
} from '../shared/thinkStreamProtocol.js';
import { DEFAULT_TEXT_MODEL } from '../shared/zoharPersona.js';

interface ApiRequest extends IncomingMessage {
  body?: unknown;
}

interface VlmStreamRequest {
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
}

function setCors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  setCors(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function writeSse(res: ServerResponse, event: Record<string, unknown>): void {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

function buildStreamingPrompt(framesCount: number, timeline: string[], sourceLabel: string, yukiContext?: string): string {
  const recent = timeline.slice(-5).map((t) => `- ${t}`).join('\n') || '(stream just started)';
  return [
    `Live continuous video feed (${framesCount} chronological frames from an 8 FPS ring buffer, source: ${sourceLabel}).`,
    yukiContext ? `Observer spatial context: ${yukiContext}` : '',
    `Previous observations:\n${recent}`,
    'In ONE vivid, ultra-concise real-time sentence (<22 words), describe what is actively happening, moving, or visible right now across these frames. Focus on motion, objects, people, screen content, or changes. No preamble, no markdown.',
  ]
    .filter(Boolean)
    .join('\n');
}

export default async function handler(req: ApiRequest, res: ServerResponse): Promise<void> {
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

  let body: VlmStreamRequest;
  try {
    if (req.body && typeof req.body === 'object') {
      body = req.body as VlmStreamRequest;
    } else if (typeof req.body === 'string' && req.body.trim()) {
      body = JSON.parse(req.body) as VlmStreamRequest;
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? (JSON.parse(raw) as VlmStreamRequest) : {};
    }
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON body.' });
    return;
  }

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
    : buildStreamingPrompt(frames.length, timeline, sourceLabel, body.yukiContext);
  const systemPrompt = thinkStreamMode
    ? THINKSTREAM_SYSTEM_PROMPT
    : 'You are a real-time StreamingVLM perception engine. Output one crisp, grounded, live sentence describing the temporal action across the video frames.';
  const maxTokens = thinkStreamMode ? 130 : 90;

  // Open SSE stream
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');

  const t0 = Date.now();
  try {
    // Mode 1: OpenAI-compatible Streaming VLM (MIT StreamingVLM, vLLM Qwen2.5-VL/Qwen3-VL, OpenRouter, Groq, Ollama)
    if (body.provider === 'openai_compat' && body.endpointUrl && /^https?:\/\//i.test(body.endpointUrl)) {
      const endpoint = body.endpointUrl.trim();
      const model = body.model?.trim() || 'Qwen/Qwen2.5-VL-7B-Instruct';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const apiKey = (body.apiKey || process.env.VLM_API_KEY || '').trim();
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
        writeSse(res, { type: 'error', error: `Upstream VLM HTTP ${upstream.status}: ${errText.slice(0, 180)}` });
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
                writeSse(res, {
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
                writeSse(res, { type: 'delta', text: delta, full });
              }
            }
          } catch {
            // ignore non-JSON SSE chunks
          }
        }
      }

      const finalParsed = thinkStreamMode ? parseThinkStreamOutput(full) : null;
      writeSse(res, {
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

    // Mode 2: Native Gemini Streaming Multimodal VLM
    const geminiKey = (body.apiKey || process.env.GEMINI_API_KEY || '').trim();
    if (!geminiKey) {
      writeSse(res, {
        type: 'error',
        error: 'No Streaming VLM API key configured. Add a Gemini key or OpenAI-compatible VLM endpoint in Settings -> 8 FPS VLM.',
      });
      res.end();
      return;
    }

    const model = body.model?.trim() || process.env.GEMINI_MODEL || DEFAULT_TEXT_MODEL;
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
          writeSse(res, {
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
          writeSse(res, { type: 'delta', text: delta, full });
        }
      }
    }

    const finalParsed = thinkStreamMode ? parseThinkStreamOutput(full) : null;
    writeSse(res, {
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
    writeSse(res, {
      type: 'error',
      error: err instanceof Error ? err.message : 'Streaming VLM inference failed.',
    });
    res.end();
  }
}
