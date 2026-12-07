import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Box,
  Hand,
  Maximize2,
  Move,
  RefreshCw,
  Repeat2,
  Rotate3d,
  Smile,
  Zap,
} from 'lucide-react';
import { commandYukiEmote, commandYukiGoTo, commandYukiToggleGrab } from '../world/autonomousAi';
import {
  gameInput,
  type ControllableActor,
  type GizmoMode,
  type InteractionMode,
  type SelectableId,
} from '../world/gameControls';
import type { CustomPropItem } from '../world/MovableProp';

interface GameControlsHudProps {
  mode: InteractionMode;
  activeActor: ControllableActor;
  onSwitchActor: () => void;
  gizmoMode: GizmoMode;
  onGizmoModeChange: (m: GizmoMode) => void;
  selectedId: SelectableId | null;
  onSelectId: (id: SelectableId) => void;
  customProps: CustomPropItem[];
  onAddGlbFile: (file: File) => void;
  onResetLayout: () => void;
}

export default function GameControlsHud({
  mode,
  activeActor,
  onSwitchActor,
  gizmoMode,
  onGizmoModeChange,
  selectedId,
  onSelectId,
  customProps,
  onAddGlbFile,
  onResetLayout,
}: GameControlsHudProps) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [sprinting, setSprinting] = useState(false);
  const padRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const keysRef = useRef(new Set<string>());
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Keyboard WASD / Arrow Keys / Shift / Space bindings in Play Mode
  useEffect(() => {
    if (mode !== 'play') {
      gameInput.x = 0;
      gameInput.y = 0;
      gameInput.sprint = false;
      gameInput.jumpQueued = false;
      keysRef.current.clear();
      return;
    }

    const syncKeys = () => {
      const k = keysRef.current;
      const left = k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0;
      const right = k.has('KeyD') || k.has('ArrowRight') ? 1 : 0;
      const forward = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0;
      const back = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0;
      gameInput.x = right - left;
      gameInput.y = forward - back;
      gameInput.sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        gameInput.jumpQueued = true;
        return;
      }
      if (e.code === 'KeyE') {
        commandYukiToggleGrab();
        return;
      }
      if (
        ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(
          e.code,
        )
      ) {
        keysRef.current.add(e.code);
        syncKeys();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (keysRef.current.delete(e.code)) {
        syncKeys();
      }
    };

    const onBlur = () => {
      keysRef.current.clear();
      syncKeys();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      gameInput.x = 0;
      gameInput.y = 0;
      gameInput.sprint = false;
    };
  }, [mode]);

  const updateStick = (clientX: number, clientY: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxR);
    const angle = Math.atan2(dy, dx);
    const kx = Math.cos(angle) * clamped;
    const ky = Math.sin(angle) * clamped;
    setKnob({ x: kx, y: ky });
    gameInput.x = kx / maxR;
    gameInput.y = -(ky / maxR); // Up on screen = forward (+1)
  };

  const releaseStick = () => {
    pointerIdRef.current = null;
    setKnob({ x: 0, y: 0 });
    gameInput.x = 0;
    gameInput.y = 0;
  };

  if (mode === 'play') {
    return (
      <>
        {/* Virtual Analog Thumbstick (bottom-left above dock — touch & mouse!) */}
        <div className="pointer-events-auto fixed bottom-32 left-4 z-20 flex flex-col items-center gap-1.5 sm:bottom-24 sm:left-6">
          <div
            ref={padRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              pointerIdRef.current = e.pointerId;
              updateStick(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (pointerIdRef.current !== e.pointerId) return;
              updateStick(e.clientX, e.clientY);
            }}
            onPointerUp={releaseStick}
            onPointerCancel={releaseStick}
            className="relative flex h-28 w-28 touch-none items-center justify-center rounded-full border border-white/20 bg-[#0b0d1f]/65 shadow-2xl backdrop-blur-md"
          >
            <div className="pointer-events-none h-10 w-10 rounded-full border border-white/10" />
            <div
              style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
              className="pointer-events-none absolute h-11 w-11 rounded-full border border-fuchsia-300/70 bg-gradient-to-br from-fuchsia-500/80 to-indigo-600/80 shadow-lg shadow-fuchsia-500/30"
            />
          </div>
          <span className="rounded-full bg-black/50 px-2.5 py-0.5 text-[10px] font-medium text-slate-300 backdrop-blur-sm">
            Drag stick or WASD
          </span>
        </div>

        {/* Action Buttons (Emotes, Grab/Toss, Jump/Altitude, Sprint, Switch Character) */}
        <div className="pointer-events-auto fixed right-4 bottom-32 z-20 flex flex-col items-end gap-2 sm:right-6 sm:bottom-24">
          <div className="flex flex-wrap justify-end gap-1.5">
            <button
              type="button"
              onClick={() => commandYukiEmote('wave')}
              className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#0b0d1f]/75 px-2.5 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-md hover:border-fuchsia-400/50 hover:text-white"
            >
              <Smile className="h-3 w-3 text-fuchsia-300" />
              Wave
            </button>
            <button
              type="button"
              onClick={() => commandYukiGoTo('computer')}
              className="rounded-full border border-white/15 bg-[#0b0d1f]/75 px-2.5 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-md hover:border-sky-400/50 hover:text-white"
            >
              Sit PC
            </button>
            <button
              type="button"
              onClick={() => commandYukiGoTo('terrace')}
              className="rounded-full border border-white/15 bg-[#0b0d1f]/75 px-2.5 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-md hover:border-sky-400/50 hover:text-white"
            >
              Climb Stairs
            </button>
            <button
              type="button"
              onClick={onSwitchActor}
              className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#0b0d1f]/80 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xl backdrop-blur-md transition hover:border-sky-400/50"
            >
              <Repeat2 className="h-3 w-3 text-sky-300" />
              {activeActor === 'yuki' ? 'Yuki' : 'Zohar'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => commandYukiToggleGrab()}
              className="flex h-12 w-12 items-center justify-center rounded-full border border-emerald-400/45 bg-emerald-500/20 text-emerald-100 shadow-xl backdrop-blur-md hover:bg-emerald-500/35 active:scale-95"
              title="Grab / Toss nearest glowing physics object (E)"
              aria-label="Grab or toss object"
            >
              <Hand className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !sprinting;
                setSprinting(next);
                gameInput.sprint = next;
              }}
              className={`flex h-12 w-12 items-center justify-center rounded-full border shadow-xl backdrop-blur-md transition ${
                sprinting
                  ? 'border-amber-300/70 bg-amber-500/35 text-amber-100'
                  : 'border-white/15 bg-[#0b0d1f]/75 text-slate-200 hover:bg-white/15'
              }`}
              title="Toggle Sprint"
              aria-label="Toggle Sprint"
            >
              <Zap className="h-5 w-5" />
            </button>

            <button
              type="button"
              onPointerDown={() => {
                gameInput.jumpQueued = true;
              }}
              className="flex h-14 w-14 items-center justify-center rounded-full border border-fuchsia-300/60 bg-fuchsia-600/40 text-white shadow-xl shadow-fuchsia-600/25 backdrop-blur-md active:scale-95"
              title={activeActor === 'yuki' ? 'Jump (Space)' : 'Toggle Hover Height (Space)'}
              aria-label="Jump"
            >
              <ArrowUp className="h-6 w-6" />
            </button>
          </div>
        </div>
      </>
    );
  }

  if (mode === 'move') {
    const selectableTargets: Array<{ id: SelectableId; label: string }> = [
      { id: 'yuki', label: 'Yuki' },
      { id: 'zohar', label: 'Zohar' },
      { id: 'computer', label: 'Computer' },
      ...customProps.map((p) => ({ id: p.id, label: p.name.replace(/\.(glb|gltf)$/i, '') })),
    ];

    return (
      <div className="pointer-events-auto fixed bottom-32 left-1/2 z-20 flex max-w-[94vw] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-sky-400/30 bg-[#0b0d1f]/90 px-3 py-2 text-xs shadow-2xl backdrop-blur-xl sm:bottom-24">
        <span className="px-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
          Select 3D:
        </span>
        {selectableTargets.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectId(item.id)}
            className={`rounded-lg px-2.5 py-1 font-medium transition ${
              selectedId === item.id
                ? 'bg-sky-500/35 text-white ring-1 ring-sky-400'
                : 'bg-white/8 text-slate-300 hover:bg-white/15 hover:text-white'
            }`}
          >
            {item.label}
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
            onClick={() => onGizmoModeChange(id)}
            title={label}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              gizmoMode === id
                ? 'bg-fuchsia-500/35 text-white ring-1 ring-fuchsia-400/70'
                : 'bg-white/5 text-slate-300 hover:bg-white/15'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{label}</span>
          </button>
        ))}

        <div className="mx-1 h-4 w-px bg-white/15" />

        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 font-medium text-emerald-200 hover:bg-emerald-500/25"
        >
          <Box className="h-3.5 w-3.5" />
          <span>+ .glb</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".glb,.gltf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onAddGlbFile(f);
            e.target.value = '';
          }}
        />

        <button
          type="button"
          onClick={onResetLayout}
          title="Reset 3D positions"
          className="inline-flex items-center gap-1 rounded-lg bg-white/8 px-2 py-1 text-slate-300 hover:bg-white/15 hover:text-white"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return null;
}
