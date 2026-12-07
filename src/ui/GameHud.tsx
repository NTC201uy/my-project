import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Box,
  Compass,
  Eye,
  Hand,
  Maximize2,
  Move,
  RefreshCw,
  Repeat2,
  Rotate3d,
  Smile,
  Zap,
} from 'lucide-react';
import {
  commandAvatarEmote,
  commandAvatarGoTo,
  commandToggleGrab,
  gameInput,
  type GizmoMode,
  type InteractionMode,
  type PlayableActor,
} from '../world/physicsAndNav';
import type { CustomGlbItem } from '../world/SanctuaryStage';

export default function GameHud({
  mode,
  activeActor,
  yukiConnected,
  yukiFreeWill,
  onToggleYukiFreeWill,
  onYukiExploreNow,
  onSwitchActor,
  gizmoMode,
  onGizmoMode,
  selectedId,
  onSelectId,
  customProps,
  onAddGlb,
  onResetLayout,
}: {
  mode: InteractionMode;
  activeActor: PlayableActor;
  yukiConnected: boolean;
  yukiFreeWill: boolean;
  onToggleYukiFreeWill: () => void;
  onYukiExploreNow: () => void;
  onSwitchActor: () => void;
  gizmoMode: GizmoMode;
  onGizmoMode: (m: GizmoMode) => void;
  selectedId: string | null;
  onSelectId: (id: string) => void;
  customProps: CustomGlbItem[];
  onAddGlb: (f: File) => void;
  onResetLayout: () => void;
}) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [sprint, setSprint] = useState(false);
  const padRef = useRef<HTMLDivElement | null>(null);
  const ptrRef = useRef<number | null>(null);
  const keysRef = useRef(new Set<string>());
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode !== 'play') {
      gameInput.x = gameInput.y = 0;
      gameInput.sprint = false;
      gameInput.jumpQueued = false;
      keysRef.current.clear();
      return;
    }
    const sync = () => {
      const k = keysRef.current;
      gameInput.x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
      gameInput.y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
      gameInput.sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    };
    const down = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        gameInput.jumpQueued = true;
        return;
      }
      if (e.code === 'KeyE') {
        commandToggleGrab(activeActor);
        return;
      }
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        keysRef.current.add(e.code);
        sync();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (keysRef.current.delete(e.code)) sync();
    };
    const blur = () => {
      keysRef.current.clear();
      sync();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      gameInput.x = gameInput.y = 0;
    };
  }, [mode, activeActor]);

  const moveStick = (cx: number, cy: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const r = pad.getBoundingClientRect();
    const maxR = r.width * 0.36;
    const dx = cx - (r.left + r.width / 2);
    const dy = cy - (r.top + r.height / 2);
    const d = Math.min(Math.hypot(dx, dy), maxR);
    const a = Math.atan2(dy, dx);
    const kx = Math.cos(a) * d;
    const ky = Math.sin(a) * d;
    setKnob({ x: kx, y: ky });
    gameInput.x = kx / maxR;
    gameInput.y = -(ky / maxR);
  };

  const releaseStick = () => {
    ptrRef.current = null;
    setKnob({ x: 0, y: 0 });
    gameInput.x = gameInput.y = 0;
  };

  if (mode === 'play') {
    return (
      <>
        <div className="pointer-events-auto fixed bottom-32 left-4 z-20 flex flex-col items-center gap-1.5 sm:bottom-24 sm:left-6">
          <div
            ref={padRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              ptrRef.current = e.pointerId;
              moveStick(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => ptrRef.current === e.pointerId && moveStick(e.clientX, e.clientY)}
            onPointerUp={releaseStick}
            onPointerCancel={releaseStick}
            className="relative flex h-28 w-28 touch-none items-center justify-center rounded-full border border-white/20 bg-[#0b0d1f]/65 shadow-2xl backdrop-blur-md"
          >
            <div className="pointer-events-none h-10 w-10 rounded-full border border-white/10" />
            <div
              style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
              className="pointer-events-none absolute h-11 w-11 rounded-full border border-sky-300/70 bg-gradient-to-br from-sky-500/80 to-indigo-600/80 shadow-lg"
            />
          </div>
          <span className="rounded-full bg-black/50 px-2.5 py-0.5 text-[10px] text-slate-300 backdrop-blur-sm">
            Stick or WASD
          </span>
        </div>

        <div className="pointer-events-auto fixed right-4 bottom-32 z-20 flex flex-col items-end gap-2 sm:right-6 sm:bottom-24">
          <div className="flex flex-wrap justify-end gap-1.5">
            {yukiConnected && (
              <>
                <button
                  type="button"
                  onClick={onToggleYukiFreeWill}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold backdrop-blur-md transition ${
                    yukiFreeWill
                      ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-100'
                      : 'border-white/15 bg-[#0b0d1f]/75 text-slate-300'
                  }`}
                  title="Let Yuki walk, climb, grab orbs, and look around on her own"
                >
                  <Compass className="h-3 w-3" />
                  {yukiFreeWill ? 'Free Will ON' : 'Free Will OFF'}
                </button>
                <button
                  type="button"
                  onClick={onYukiExploreNow}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-400/45 bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-100 backdrop-blur-md hover:bg-sky-500/30"
                  title="Send Yuki what she sees right now and let her choose where to go"
                >
                  <Eye className="h-3 w-3" /> See &amp; Roam
                </button>
                <button type="button" onClick={() => commandAvatarEmote('wave')} className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#0b0d1f]/75 px-2.5 py-1 text-[11px] text-slate-200 backdrop-blur-md hover:border-emerald-400/50">
                  <Smile className="h-3 w-3 text-emerald-300" /> Wave
                </button>
                <button type="button" onClick={() => commandAvatarGoTo('computer')} className="rounded-full border border-white/15 bg-[#0b0d1f]/75 px-2.5 py-1 text-[11px] text-slate-200 backdrop-blur-md hover:border-sky-400/50">
                  Sit PC
                </button>
                <button type="button" onClick={() => commandAvatarGoTo('terrace')} className="rounded-full border border-white/15 bg-[#0b0d1f]/75 px-2.5 py-1 text-[11px] text-slate-200 backdrop-blur-md hover:border-sky-400/50">
                  Stairs
                </button>
                <button type="button" onClick={onSwitchActor} className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#0b0d1f]/80 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                  <Repeat2 className="h-3 w-3 text-sky-300" />
                  {activeActor === 'yuki' ? 'Yuki' : 'Zohar'}
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => commandToggleGrab(activeActor)}
              className="flex h-12 w-12 items-center justify-center rounded-full border border-emerald-400/45 bg-emerald-500/20 text-emerald-100 shadow-xl backdrop-blur-md active:scale-95"
              title="Grab / Toss nearest glowing object (E)"
            >
              <Hand className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !sprint;
                setSprint(next);
                gameInput.sprint = next;
              }}
              className={`flex h-12 w-12 items-center justify-center rounded-full border shadow-xl backdrop-blur-md ${
                sprint ? 'border-amber-300/70 bg-amber-500/35 text-amber-100' : 'border-white/15 bg-[#0b0d1f]/75 text-slate-200'
              }`}
              title="Sprint"
            >
              <Zap className="h-5 w-5" />
            </button>
            <button
              type="button"
              onPointerDown={() => {
                gameInput.jumpQueued = true;
              }}
              className="flex h-14 w-14 items-center justify-center rounded-full border border-sky-300/60 bg-sky-600/40 text-white shadow-xl backdrop-blur-md active:scale-95"
              title="Jump / Hover (Space)"
            >
              <ArrowUp className="h-6 w-6" />
            </button>
          </div>
        </div>
      </>
    );
  }

  if (mode === 'move') {
    const items = [
      { id: 'zohar', label: 'Zohar' },
      ...(yukiConnected ? [{ id: 'yuki', label: 'Yuki (MCP)' }] : []),
      { id: 'computer', label: 'Computer' },
      ...customProps.map((p) => ({ id: p.id, label: p.name.replace(/\.(glb|gltf)$/i, '') })),
    ];

    return (
      <div className="pointer-events-auto fixed bottom-32 left-1/2 z-20 flex max-w-[94vw] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-sky-400/30 bg-[#0b0d1f]/90 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl sm:bottom-24">
        <span className="px-1 text-[10px] font-semibold uppercase text-sky-300">Move 3D:</span>
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            onClick={() => onSelectId(it.id)}
            className={`rounded-lg px-2.5 py-1 font-medium ${
              selectedId === it.id ? 'bg-sky-500/35 text-white ring-1 ring-sky-400' : 'bg-white/8 text-slate-300 hover:bg-white/15'
            }`}
          >
            {it.label}
          </button>
        ))}
        <div className="mx-1 h-4 w-px bg-white/15" />
        {(
          [
            { id: 'translate', icon: Move, label: 'Move' },
            { id: 'rotate', icon: Rotate3d, label: 'Rotate' },
            { id: 'scale', icon: Maximize2, label: 'Scale' },
          ] as Array<{ id: GizmoMode; icon: typeof Move; label: string }>
        ).map(({ id, icon: Icon, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => onGizmoMode(id)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 ${
              gizmoMode === id ? 'bg-fuchsia-500/35 text-white ring-1 ring-fuchsia-400' : 'bg-white/5 text-slate-300'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{label}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-emerald-200 hover:bg-emerald-500/25"
        >
          <Box className="h-3.5 w-3.5" /> + .glb
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".glb,.gltf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onAddGlb(f);
            e.target.value = '';
          }}
        />
        <button type="button" onClick={onResetLayout} className="rounded-lg bg-white/8 p-1.5 text-slate-300 hover:bg-white/15">
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }
  return null;
}
