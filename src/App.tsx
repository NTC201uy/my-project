import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Box, Plug, RotateCcw, Send, Sparkles } from 'lucide-react';
import { connectMCP } from './mcp';

interface Message {
  id: string;
  role: 'yuki' | 'user';
  content: string;
  timestamp: string;
}

interface ChatApiResponse {
  reply?: string;
  mode?: 'gemini' | 'placeholder';
  error?: string;
}

function formatTime(date = new Date()): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function createInitialMessages(): Message[] {
  return [
    {
      id: 'yuki-welcome',
      role: 'yuki',
      content:
        "Hey! I'm Yuki. So glad you're here—what are you working on or thinking about today?",
      timestamp: formatTime(),
    },
  ];
}

const STARTER_PROMPTS = [
  "I'm building something new today!",
  "Hey Yuki, how's it going?",
  'Give me a quick pep talk to get started',
];

function createStaticFallbackReply(text: string, historyCount: number): string {
  const lower = text.toLowerCase();
  if (/\b(hi|hey|hello|yo|sup|morning|evening)\b/.test(lower)) {
    return "Hey!! So good to see you! What's on your mind today—working on anything fun?";
  }
  if (/\b(build|building|making|creating|coding|app|project|feature|idea|new)\b/.test(lower)) {
    return "Ooh, I love that you're building something new! Tell me what you're tackling first—I'm rooting for you!";
  }
  if (/\b(stuck|hard|bug|error|broken|tired|stressed)\b/.test(lower)) {
    return "Ugh, I feel that—hit a snag like that and it can drain you fast. Want to walk me through what's giving you trouble?";
  }
  if (historyCount > 1) {
    const snippet = text.length > 55 ? `${text.slice(0, 52).trim()}...` : text.trim();
    return `I hear you on "${snippet}"—sounds like things are moving along! How are you feeling about it so far?`;
  }
  return "That sounds awesome! Tell me a little more about what you're up to—I'd love to hear where you're taking it next.";
}

export default function App() {
  const [messages, setMessages] = useState<Message[]>(createInitialMessages);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [chatMode, setChatMode] = useState<'gemini' | 'placeholder' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  async function sendMessage(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed || isSending) return;

    const userMessage: Message = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: formatTime(),
    };

    const historyPayload = messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    }));

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setErrorMessage(null);
    setIsSending(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: historyPayload,
        }),
      });

      const contentType = response.headers.get('content-type') ?? '';
      let replyText: string;

      if (
        response.status === 404 ||
        response.status === 405 ||
        !contentType.includes('application/json')
      ) {
        // Graceful fallback when previewed on a static-only host without /api/chat.
        replyText = createStaticFallbackReply(trimmed, historyPayload.length);
        setChatMode('placeholder');
      } else {
        const data = (await response.json()) as ChatApiResponse;
        if (!response.ok || !data.reply) {
          throw new Error(data.error || 'Yuki could not reply right now.');
        }
        replyText = data.reply;
        if (data.mode) {
          setChatMode(data.mode);
        }
      }

      const yukiReply: Message = {
        id: `yuki-${Date.now()}`,
        role: 'yuki',
        content: replyText,
        timestamp: formatTime(),
      };

      setMessages((prev) => [...prev, yukiReply]);

      // TODO (Later): Lip sync and voice will go here.
      // When Yuki replies, we will synthesize her voice audio (TTS) and stream
      // viseme / blendshape cues to the Yuki 3D Stage so her mouth moves in sync.
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : 'Something went wrong reaching /api/chat.';
      setErrorMessage(detail);
    } finally {
      setIsSending(false);
      inputRef.current?.focus();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(input);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage(input);
    }
  }

  function handleResetChat() {
    setMessages(createInitialMessages());
    setErrorMessage(null);
    inputRef.current?.focus();
  }

  return (
    <div className="flex h-dvh flex-col bg-[#f8f7f4] text-stone-900">
      {/* Top Bar */}
      <header className="shrink-0 border-b border-stone-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 text-white shadow-sm">
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight text-stone-900">
                  Animate
                </h1>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-500">
                  with Yuki
                </span>
              </div>
              <p className="text-xs text-stone-500">Your creative companion</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {chatMode && (
              <span
                className={`hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium sm:inline-flex ${
                  chatMode === 'gemini'
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                    : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    chatMode === 'gemini' ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {chatMode === 'gemini' ? 'Gemini live' : 'Placeholder mode'}
              </span>
            )}

            <button
              type="button"
              onClick={handleResetChat}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
              title="Start a fresh chat"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New chat</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-4 p-4 sm:p-6 lg:flex-row">
        {/* Left Sidebar: Yuki 3D Stage Placeholder */}
        <aside className="shrink-0 lg:flex lg:w-80 lg:flex-col">
          <div
            aria-label="Yuki 3D Stage"
            data-testid="yuki-3d-stage"
            className="flex flex-col justify-between rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs lg:flex-1 lg:p-5"
          >
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="relative flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 via-fuchsia-400 to-rose-400 text-sm font-semibold text-white shadow-xs">
                    Y
                    <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-400" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-stone-900">Yuki</h2>
                    <p className="text-xs text-stone-500">Yuki 3D Stage</p>
                  </div>
                </div>
                <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700">
                  Preview
                </span>
              </div>

              {/* Stage Canvas Placeholder */}
              {/* TODO (Later): Lip sync and voice animation hooks for Yuki's 3D avatar will connect inside this stage container. */}
              <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-stone-300/90 bg-gradient-to-b from-stone-50 to-violet-50/40 px-4 py-6 text-center lg:h-72 lg:py-8">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-violet-500 shadow-xs ring-1 ring-stone-200/80">
                  <Box className="h-6 w-6" />
                </div>
                <p className="text-sm font-semibold text-stone-800">Yuki 3D Stage</p>
                <p className="mt-1 text-xs text-stone-500">3D model coming soon</p>
              </div>
            </div>

            <div className="mt-4 hidden border-t border-stone-100 pt-4 lg:block">
              <p className="text-xs leading-relaxed text-stone-500">
                Warm, supportive best friend energy—here to chat, bounce ideas around, and cheer you on while you build.
              </p>
              <button
                type="button"
                onClick={connectMCP}
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-xs font-medium text-stone-600 transition hover:bg-stone-100 hover:text-stone-900"
              >
                <Plug className="h-3.5 w-3.5" />
                MCP placeholder
              </button>
            </div>
          </div>
        </aside>

        {/* Right Panel: Chat Window */}
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-xs">
          {/* Chat Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-stone-100 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span className="text-sm font-medium text-stone-800">Chat with Yuki</span>
            </div>
            <span className="text-xs text-stone-400">
              {messages.length} {messages.length === 1 ? 'message' : 'messages'}
            </span>
          </div>

          {/* Scrollable Messages List */}
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
            {messages.map((msg) => {
              const isYuki = msg.role === 'yuki';
              return (
                <div
                  key={msg.id}
                  className={`flex items-end gap-2.5 ${
                    isYuki ? 'justify-start' : 'justify-end'
                  }`}
                >
                  {isYuki && (
                    <div
                      aria-hidden="true"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 via-fuchsia-400 to-rose-400 text-xs font-semibold text-white shadow-xs"
                    >
                      Y
                    </div>
                  )}

                  <div
                    className={`flex max-w-[82%] flex-col sm:max-w-[72%] ${
                      isYuki ? 'items-start' : 'items-end'
                    }`}
                  >
                    <span className="mb-1 px-1 text-[11px] font-medium text-stone-400">
                      {isYuki ? 'Yuki' : 'Me'} · {msg.timestamp}
                    </span>
                    <div
                      className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                        isYuki
                          ? 'rounded-bl-md border border-stone-200/80 bg-stone-50 text-stone-800'
                          : 'rounded-br-md bg-indigo-600 text-white shadow-xs'
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="flex items-end justify-start gap-2.5">
                <div
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 via-fuchsia-400 to-rose-400 text-xs font-semibold text-white shadow-xs"
                >
                  Y
                </div>
                <div className="rounded-2xl rounded-bl-md border border-stone-200/80 bg-stone-50 px-4 py-3">
                  <div className="flex items-center gap-1.5" aria-label="Yuki is typing">
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-stone-400" />
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-stone-400" />
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-stone-400" />
                  </div>
                </div>
              </div>
            )}

            {messages.length === 1 && !isSending && (
              <div className="flex flex-wrap gap-2 pt-2 pl-10">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(prompt)}
                    className="rounded-full border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-medium text-stone-600 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700"
              >
                {errorMessage}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input Bar */}
          <form
            onSubmit={handleSubmit}
            className="shrink-0 border-t border-stone-100 bg-stone-50/70 p-3 sm:p-4"
          >
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Talk to Yuki..."
                disabled={isSending}
                className="flex-1 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 shadow-2xs transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isSending || !input.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>Send</span>
                <Send className="h-4 w-4" />
              </button>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}
