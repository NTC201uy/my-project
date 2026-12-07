import { useEffect, useRef } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { EntityId } from '../../shared/types';
import type { StudioMessage } from '../state/storage';

interface TranscriptOverlayProps {
  open: boolean;
  onClose: () => void;
  messages: StudioMessage[];
  thinking: EntityId | 'visitor' | null;
  visitorName?: string;
  onQuickPrompt: (text: string) => void;
}

const QUICK_PROMPTS = [
  "I'm building something new—watch with me!",
  'Zohar, what should we upgrade first?',
  'Yuki, give me a pep talk',
];

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function TranscriptOverlay({
  open,
  onClose,
  messages,
  thinking,
  visitorName,
  onQuickPrompt,
}: TranscriptOverlayProps) {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, thinking, open]);

  if (!open) return null;

  const userCount = messages.filter((m) => m.role === 'user').length;

  return (
    <aside className="pointer-events-auto fixed right-3 bottom-32 left-3 z-20 flex max-h-[52dvh] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0b0d1f]/80 shadow-2xl backdrop-blur-xl sm:right-4 sm:bottom-28 sm:left-auto sm:w-[390px] sm:max-h-[calc(100dvh-11rem)]">
      <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-fuchsia-400" />
          <span className="text-xs font-semibold tracking-wide text-white/90">
            LIVE TRANSCRIPT · YUKI & ZOHAR
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Hide transcript"
          className="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
        {messages.map((msg) => {
          if (msg.role === 'system') {
            return (
              <div
                key={msg.id}
                className="mx-auto w-fit rounded-full border border-sky-400/25 bg-sky-500/10 px-3 py-1 text-[11px] text-sky-200"
              >
                {msg.content}
              </div>
            );
          }

          const isUser = msg.role === 'user';
          const isZohar = msg.role === 'zohar';
          const isVisitor = msg.role === 'visitor';

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
            >
              <span className="mb-1 px-1 text-[10px] font-medium text-slate-400">
                {isUser
                  ? 'Me'
                  : isVisitor
                    ? `${msg.speakerName || visitorName || 'External AI'} (MCP)`
                    : isZohar
                      ? 'Zohar'
                      : 'Yuki'}{' '}
                · {formatTime(msg.createdAt)}
                {msg.live && <span className="ml-1 text-rose-300">· live</span>}
                {msg.dialogue && <span className="ml-1 text-sky-300">· AI↔AI</span>}
                {msg.provider && msg.provider !== 'offline' && (
                  <span className="ml-1 font-mono text-[9px] text-slate-500">[{msg.provider}]</span>
                )}
                {msg.unprompted && <span className="ml-1 text-fuchsia-300">· spoke first</span>}
              </span>
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap ${
                  isUser
                    ? 'rounded-br-sm bg-indigo-600/90 text-white'
                    : isVisitor
                      ? 'rounded-bl-sm border border-emerald-400/35 bg-emerald-950/75 text-emerald-100'
                      : isZohar
                        ? 'rounded-bl-sm border border-sky-400/30 bg-sky-950/75 text-sky-100'
                        : 'rounded-bl-sm border border-fuchsia-400/25 bg-white/10 text-slate-100'
                }`}
              >
                {msg.content}
              </div>
            </div>
          );
        })}

        {thinking && (
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span
              className={
                thinking === 'visitor'
                  ? 'text-emerald-300'
                  : thinking === 'zohar'
                    ? 'text-sky-300'
                    : 'text-fuchsia-300'
              }
            >
              {thinking === 'visitor'
                ? visitorName || 'External MCP AI'
                : thinking === 'zohar'
                  ? 'Zohar'
                  : 'Yuki'}
            </span>
            <div className="flex gap-1">
              <span className="studio-dot h-1.5 w-1.5 rounded-full bg-current" />
              <span className="studio-dot h-1.5 w-1.5 rounded-full bg-current" />
              <span className="studio-dot h-1.5 w-1.5 rounded-full bg-current" />
            </div>
          </div>
        )}

        {userCount === 0 && !thinking && messages.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onQuickPrompt(prompt)}
                className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-slate-200 transition hover:border-fuchsia-400/50 hover:bg-fuchsia-500/15"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <div ref={endRef} />
      </div>
    </aside>
  );
}
