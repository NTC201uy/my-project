import { Activity, Eye } from 'lucide-react';
import type { VisionTelemetry } from '../vision/streamingVlmEngine';

export default function VisionTelemetryBar({
  vision,
  onReactNow,
  busy,
}: {
  vision: VisionTelemetry;
  onReactNow: () => void;
  busy: boolean;
}) {
  if (vision.source === 'none') return null;

  const eventCol =
    vision.eventType === 'scene_cut'
      ? 'text-rose-300'
      : vision.eventType === 'motion_burst'
        ? 'text-amber-300'
        : 'text-emerald-300';

  return (
    <div className="pointer-events-auto fixed top-24 left-1/2 z-20 flex w-[92vw] max-w-xl -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-sky-400/30 bg-[#070b1a]/88 px-3.5 py-2 text-xs shadow-2xl backdrop-blur-xl">
      <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px]">
        <Activity className={`h-3.5 w-3.5 ${eventCol}`} />
        <span className="font-semibold text-sky-200">{vision.actualFps} FPS</span>
        <span className="text-slate-500">({vision.bufferDepth}f)</span>
      </div>

      {/* Live Optical Motion Delta Meter */}
      <div className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-white/10">
        <div
          className={`h-full transition-all duration-150 ${
            vision.eventType === 'scene_cut' ? 'bg-rose-400' : 'bg-sky-400'
          }`}
          style={{ width: `${Math.max(8, Math.round(vision.motionScore * 100))}%` }}
        />
      </div>

      <p className="min-w-0 flex-1 truncate text-[11px] text-slate-200" title={vision.currentUnderstanding}>
        {vision.currentUnderstanding}
      </p>

      <button
        type="button"
        disabled={busy}
        onClick={onReactNow}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-sky-500/25 px-2.5 py-1 text-[11px] font-semibold text-sky-100 ring-1 ring-sky-400/40 hover:bg-sky-500/35 disabled:opacity-50"
      >
        <Eye className="h-3 w-3" />
        Perceive
      </button>
    </div>
  );
}
