import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import { CHARACTERS } from '../../shared/characters';
import type { CharacterId } from '../../shared/types';
import type { Message } from '../lib/storage';

const STARTER_PROMPTS = [
  "I'm building something new today!",
  'Ezer, what should I focus on?',
  'Give me a quick pep talk',
];

function Avatar({ id, size = 'h-8 w-8' }: { id: CharacterId; size?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`flex ${size} shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white shadow-xs`}
      style={{ background: CHARACTERS[id].color }}
    >
      {CHARACTERS[id].name[0]}
    </div>
  );
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

interface ChatPanelProps {
  messages: Message[];
  thinking: CharacterId | null;
  error: string | null;
  onSend: (text: string) => void;
  onTyping: () => void;
}

export default function ChatPanel({ messages, thinking, error, onSend, onTyping }: ChatPanelProps) {
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const busy = thinking !== null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, thinking]);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!input.trim() || busy) return;
    onSend(input);
    setInput('');
    inputRef.current?.focus();
  }

  const userCount = messages.filter((m) => m.role === 'user').length;

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-xs lg:w-[420px] lg:flex-none">
      <div className="flex shrink-0 items-center justify-between border-b border-stone-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex -space-x-2">
            <Avatar id="yuki" size="h-6 w-6" />
            <Avatar id="ezer" size="h-6 w-6" />
          </div>
          <span className="text-sm font-medium text-stone-800">Yuki & Ezer</span>
        </div>
        <span className="text-xs text-stone-400">{messages.length} messages</span>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-3 py-4 sm:px-4">
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div key={msg.id} className={`flex items-end gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}>
              {!isUser && <Avatar id={msg.role as CharacterId} />}
              <div className={`flex max-w-[82%] flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                <span className="mb-1 px-1 text-[11px] font-medium text-stone-400">
                  {isUser ? 'Me' : CHARACTERS[msg.role as CharacterId].name} · {formatTime(msg.createdAt)}
                  {msg.unprompted && <span className="ml-1 text-violet-500">· spoke first</span>}
                </span>
                <div
                  className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? 'rounded-br-md bg-indigo-600 text-white'
                      : msg.role === 'ezer'
                        ? 'rounded-bl-md border border-teal-200/80 bg-teal-50 text-teal-950'
                        : 'rounded-bl-md border border-violet-200/70 bg-violet-50 text-stone-800'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            </div>
          );
        })}

        {thinking && (
          <div className="flex items-end gap-2">
            <Avatar id={thinking} />
            <div className="rounded-2xl rounded-bl-md border border-stone-200/80 bg-stone-50 px-4 py-3">
              <div className="flex items-center gap-1.5" aria-label={`${CHARACTERS[thinking].name} is typing`}>
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-stone-400" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-stone-400" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-stone-400" />
              </div>
            </div>
          </div>
        )}

        {userCount === 0 && !busy && messages.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1 pl-10">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onSend(prompt)}
                className="rounded-full border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-600 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="shrink-0 border-t border-stone-100 bg-stone-50/70 p-3">
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              onTyping();
            }}
            placeholder="Talk to Yuki (or say Ezer)..."
            className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Send
            <Send className="h-4 w-4" />
          </button>
        </div>
      </form>
    </section>
  );
}
