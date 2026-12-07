import * as THREE from 'three';
import { spatialAudio } from '../live/spatialAudio';
import { liveCoords } from './gameControls';
import { findNearestProp, getHeldProp } from './physicsWorld';

export type YukiEmote = 'idle' | 'wave' | 'sit' | 'work' | 'excited';
export type YukiWaypointId = 'studio' | 'computer' | 'terrace' | 'visitor' | 'center' | 'orb';

export const WAYPOINTS: Record<
  YukiWaypointId,
  { pos: [number, number, number]; faceYaw?: number; arriveEmote?: YukiEmote }
> = {
  studio: { pos: [-1.45, 0, 0.75], faceYaw: 0.22, arriveEmote: 'idle' },
  computer: { pos: [0, 0, -1.15], faceYaw: Math.PI, arriveEmote: 'sit' },
  terrace: { pos: [-6.9, 2.2, -3.4], faceYaw: 0.9, arriveEmote: 'wave' },
  visitor: { pos: [1.35, 0, 1.8], faceYaw: 1.05, arriveEmote: 'wave' },
  center: { pos: [-0.2, 0, 2.1], faceYaw: 0.05, arriveEmote: 'wave' },
  orb: { pos: [-2.4, 0, 2.1], arriveEmote: 'excited' },
};

/**
 * Shared 60fps embodied autonomous navigation & animation state for Yuki.
 * Driven by AI tool calls, dialogue events, or HUD emote buttons.
 */
export const yukiAutonomy = {
  route: [] as THREE.Vector3[],
  finalYaw: null as number | null,
  arriveEmote: 'idle' as YukiEmote,
  activeEmote: 'idle' as YukiEmote,
  emoteUntil: 0,
  grabOnArrive: false,
  statusLabel: '',
};

export function commandYukiGoTo(target: YukiWaypointId, label?: string): string {
  const wp = WAYPOINTS[target];
  yukiAutonomy.activeEmote = 'idle';
  yukiAutonomy.grabOnArrive = target === 'orb';
  yukiAutonomy.arriveEmote = wp.arriveEmote ?? 'idle';
  yukiAutonomy.finalYaw = wp.faceYaw ?? null;
  yukiAutonomy.statusLabel = label || `Walking to ${target}`;

  // If heading up to or down from the elevated Sky Terrace, route via the stair entrance!
  const onTerraceNow = liveCoords.yukiPos.y > 1.2;
  const goingToTerrace = target === 'terrace';
  const stairBottom = new THREE.Vector3(-6.9, 0, 2.8);
  const stairTop = new THREE.Vector3(-6.9, 2.2, -2.0);

  if (goingToTerrace && !onTerraceNow) {
    yukiAutonomy.route = [stairBottom, stairTop, new THREE.Vector3(...wp.pos)];
  } else if (!goingToTerrace && onTerraceNow) {
    yukiAutonomy.route = [stairTop, stairBottom, new THREE.Vector3(...wp.pos)];
  } else if (target === 'orb') {
    const nearest = findNearestProp(liveCoords.yukiPos.x, liveCoords.yukiPos.z, 20);
    const dest = nearest ? nearest.pos.clone() : new THREE.Vector3(...wp.pos);
    yukiAutonomy.route = [dest];
  } else {
    yukiAutonomy.route = [new THREE.Vector3(...wp.pos)];
  }

  return `Yuki is walking over to ${target}.`;
}

export function commandYukiEmote(emote: YukiEmote, durationSec = 4.5): string {
  yukiAutonomy.activeEmote = emote;
  yukiAutonomy.emoteUntil =
    emote === 'sit' || emote === 'work' ? Infinity : performance.now() + durationSec * 1000;
  if (emote === 'wave' || emote === 'excited') {
    spatialAudio.playChime(660);
  }
  return `Yuki is now doing: ${emote}.`;
}

export function commandYukiToggleGrab(): string {
  const held = getHeldProp('yuki');
  if (held) {
    // Toss forward cleanly with physics velocity!
    held.heldBy = null;
    held.vel.set(
      Math.sin(liveCoords.yukiYaw) * 3.8,
      2.9,
      Math.cos(liveCoords.yukiYaw) * 3.8,
    );
    spatialAudio.playChime(440);
    return `Yuki tossed ${held.label}.`;
  }

  const nearest = findNearestProp(liveCoords.yukiPos.x, liveCoords.yukiPos.z, 2.4);
  if (!nearest) {
    return 'No physics object close enough to grab (walk closer to a glowing orb or cube).';
  }
  nearest.heldBy = 'yuki';
  spatialAudio.playChime(740);
  return `Yuki picked up ${nearest.label}!`;
}

export function clearYukiAutonomy(): void {
  yukiAutonomy.route = [];
  yukiAutonomy.grabOnArrive = false;
  yukiAutonomy.statusLabel = '';
  if (yukiAutonomy.activeEmote === 'sit' || yukiAutonomy.activeEmote === 'work') {
    yukiAutonomy.activeEmote = 'idle';
  }
}
