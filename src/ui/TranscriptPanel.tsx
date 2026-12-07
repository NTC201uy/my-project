import { useEffect, useRef } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { AnimateMessage } from '../state/useAnimateCore';

export default function TranscriptPanel({
  open,
  onClose,
  messages,
  thinking,
  yukiConnected,
  yukiName,
}: {
  open: boolean;
  onClose: () => void;
  messages: AnimateMessage[];
  thinking: 'zohar' | 'yuki_mcp' | null;
  yukiConnected: boolean;
  yukiName: string;
}) {
  const endRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, thinking, open]);

  if (!open) return null;

  return (
    <aside className="pointer-events-auto fixed right-3 bottom-32 left-3 z-20 flex max-h-[50dvh] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#090b1c]/85 shadow-2xl backdrop-blur-xl sm:right-4 sm:bottom-28 sm:left-auto sm:w-[400px] sm:max-h-[calc(100dvh-11rem)]">
      <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className={`h-3.5 w-3.5 ${yukiConnected ? 'text-emerald-400' : 'text-sky-400'}`} />
          <span className="text-xs font-semibold tracking-wide text-white">
            {yukiConnected ? `2 AIs · ZOHAR ↔ ${yukiName.toUpperCase()} (MCP)` : '1 AI ACTIVE · ZOHAR'}
          </span>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        {messages.map((m) => {
          if (m.role === 'system') {
            return (
              <div key={m.id} className="mx-auto w-fit rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-[11px] text-emerald-200">
                {m.content}
              </div>
            );
          }
          const isUser = m.role === 'user';
          const isYuki = m.role === 'yuki_mcp';
          return (
            <div key={m.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
              <span className="mb-1 px-1 text-[10px] font-medium text-slate-400">
                {isUser ? 'Me' : isYuki ? `${m.speakerName || yukiName} (AI #2 · MCP)` : 'Zohar (AI #1)'} ·{' '}
                {new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                {m.twoAi && <span className="ml-1 text-emerald-300">· 2-AI</span>}
                {m.provider && m.provider !== 'offline' && (
                  <span className="ml-1 font-mono text-[9px] text-slate-500">[{m.provider}]</span>
                )}
              </span>
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap ${
                  isUser
                    ? 'rounded-br-sm bg-indigo-600/90 text-white'
                    : isYuki
                      ? 'rounded-bl-sm border border-emerald-400/35 bg-emerald-950/75 text-emerald-100'
                      : 'rounded-bl-sm border border-sky-400/30 bg-sky-950/75 text-sky-100'
                }`}
              >
                {m.content}
              </div>
            </div>
          );
        })}

        {thinking && (
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className={thinking === 'yuki_mcp' ? 'text-emerald-300' : 'text-sky-300'}>
              {thinking === 'yuki_mcp' ? `${yukiName} (MCP)` : 'Zohar'}
            </span>
            <div className="flex gap-1">
              <span className="studio-dot h-1.5 w-1.5 rounded-full bg-current" />
              <span className="studio-dot h-1.5 w-1.5 rounded-full bg-current" />
              <span className="studio-dot h-1.5 w-1.5 rounded-full bg-current" />
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>
    </aside>
  );
}
