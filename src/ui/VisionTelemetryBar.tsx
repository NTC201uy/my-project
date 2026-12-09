import { useEffect, useRef } from 'react';
import { Activity, BrainCircuit, Eye, Navigation, RotateCcw, Sparkles } from 'lucide-react';
import type { VisionTelemetry } from '../vision/streamingVlmEngine';
import type { ThinkStreamMotorDecision } from '../world/yukiVisionAndAgency';

export default function VisionTelemetryBar({
  vision,
  yukiEyeCanvas,
  yukiName,
  yukiConnected,
  lastThinkMotor,
  onReactNow,
  onYukiLookNow,
  onResetThinkStream,
  busy,
}: {
  vision: VisionTelemetry;
  yukiEyeCanvas: HTMLCanvasElement | null;
  yukiName: string;
  yukiConnected: boolean;
  lastThinkMotor?: ThinkStreamMotorDecision | null;
  onReactNow: () => void;
  onYukiLookNow: () => void;
  onResetThinkStream?: () => void;
  busy: boolean;
}) {
  const pipRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!yukiEyeCanvas || !pipRef.current) return;
    let raf = 0;
    let last = 0;
    const target = pipRef.current;
    const ctx = target.getContext('2d');
    const draw = (ts: number) => {
      raf = requestAnimationFrame(draw);
      if (ts - last < 160 || !ctx) return;
      last = ts;
      if (yukiEyeCanvas.width > 0 && yukiEyeCanvas.height > 0) {
        ctx.drawImage(yukiEyeCanvas, 0, 0, target.width, target.height);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [yukiEyeCanvas]);

  if (vision.source === 'none' && !yukiEyeCanvas) return null;

  const eventCol =
    vision.eventType === 'scene_cut'
      ? 'text-rose-300'
      : vision.eventType === 'motion_burst'
        ? 'text-amber-300'
        : 'text-emerald-300';

  const sourceTag =
    vision.source === 'yuki_eyes'
      ? `${yukiName.toUpperCase()} POV`
      : vision.source === 'screen'
        ? 'SCREEN'
        : 'CAM';

  const phaseMeta =
    vision.thinkPhase === 'think'
      ? { label: 'THINK', cls: 'bg-fuchsia-500/25 text-fuchsia-200 ring-1 ring-fuchsia-400/45' }
      : vision.thinkPhase === 'speak'
        ? { label: 'SPEAK', cls: 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/45' }
        : vision.thinkPhase === 'silent'
          ? { label: 'SILENT', cls: 'bg-slate-500/25 text-slate-300 ring-1 ring-white/15' }
          : { label: 'WATCH', cls: 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35' };

  return (
    <>
      {vision.source !== 'none' && (
        <div className="pointer-events-auto fixed top-24 left-1/2 z-20 flex w-[94vw] max-w-2xl -translate-x-1/2 items-center gap-2 rounded-2xl border border-sky-400/30 bg-[#070b1a]/90 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl">
          <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
            <Activity className={`h-3.5 w-3.5 ${vision.isStreamingTokens ? 'animate-pulse text-emerald-300' : eventCol}`} />
            <span className="rounded bg-white/10 px-1.5 py-0.5 font-semibold text-emerald-200">{sourceTag}</span>
            {vision.thinkStreamActive && (
              <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold ${phaseMeta.cls}`}>
                <BrainCircuit className="h-2.5 w-2.5" />
                {phaseMeta.label}
              </span>
            )}
            <span className="font-semibold text-sky-200">{vision.actualFps} FPS</span>
            {vision.latencyMs > 0 && <span className="hidden text-slate-400 sm:inline">{vision.latencyMs}ms</span>}
          </div>

          {/* Live Optical Motion Delta Meter */}
          <div className="hidden h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-white/10 sm:block">
            <div
              className={`h-full transition-all duration-150 ${
                vision.eventType === 'scene_cut' ? 'bg-rose-400' : 'bg-sky-400'
              }`}
              style={{ width: `${Math.max(8, Math.round(vision.motionScore * 100))}%` }}
            />
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-[11px] text-slate-100" title={vision.currentUnderstanding}>
              {vision.isStreamingTokens && <span className="mr-1 inline-block h-1.5 w-1.5 animate-ping rounded-full bg-emerald-400" />}
              {vision.currentUnderstanding}
            </p>
            {vision.thinkStreamActive && vision.currentThought && (
              <p className="truncate text-[10px] text-fuchsia-300/90" title={`ThinkStream <think>: ${vision.currentThought}`}>
                &lt;think&gt; {vision.currentThought}
              </p>
            )}
            <p className="truncate font-mono text-[9px] text-slate-400">
              {vision.activeBackend} · buf {vision.bufferDepth}f
              {vision.thinkStreamActive ? ` · RCSM ${vision.rcsmCount}${vision.kvCacheTokens > 0 ? ` · KV ${vision.kvCacheTokens}t (${vision.windowUsed}/${vision.windowMax}w)` : ''}` : ''}
              {yukiConnected && lastThinkMotor?.executed && (
                <span className="ml-1.5 inline-flex items-center gap-0.5 text-emerald-300">
                  <Navigation className="inline h-2.5 w-2.5" />
                  {lastThinkMotor.summary}
                </span>
              )}
            </p>
          </div>

          {vision.thinkStreamActive && vision.rcsmCount > 0 && onResetThinkStream && (
            <button
              type="button"
              onClick={onResetThinkStream}
              title="Reset ThinkStream RCSM reasoning memory & GPU KV cache"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}

          {yukiConnected && (
            <button
              type="button"
              disabled={busy}
              onClick={onYukiLookNow}
              title={`Ask ${yukiName} to react to what she sees & move on her own`}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/25 px-2 py-1 text-[11px] font-semibold text-emerald-100 ring-1 ring-emerald-400/40 hover:bg-emerald-500/35 disabled:opacity-50"
            >
              <Sparkles className="h-3 w-3" />
              <span className="hidden sm:inline">{yukiName} See</span>
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={onReactNow}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-sky-500/25 px-2 py-1 text-[11px] font-semibold text-sky-100 ring-1 ring-sky-400/40 hover:bg-sky-500/35 disabled:opacity-50"
          >
            <Eye className="h-3 w-3" />
            <span className="hidden sm:inline">Perceive</span>
          </button>
        </div>
      )}

      {/* Floating Picture-in-Picture: Live 3D First-Person Feed from Yuki's Eyes */}
      {yukiEyeCanvas && yukiConnected && (
        <div className="pointer-events-auto fixed right-3 bottom-48 z-20 overflow-hidden rounded-2xl border border-emerald-400/40 bg-[#060916]/90 shadow-2xl backdrop-blur-md sm:right-5 sm:bottom-44">
          <div className="flex items-center justify-between gap-2 border-b border-white/10 px-2.5 py-1 text-[10px]">
            <span className="flex items-center gap-1 font-semibold text-emerald-200">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              {yukiName}&apos;s Eyes (3D POV)
            </span>
            <span className="font-mono text-[9px] text-slate-400">LIVE</span>
          </div>
          <canvas ref={pipRef} width={176} height={99} className="block h-[99px] w-[176px] object-cover" />
        </div>
      )}
    </>
  );
}
