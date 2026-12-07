// Self-Evolution & Antigravity Sync Engine:
// Syncs extracted Zohar <-> Yuki (MCP) upgrade proposals and conversation digests
// to the local repo (/api/evolve -> evolution/UPGRADE_LOG.json + CONVERSATION_DIGEST.md)
// so Antigravity can read their actual exchanges and evolve the codebase itself!

import type { ConversationTurn, EvolutionProposal } from '../../shared/types';

export async function persistEvolutionToAntigravity(payload: {
  proposals: EvolutionProposal[];
  recentDialogue: ConversationTurn[];
  streamTimeline: string[];
  yukiConnected: boolean;
  yukiName?: string;
}): Promise<boolean> {
  try {
    const res = await fetch('/api/evolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false; // Static preview host without backend
  }
}

export function buildAntigravityBrief(
  proposals: EvolutionProposal[],
  dialogue: ConversationTurn[],
): string {
  const lines: string[] = [
    '# Animate Evolution Brief (for Antigravity)',
    `Generated: ${new Date().toISOString()}`,
    '',
    '## Extracted Upgrade Proposals (from Zohar ↔ Yuki MCP dialogue)',
  ];

  if (proposals.length === 0) {
    lines.push('- No proposals extracted yet.');
  } else {
    for (const p of proposals.slice(-12)) {
      lines.push(
        `- [${p.category}${p.appliedLive ? ' · applied live' : ' · needs code upgrade'}] **${p.title}**: ${p.detail}`,
      );
    }
  }

  lines.push('', '## Recent Zohar ↔ Yuki Conversation');
  for (const t of dialogue.slice(-12)) {
    const who =
      t.role === 'yuki_mcp'
        ? `${t.speakerName || 'Yuki'} (MCP)`
        : t.role === 'zohar'
          ? 'Zohar'
          : t.role === 'user'
            ? 'User'
            : 'System';
    lines.push(`- **${who}**: ${t.content}`);
  }

  return lines.join('\n');
}
