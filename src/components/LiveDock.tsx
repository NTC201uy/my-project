import { useState, type FormEvent } from 'react';
import {
  Camera,
  CameraOff,
  Eye,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Radio,
  RefreshCw,
  Send,
  Square,
  Users,
} from 'lucide-react';
import type { LiveConnectionState } from '../live/liveSession';
import type { VisionSource } from '../live/videoPipeline';

interface LiveDockProps {
  liveState: LiveConnectionState;
  visionSource: VisionSource;
  micOn: boolean;
  aiDialogueActive: boolean;
  busy: boolean;
  onGoLive: () => void;
  onEndLive: () => void;
  onToggleAiDialogue: () => void;
  onReactStream: () => void;
  onToggleCamera: () => void;
  onFlipCamera: () => void;
  onToggleScreen: () => void;
  onToggleMic: () => void;
  onSend: (text: string) => void;
  onTyping: () => void;
}

export default function LiveDock({
  liveState,
  visionSource,
  micOn,
  aiDialogueActive,
  busy,
  onGoLive,
  onEndLive,
  onToggleAiDialogue,
  onReactStream,
  onToggleCamera,
  onFlipCamera,
  onToggleScreen,
  onToggleMic,
  onSend,
  onTyping,
}: LiveDockProps) {
  const [text, setText] = useState('');
  const isLive = liveState === 'live';
  const isConnecting = liveState === 'connecting';

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!text.trim() || (busy && !isLive)) return;
    onSend(text);
    setText('');
  }

  return (
    <div className="pointer-events-auto fixed right-0 bottom-0 left-0 z-30 flex justify-center p-3 sm:p-4">
      <div className="flex w-full max-w-3xl flex-col gap-2 rounded-2xl border border-white/12 bg-[#0b0d1f]/85 p-2.5 shadow-2xl backdrop-blur-xl sm:flex-row sm:items-center">
        {/* Live Video & Voice Controls */}
        <div className="flex items-center justify-between gap-1.5 sm:justify-start">
          {isLive ? (
            <button
              type="button"
              onClick={onEndLive}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg shadow-rose-600/30 transition hover:bg-rose-500"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              End Live
            </button>
          ) : (
            <button
              type="button"
              onClick={onGoLive}
              disabled={isConnecting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg shadow-fuchsia-600/25 transition hover:from-fuchsia-500 hover:to-indigo-500 disabled:opacity-60"
            >
              <Radio className={`h-3.5 w-3.5 ${isConnecting ? 'animate-spin' : ''}`} />
              {isConnecting ? 'Connecting…' : 'Go Live'}
            </button>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleAiDialogue}
              title={aiDialogueActive ? 'Stop Yuki & Zohar talking' : 'Have Yuki & Zohar talk to each other'}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                aiDialogueActive
                  ? 'border-fuchsia-400/60 bg-fuchsia-500/25 text-fuchsia-100 shadow-lg shadow-fuchsia-500/20'
                  : 'border-white/10 bg-white/5 text-slate-200 hover:border-sky-400/40 hover:bg-sky-500/15 hover:text-white'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>{aiDialogueActive ? 'Stop AI' : 'AI Talk'}</span>
            </button>

            {visionSource !== 'none' && (
              <button
                type="button"
                onClick={onReactStream}
                disabled={busy}
                title="Make both AIs react to what's on your live stream right now"
                className="inline-flex items-center gap-1 rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-2.5 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/35 disabled:opacity-50"
              >
                <Eye className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">React</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleCamera}
              title={visionSource === 'camera' ? 'Turn camera off' : 'Stream live camera'}
              aria-label={visionSource === 'camera' ? 'Turn camera off' : 'Stream live camera'}
              className={`rounded-xl border p-2 transition ${
                visionSource === 'camera'
                  ? 'border-sky-400/50 bg-sky-500/25 text-sky-200'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {visionSource === 'camera' ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
            </button>

            {visionSource === 'camera' && (
              <button
                type="button"
                onClick={onFlipCamera}
                title="Switch front/back camera"
                aria-label="Switch front/back camera"
                className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleScreen}
              title={visionSource === 'screen' ? 'Stop screen share' : 'Stream screen live'}
              aria-label={visionSource === 'screen' ? 'Stop screen share' : 'Stream screen live'}
              className={`rounded-xl border p-2 transition ${
                visionSource === 'screen'
                  ? 'border-sky-400/50 bg-sky-500/25 text-sky-200'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {visionSource === 'screen' ? <Monitor className="h-4 w-4" /> : <MonitorOff className="h-4 w-4" />}
            </button>

            {isLive && (
              <button
                type="button"
                onClick={onToggleMic}
                title={micOn ? 'Mute microphone' : 'Unmute microphone'}
                aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
                className={`rounded-xl border p-2 transition ${
                  micOn
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                    : 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                }`}
              >
                {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              </button>
            )}
          </div>
        </div>

        {/* Text Input (works in both Live & Text modes) */}
        <form onSubmit={handleSubmit} className="flex flex-1 items-center gap-1.5">
          <input
            type="text"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              onTyping();
            }}
            placeholder={
              isLive ? 'Type to Yuki (or just speak aloud)…' : 'Talk to Yuki or say Zohar…'
            }
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-sm text-white placeholder:text-slate-400 focus:border-fuchsia-400/50 focus:bg-white/10 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!text.trim() || (busy && !isLive)}
            aria-label="Send message"
            className="inline-flex items-center gap-1 rounded-xl bg-white/12 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
