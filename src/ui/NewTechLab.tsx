import { useState, type FormEvent } from 'react';
import {
  Bell,
  Cpu,
  Database,
  Eye,
  Glasses,
  Mic,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { MemorySearchHit } from '../newtech/semanticMemory';
import { isWakeWordSupported } from '../newtech/wakeWordEngine';
import type { HardwareCapabilities } from '../newtech/webgpuAndXr';
import type { AnimateSettings } from '../state/useAnimateCore';

export default function NewTechLab({
  open,
  onClose,
  settings,
  onChange,
  hwCaps,
  wakeStatus,
  vectorCount,
  ragHits,
  onSearchVectors,
  notifPerm,
  onEnableNotifications,
}: {
  open: boolean;
  onClose: () => void;
  settings: AnimateSettings;
  onChange: (next: AnimateSettings) => void;
  hwCaps: HardwareCapabilities;
  wakeStatus: string;
  vectorCount: number;
  ragHits: MemorySearchHit[];
  onSearchVectors: (q: string) => Promise<MemorySearchHit[]>;
  notifPerm: string;
  onEnableNotifications: () => Promise<void>;
}) {
  const [query, setQuery] = useState('');

  if (!open) return null;

  const patch = (p: Partial<AnimateSettings>) => onChange({ ...settings, ...p });

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    void onSearchVectors(query);
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#090b1c] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-fuchsia-400" />
            <h2 className="text-sm font-semibold text-white">New Tech Lab (Edge AI · RAG · WebGPU · XR)</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* 1. Browser-Native Semantic Vector RAG (IndexedDB + Embeddings) */}
          <section className="space-y-2.5 rounded-2xl border border-white/10 bg-white/4 p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Database className="h-4 w-4 text-sky-400" />
                Semantic Vector Memory (IndexedDB RAG)
              </div>
              <span className="rounded-full bg-sky-500/20 px-2 py-0.5 font-mono text-[10px] text-sky-200">
                {vectorCount} vectors
              </span>
            </div>
            <p className="text-slate-400">
              Every memory is embedded with Gemini <code className="text-slate-200">text-embedding-004</code> (or local 128-dim projection offline) and retrieved by cosine similarity before Zohar speaks.
            </p>
            <form onSubmit={handleSearch} className="flex gap-1.5">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Test vector similarity search…"
                className="flex-1 rounded-xl border border-white/12 bg-white/5 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400/50 focus:outline-none"
              />
              <button type="submit" className="rounded-xl bg-sky-500/25 px-3 py-1.5 font-semibold text-sky-100 hover:bg-sky-500/35">
                <Search className="h-3.5 w-3.5" />
              </button>
            </form>
            {ragHits.length > 0 && (
              <ul className="space-y-1">
                {ragHits.slice(0, 5).map((h) => (
                  <li key={h.record.id} className="flex items-center justify-between gap-2 rounded-lg bg-sky-950/60 px-2.5 py-1.5 text-[11px] text-sky-100">
                    <span className="truncate">{h.record.text}</span>
                    <span className="shrink-0 font-mono text-[10px] text-emerald-300">
                      {(h.score * 100).toFixed(0)}%
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 2. On-Device Edge Gaze Tracking & Hand-Wave Gesture */}
          <section className="space-y-2 rounded-2xl border border-white/10 bg-white/4 p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Eye className="h-4 w-4 text-fuchsia-400" />
                On-Device Edge Gaze &amp; Wave Gestures
              </div>
              <input
                type="checkbox"
                checked={settings.edgeGazeTracking}
                onChange={(e) => patch({ edgeGazeTracking: e.target.checked })}
                className="h-4 w-4 accent-fuchsia-400"
              />
            </div>
            <p className="text-slate-400">
              Runs locally at 15 FPS with 0ms cloud latency when Camera is on. Zohar&apos;s lens and Yuki&apos;s head physically track your movement across the room—and waving at your camera makes Yuki wave back in 3D!
            </p>
          </section>

          {/* 3. Hands-Free Wake Word Engine */}
          <section className="space-y-2 rounded-2xl border border-white/10 bg-white/4 p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Mic className="h-4 w-4 text-emerald-400" />
                Hands-Free Wake Word (&quot;Hey Zohar&quot; / &quot;Hey Yuki&quot;)
              </div>
              <input
                type="checkbox"
                disabled={!isWakeWordSupported()}
                checked={settings.wakeWordOn}
                onChange={(e) => patch({ wakeWordOn: e.target.checked })}
                className="h-4 w-4 accent-emerald-400"
              />
            </div>
            <p className="text-slate-400">{wakeStatus}</p>
          </section>

          {/* 4. Unthrottled Web Worker Heartbeat + Real OS Notifications */}
          <section className="space-y-2.5 rounded-2xl border border-white/10 bg-white/4 p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Bell className="h-4 w-4 text-amber-300" />
                Web Worker Heartbeat &amp; OS Notifications
              </div>
              <input
                type="checkbox"
                checked={settings.backgroundHeartbeat}
                onChange={(e) => patch({ backgroundHeartbeat: e.target.checked })}
                className="h-4 w-4 accent-amber-400"
              />
            </div>
            <p className="text-slate-400">
              Runs idle checks while Animate remains open. When the app is visible, Zohar can proactively start a check-in (and bring Yuki in if connected); in a hidden tab it sends OS notifications. Browser shutdown can pause it.
            </p>
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] text-slate-400">OS Permission: {notifPerm}</span>
              {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                <button
                  type="button"
                  onClick={() => void onEnableNotifications()}
                  className="rounded-lg bg-amber-500/20 px-2.5 py-1 font-semibold text-amber-200 ring-1 ring-amber-400/40"
                >
                  Enable Notifications
                </button>
              )}
            </div>
          </section>

          {/* 5. WebGPU Compute Adapter & WebXR Spatial VR/AR Hardware Probe */}
          <section className="space-y-2 rounded-2xl border border-white/10 bg-white/4 p-3.5">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              <Cpu className="h-4 w-4 text-indigo-400" />
              WebGPU Compute &amp; WebXR Spatial Hardware
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
              <div className="rounded-lg bg-black/30 p-2">
                <div className="text-[10px] text-slate-400">WebGPU Adapter</div>
                <div className={hwCaps.webgpuSupported ? 'text-emerald-300' : 'text-slate-400'}>
                  {hwCaps.webgpuSupported ? hwCaps.webgpuVendor : 'WebGL2 Fallback'}
                </div>
              </div>
              <div className="rounded-lg bg-black/30 p-2">
                <div className="text-[10px] text-slate-400">FP16 / Max Buffer</div>
                <div className="text-sky-200">
                  {hwCaps.webgpuSupported ? `${hwCaps.webgpuF16 ? 'FP16' : 'FP32'} · ${hwCaps.webgpuMaxBufferMB}MB` : 'N/A'}
                </div>
              </div>
              <div className="rounded-lg bg-black/30 p-2">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Glasses className="h-3 w-3" /> WebXR VR
                </div>
                <div className={hwCaps.webxrVrSupported ? 'text-emerald-300' : 'text-slate-400'}>
                  {hwCaps.webxrVrSupported ? 'Headset Ready' : 'Not Detected'}
                </div>
              </div>
              <div className="rounded-lg bg-black/30 p-2">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Glasses className="h-3 w-3" /> WebXR AR
                </div>
                <div className={hwCaps.webxrArSupported ? 'text-emerald-300' : 'text-slate-400'}>
                  {hwCaps.webxrArSupported ? 'AR Passthrough Ready' : 'Not Detected'}
                </div>
              </div>
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
