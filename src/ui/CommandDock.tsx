import { useState, type FormEvent } from 'react';
import {
  Camera,
  CameraOff,
  Eye,
  EyeOff,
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
import type { LiveState } from '../vision/liveVoiceSession';
import type { VisionSource } from '../vision/streamingVlmEngine';

export default function CommandDock({
  liveState,
  visionSource,
  yukiEyesOn,
  micOn,
  yukiConnected,
  twoAiActive,
  busy,
  onGoLive,
  onEndLive,
  onTwoAiTalk,
  onToggleCamera,
  onFlipCamera,
  onToggleScreen,
  onToggleYukiEyes,
  onToggleMic,
  onSend,
}: {
  liveState: LiveState;
  visionSource: VisionSource;
  yukiEyesOn: boolean;
  micOn: boolean;
  yukiConnected: boolean;
  twoAiActive: boolean;
  busy: boolean;
  onGoLive: () => void;
  onEndLive: () => void;
  onTwoAiTalk: () => void;
  onToggleCamera: () => void;
  onFlipCamera: () => void;
  onToggleScreen: () => void;
  onToggleYukiEyes: () => void;
  onToggleMic: () => void;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const isLive = liveState === 'live';

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || (busy && !isLive)) return;
    onSend(text);
    setText('');
  }

  return (
    <div className="pointer-events-auto fixed right-0 bottom-0 left-0 z-30 flex justify-center p-3 sm:p-4">
      <div className="flex w-full max-w-3xl flex-col gap-2 rounded-2xl border border-white/12 bg-[#090b1c]/88 p-2.5 shadow-2xl backdrop-blur-xl sm:flex-row sm:items-center">
        <div className="flex items-center justify-between gap-1.5 sm:justify-start">
          {isLive ? (
            <button
              type="button"
              onClick={onEndLive}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-500"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              End Live
            </button>
          ) : (
            <button
              type="button"
              onClick={onGoLive}
              disabled={liveState === 'connecting'}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-lg shadow-sky-600/20 hover:from-sky-500 hover:to-indigo-500 disabled:opacity-60"
            >
              <Radio className={`h-3.5 w-3.5 ${liveState === 'connecting' ? 'animate-spin' : ''}`} />
              {liveState === 'connecting' ? 'Linking…' : 'Go Live'}
            </button>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onTwoAiTalk}
              title={
                yukiConnected
                  ? 'Have Zohar & Yuki (MCP) talk directly and evolve each other'
                  : 'Connect Yuki via MCP in Settings for real 2-AI dialogue'
              }
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                twoAiActive
                  ? 'border-emerald-400/70 bg-emerald-500/25 text-emerald-100'
                  : yukiConnected
                    ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                    : 'border-white/10 bg-white/5 text-slate-400 hover:border-fuchsia-400/40 hover:text-fuchsia-200'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>{twoAiActive ? 'Stop 2-AI' : yukiConnected ? '2-AI Talk' : 'Summon Yuki'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleCamera}
              aria-label="Toggle camera"
              className={`rounded-xl border p-2 transition ${
                visionSource === 'camera'
                  ? 'border-sky-400/60 bg-sky-500/25 text-sky-200'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
              }`}
            >
              {visionSource === 'camera' ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
            </button>

            {visionSource === 'camera' && (
              <button
                type="button"
                onClick={onFlipCamera}
                aria-label="Flip camera"
                className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300 hover:bg-white/10"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleScreen}
              aria-label="Toggle screen share"
              className={`rounded-xl border p-2 transition ${
                visionSource === 'screen'
                  ? 'border-sky-400/60 bg-sky-500/25 text-sky-200'
                  : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
              }`}
            >
              {visionSource === 'screen' ? <Monitor className="h-4 w-4" /> : <MonitorOff className="h-4 w-4" />}
            </button>

            {yukiConnected && (
              <button
                type="button"
                onClick={onToggleYukiEyes}
                aria-label="Toggle Yuki 3D Eyes POV"
                title="Stream Yuki's own 3D First-Person Eyes into the Streaming VLM"
                className={`rounded-xl border p-2 transition ${
                  yukiEyesOn
                    ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-200'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {yukiEyesOn ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
            )}

            {isLive && (
              <button
                type="button"
                onClick={onToggleMic}
                aria-label="Toggle microphone"
                className={`rounded-xl border p-2 ${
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

        <form onSubmit={submit} className="flex flex-1 items-center gap-1.5">
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              yukiConnected
                ? 'Talk to Zohar or Yuki (MCP)…'
                : 'Talk to Zohar (AI #1) — connect Yuki MCP in Settings for 2 AIs…'
            }
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-sm text-white placeholder:text-slate-400 focus:border-sky-400/50 focus:bg-white/10 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!text.trim() || (busy && !isLive)}
            className="inline-flex items-center gap-1 rounded-xl bg-white/12 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}
