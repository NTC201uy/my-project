import { useState } from 'react';
import { Cpu, Gauge, Zap } from 'lucide-react';
import type { GpuMetrics, GpuQualityMode } from '../world/gpuTelemetry';

interface GpuHudProps {
  metrics: GpuMetrics;
  mode: GpuQualityMode;
  onModeChange: (mode: GpuQualityMode) => void;
}

const MODES: Array<{ id: GpuQualityMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'boost', label: 'Max FPS' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'ultra', label: 'Ultra' },
];

export default function GpuHud({ metrics, mode, onModeChange }: GpuHudProps) {
  const [expanded, setExpanded] = useState(false);

  const fpsColor =
    metrics.fps >= 55
      ? 'text-emerald-300'
      : metrics.fps >= 38
        ? 'text-amber-300'
        : 'text-rose-300';

  return (
    <div className="pointer-events-auto relative">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        title="GPU Performance Indicators & FPS Boost"
        className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0b0d1f]/80 px-2.5 py-2 text-xs font-medium text-slate-200 shadow-lg backdrop-blur-xl transition hover:border-sky-400/40 hover:text-white"
      >
        <Gauge className={`h-3.5 w-3.5 ${fpsColor}`} />
        <span className={`font-mono font-semibold ${fpsColor}`}>{metrics.fps}</span>
        <span className="hidden text-[10px] text-slate-400 sm:inline">FPS</span>
        {metrics.boostActive && <Zap className="h-3 w-3 text-amber-300" />}
      </button>

      {expanded && (
        <div className="absolute top-12 right-0 z-40 w-72 rounded-2xl border border-white/15 bg-[#0b0d1f]/95 p-3.5 text-xs text-slate-200 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-white/10 pb-2">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              <Cpu className="h-3.5 w-3.5 text-sky-400" />
              GPU Telemetry & FPS Boost
            </div>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wider text-sky-200">
              {metrics.tier}
            </span>
          </div>

          <p className="mt-2 truncate font-mono text-[11px] text-slate-400" title={metrics.gpuName}>
            {metrics.gpuName}
          </p>

          <div className="mt-2.5 grid grid-cols-2 gap-1.5 font-mono text-[11px]">
            <div className="rounded-lg bg-white/5 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Frame Rate</div>
              <div className={`text-sm font-semibold ${fpsColor}`}>
                {metrics.fps} FPS <span className="text-[10px] text-slate-400">({metrics.frameMs}ms)</span>
              </div>
            </div>
            <div className="rounded-lg bg-white/5 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Resolution Scale</div>
              <div className="text-sm font-semibold text-sky-200">{metrics.dpr}x DPR</div>
            </div>
            <div className="rounded-lg bg-white/5 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Draw Calls</div>
              <div className="font-semibold text-white">{metrics.drawCalls}</div>
            </div>
            <div className="rounded-lg bg-white/5 px-2.5 py-1.5">
              <div className="text-[10px] text-slate-400">Triangles</div>
              <div className="font-semibold text-white">
                {metrics.triangles.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[10px] text-slate-400">
            <span>VRAM objs: {metrics.geometries} geo · {metrics.textures} tex</span>
            <span>{metrics.webgpuReady ? 'WebGPU ready' : 'WebGL2'}</span>
          </div>

          <div className="mt-3">
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Frame-Rate Mode
            </div>
            <div className="grid grid-cols-4 gap-1">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onModeChange(m.id)}
                  className={`rounded-lg px-1.5 py-1.5 text-[11px] font-medium transition ${
                    mode === m.id
                      ? 'bg-sky-500/30 text-white ring-1 ring-sky-400/60'
                      : 'bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
