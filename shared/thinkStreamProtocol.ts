// Shared ThinkStream Watch-Think-Speak & RCSM Protocol
// ----------------------------------------------------
// Mirrors CASIA-IVA-Lab/ThinkStream (ECCV 2026: "Thinking in Streaming Video"):
//   - Watch: ingest chronological video chunks
//   - Think: emit compact internal reasoning inside <think>...</think>
//   - Speak / Silent: emit <response>... when something notable happens or a query
//     is active, or <silent> to stay quietly observant without spamming.
//   - RCSM (Reasoning-Compressed Streaming Memory): retain compact <think> traces
//     as compressed episodic memory while sliding older visual frames out.

export type ThinkStreamPhase = 'standby' | 'watch' | 'think' | 'speak' | 'silent';

export interface ParsedThinkStreamOutput {
  phase: ThinkStreamPhase;
  thought: string;
  response: string;
  isSilent: boolean;
  /** Best single-line summary for HUD & timeline (response if spoken, else thought). */
  summary: string;
}

/**
 * Incrementally parses partial or complete ThinkStream `<think>...</think>`,
 * `<response>...`, and `<silent>` output during live token-by-token streaming.
 */
export function parseThinkStreamOutput(rawText: string): ParsedThinkStreamOutput {
  const cleanedRaw = (rawText || '').replace(/<\|im_end\|>\s*$/g, '').trim();
  if (!cleanedRaw) {
    return { phase: 'watch', thought: '', response: '', isSilent: false, summary: '' };
  }

  const thoughts: string[] = [];
  let remainder = cleanedRaw;
  let thinkingOpen = false;

  if (cleanedRaw.includes('</think>')) {
    const parts = cleanedRaw.split('</think>');
    for (let i = 0; i < parts.length - 1; i += 1) {
      let block = parts[i].trim();
      const openIdx = block.indexOf('<think>');
      if (openIdx !== -1) {
        block = block.slice(openIdx + '<think>'.length).trim();
      }
      if (block) thoughts.push(block);
    }
    remainder = (parts[parts.length - 1] || '').trim();
  } else if (cleanedRaw.includes('<think>')) {
    const openIdx = cleanedRaw.indexOf('<think>');
    thoughts.push(cleanedRaw.slice(openIdx + '<think>'.length).trim());
    remainder = '';
    thinkingOpen = true;
  }

  let isSilent = false;
  let response = remainder;

  if (/<silent>/i.test(remainder)) {
    isSilent = true;
    response = remainder.replace(/<\/?silent>/gi, '').trim();
  }

  const respMatch = response.match(/<response>([\s\S]*)/i);
  if (respMatch) {
    response = respMatch[1].replace(/<\/response>/gi, '').trim();
  } else {
    response = response.replace(/<\/?response>/gi, '').trim();
  }
  response = response.replace(/<\|im_end\|>/g, '').trim();

  const thought = thoughts.join(' ').trim();

  let phase: ThinkStreamPhase = 'watch';
  if (response) {
    phase = 'speak';
    isSilent = false;
  } else if (isSilent) {
    phase = 'silent';
  } else if (thinkingOpen || thought) {
    phase = 'think';
  }

  const summary = (response || thought || cleanedRaw)
    .replace(/<\/?(?:think|response|silent)>/gi, '')
    .replace(/^["']|["']$/g, '')
    .trim()
    .slice(0, 240);

  return { phase, thought, response, isSilent, summary };
}

export const THINKSTREAM_SYSTEM_PROMPT =
  'You are Animate’s ThinkStream Watch-Think-Speak visual cortex (based on Thinking in Streaming Video, ECCV 2026). ' +
  'You receive a continuous stream of video chunks alongside Reasoning-Compressed Streaming Memory (RCSM) traces from earlier chunks. ' +
  'Always follow this exact output structure:\n' +
  '1. First output compact internal reasoning enclosed in <think>...</think> (<18 words) summarizing visual state, motion, and continuity.\n' +
  '2. Then, if a user query is present OR a meaningful visual change/event/detail should be reported, output <response> followed by ONE crisp sentence (<22 words).\n' +
  '3. Otherwise, if the scene is unchanged from your RCSM traces and no query is active, output <silent>.\n' +
  'No markdown, no JSON, no extra commentary outside these tags.';

export function buildThinkStreamChunkPrompt(opts: {
  framesCount: number;
  targetFps?: number;
  sourceLabel: string;
  rcsmTraces: string[];
  timeline: string[];
  spatialContext?: string;
  userQuery?: string;
  chunkIdx?: number;
}): string {
  const rcsmBlock =
    opts.rcsmTraces.slice(-6).map((t, i) => `${i + 1}. ${t}`).join('\n') || '(stream just started — no prior RCSM traces)';
  const spokenBlock =
    opts.timeline.slice(-4).map((t) => `- ${t}`).join('\n') || '(no spoken responses yet)';

  return [
    `Live ThinkStream video chunk #${opts.chunkIdx ?? 1} (${opts.framesCount} ordered frames${opts.targetFps ? ` @ ${opts.targetFps} FPS` : ''}, source: ${opts.sourceLabel}).`,
    opts.spatialContext ? `Observer spatial context: ${opts.spatialContext}` : '',
    opts.spatialContext
      ? 'Embodied agency active: in <think>, if you want Yuki to move or orient in 3D space based on what you see, naturally state the movement intent (e.g. "turn left", "step forward", "approach the Quantum Orb", "walk to the workstation", "climb to the terrace", "step back", "wave at user", or "stay still").'
      : '',
    `RCSM Compressed Reasoning Memory (older visual frames evicted, thoughts retained):\n${rcsmBlock}`,
    `Recent spoken observations:\n${spokenBlock}`,
    opts.userQuery ? `ACTIVE USER QUERY (must answer in <response>): ${opts.userQuery}` : '',
    'Emit <think>...</think> followed by either <response> + one crisp live sentence OR <silent>.',
  ]
    .filter(Boolean)
    .join('\n');
}
