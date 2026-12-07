import { useState } from 'react';
import { Check, Copy, Sparkles, Trash2, X } from 'lucide-react';
import type { ConversationTurn, EvolutionProposal } from '../../shared/types';
import { buildAntigravityBrief } from '../evolution/evolutionEngine';

export default function EvolutionDrawer({
  open,
  onClose,
  proposals,
  onClear,
  onRunNow,
  messages,
}: {
  open: boolean;
  onClose: () => void;
  proposals: EvolutionProposal[];
  onClear: () => void;
  onRunNow: () => void;
  messages: ConversationTurn[];
}) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  async function copyForAntigravity() {
    const brief = buildAntigravityBrief(proposals, messages);
    await navigator.clipboard.writeText(brief);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#090b1c] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">Self-Evolution & Antigravity Bridge</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-white/10 px-5 py-3 text-xs leading-relaxed text-slate-400">
          Whenever <span className="text-sky-300">Zohar</span> and <span className="text-emerald-300">Yuki (MCP)</span> talk, Animate automatically extracts upgrade insights, applies live runtime improvements immediately, and writes <code className="text-slate-200">evolution/CONVERSATION_DIGEST.md</code> for Antigravity.
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onRunNow}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-400/40 hover:bg-emerald-500/30"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Analyze &amp; Evolve Now
            </button>
            <button
              type="button"
              onClick={() => void copyForAntigravity()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied for Antigravity!' : 'Copy Brief for Antigravity'}
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
          {proposals.length === 0 ? (
            <p className="text-xs text-slate-500">
              No upgrades extracted yet. Connect Yuki via MCP and run 2-AI dialogue—or chat with Zohar—and extracted upgrades will appear here.
            </p>
          ) : (
            [...proposals].reverse().map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-white/10 bg-white/5 p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{p.title}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      p.appliedLive
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-200'
                    }`}
                  >
                    {p.appliedLive ? 'Applied Live' : 'For Antigravity'}
                  </span>
                </div>
                <p className="mt-1 text-slate-300">{p.detail}</p>
                <p className="mt-1.5 font-mono text-[10px] text-slate-500">
                  {p.category} · {p.source}
                </p>
              </div>
            ))
          )}
        </div>

        {proposals.length > 0 && (
          <div className="border-t border-white/10 px-5 py-3">
            <button
              type="button"
              onClick={onClear}
              className="inline-flex items-center gap-1.5 text-xs text-rose-300 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Evolution Log
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
