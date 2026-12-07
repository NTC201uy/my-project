import * as THREE from 'three';
import { spatialAudio } from '../vision/audioPipeline';

export type InteractionMode = 'play' | 'move' | 'orbit';
export type GizmoMode = 'translate' | 'rotate' | 'scale';
export type PlayableActor = 'zohar' | 'yuki';
export type AvatarEmote = 'idle' | 'wave' | 'sit' | 'work' | 'excited';
export type WaypointId = 'studio' | 'computer' | 'terrace' | 'portal' | 'center' | 'orb';

export const gameInput = {
  x: 0,
  y: 0,
  sprint: false,
  jumpQueued: false,
};

export const liveCoords = {
  zoharPos: new THREE.Vector3(-1.35, 1.55, 0.75),
  yukiPos: new THREE.Vector3(1.65, 0, 0.85),
  yukiYaw: -0.45,
};

export const WAYPOINTS: Record<
  WaypointId,
  { pos: [number, number, number]; faceYaw?: number; arriveEmote?: AvatarEmote }
> = {
  studio: { pos: [1.65, 0, 0.85], faceYaw: -0.45, arriveEmote: 'idle' },
  computer: { pos: [0, 0, -1.15], faceYaw: Math.PI, arriveEmote: 'sit' },
  terrace: { pos: [-6.9, 2.2, -3.4], faceYaw: 0.9, arriveEmote: 'wave' },
  portal: { pos: [1.65, 0, 0.85], faceYaw: -0.4, arriveEmote: 'wave' },
  center: { pos: [0, 0, 2.0], faceYaw: 0, arriveEmote: 'wave' },
  orb: { pos: [-2.4, 0, 2.1], arriveEmote: 'excited' },
};

export const avatarAutonomy = {
  route: [] as THREE.Vector3[],
  finalYaw: null as number | null,
  arriveEmote: 'idle' as AvatarEmote,
  activeEmote: 'idle' as AvatarEmote,
  emoteUntil: 0,
  grabOnArrive: false,
};

export interface PhysicsArtifact {
  id: string;
  label: string;
  shape: 'orb' | 'cube' | 'prism';
  color: [number, number, number];
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  heldBy: 'yuki' | 'zohar' | null;
}

export const physicsArtifacts: PhysicsArtifact[] = [
  {
    id: 'quantum-orb',
    label: 'Quantum Orb',
    shape: 'orb',
    color: [0.6, 2.4, 3.4],
    pos: new THREE.Vector3(-2.6, 0.28, 2.2),
    vel: new THREE.Vector3(),
    radius: 0.24,
    heldBy: null,
  },
  {
    id: 'holo-cube',
    label: 'Holo Cube',
    shape: 'cube',
    color: [2.8, 0.9, 3.0],
    pos: new THREE.Vector3(2.5, 0.26, 2.1),
    vel: new THREE.Vector3(),
    radius: 0.24,
    heldBy: null,
  },
  {
    id: 'solar-prism',
    label: 'Solar Prism',
    shape: 'prism',
    color: [3.0, 2.0, 0.6],
    pos: new THREE.Vector3(0.1, 0.28, 3.3),
    vel: new THREE.Vector3(),
    radius: 0.25,
    heldBy: null,
  },
];

export function getFloorHeight(x: number, z: number): number | null {
  if (x >= -9.0 && x <= -5.2 && z >= -6.4 && z <= -1.8) return 2.2;
  if (x >= -8.0 && x <= -5.8 && z > -1.8 && z <= 2.6) {
    return THREE.MathUtils.clamp((2.6 - z) / 4.4, 0, 1) * 2.2;
  }
  const r = Math.hypot(x, z);
  if (r <= 9.3) return 0;
  if (r >= 19.6 && r <= 22.8) return 0;
  if (r <= 22.5 && (Math.abs(x) <= 1.25 || Math.abs(z) <= 1.25)) return 0;
  return null;
}

const SOLID_BOXES = [
  { minX: -2.4, maxX: 2.35, minZ: -3.45, maxZ: -1.8 },
  { minX: 2.3, maxX: 3.1, minZ: -3.15, maxZ: -2.05 },
];

export function resolveCollisions(x: number, z: number, y: number, radius = 0.38): { x: number; z: number } {
  let outX = x;
  let outZ = z;
  if (y < 1.8) {
    for (const box of SOLID_BOXES) {
      const cx = THREE.MathUtils.clamp(outX, box.minX, box.maxX);
      const cz = THREE.MathUtils.clamp(outZ, box.minZ, box.maxZ);
      const dx = outX - cx;
      const dz = outZ - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        const d = Math.sqrt(d2);
        if (d > 0.0001) {
          outX += (dx / d) * (radius - d);
          outZ += (dz / d) * (radius - d);
        } else {
          outZ = box.maxZ + radius;
        }
      }
    }
  }
  return { x: outX, z: outZ };
}

export function commandAvatarGoTo(target: WaypointId): void {
  const wp = WAYPOINTS[target];
  avatarAutonomy.activeEmote = 'idle';
  avatarAutonomy.grabOnArrive = target === 'orb';
  avatarAutonomy.arriveEmote = wp.arriveEmote ?? 'idle';
  avatarAutonomy.finalYaw = wp.faceYaw ?? null;

  const onTerrace = liveCoords.yukiPos.y > 1.2;
  const toTerrace = target === 'terrace';
  const stairBot = new THREE.Vector3(-6.9, 0, 2.8);
  const stairTop = new THREE.Vector3(-6.9, 2.2, -2.0);
  if (toTerrace && !onTerrace) {
    avatarAutonomy.route = [stairBot, stairTop, new THREE.Vector3(...wp.pos)];
  } else if (!toTerrace && onTerrace) {
    avatarAutonomy.route = [stairTop, stairBot, new THREE.Vector3(...wp.pos)];
  } else {
    avatarAutonomy.route = [new THREE.Vector3(...wp.pos)];
  }
}

export function commandAvatarEmote(emote: AvatarEmote, durationSec = 4.5): void {
  avatarAutonomy.activeEmote = emote;
  avatarAutonomy.emoteUntil =
    emote === 'sit' || emote === 'work' ? Infinity : performance.now() + durationSec * 1000;
  if (emote === 'wave' || emote === 'excited') spatialAudio.playChime(660);
}

export function commandToggleGrab(holder: 'yuki' | 'zohar'): void {
  const held = physicsArtifacts.find((p) => p.heldBy === holder);
  if (held) {
    held.heldBy = null;
    const yaw = holder === 'yuki' ? liveCoords.yukiYaw : 0;
    held.vel.set(Math.sin(yaw) * 3.6, 3.0, Math.cos(yaw) * 3.6);
    spatialAudio.playChime(440);
    return;
  }
  const refPos = holder === 'yuki' ? liveCoords.yukiPos : liveCoords.zoharPos;
  let best: PhysicsArtifact | null = null;
  let bestDist = 2.8;
  for (const p of physicsArtifacts) {
    const d = Math.hypot(p.pos.x - refPos.x, p.pos.z - refPos.z);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  if (best) {
    best.heldBy = holder;
    spatialAudio.playChime(740);
  }
}

const _holdTarget = new THREE.Vector3();

export function stepPhysicsArtifacts(dt: number): void {
  const stepDt = Math.min(dt, 0.04);
  for (const p of physicsArtifacts) {
    if (p.heldBy === 'yuki') {
      const hx = liveCoords.yukiPos.x + Math.sin(liveCoords.yukiYaw) * 0.56;
      const hz = liveCoords.yukiPos.z + Math.cos(liveCoords.yukiYaw) * 0.56;
      _holdTarget.set(hx, liveCoords.yukiPos.y + 1.05, hz);
      p.pos.lerp(_holdTarget, 0.35);
      p.vel.set(0, 0, 0);
      continue;
    }
    if (p.heldBy === 'zohar') {
      _holdTarget.set(liveCoords.zoharPos.x, liveCoords.zoharPos.y - 0.6, liveCoords.zoharPos.z);
      p.pos.lerp(_holdTarget, 0.3);
      p.vel.set(0, 0, 0);
      continue;
    }

    p.vel.y -= 13.5 * stepDt;
    p.pos.addScaledVector(p.vel, stepDt);

    const floorY = getFloorHeight(p.pos.x, p.pos.z) ?? 0;
    if (p.pos.y < floorY + p.radius) {
      p.pos.y = floorY + p.radius;
      p.vel.y = Math.abs(p.vel.y) > 0.6 ? -p.vel.y * 0.52 : 0;
      p.vel.x *= 0.88;
      p.vel.z *= 0.88;
    }
    const r = Math.hypot(p.pos.x, p.pos.z);
    if (r > 8.8) {
      const s = 8.8 / r;
      p.pos.x *= s;
      p.pos.z *= s;
      p.vel.x *= -0.5;
      p.vel.z *= -0.5;
    }
    const res = resolveCollisions(p.pos.x, p.pos.z, p.pos.y, p.radius);
    p.pos.x = res.x;
    p.pos.z = res.z;
  }
}

export function resetWorldCoords(): void {
  liveCoords.zoharPos.set(-1.35, 1.55, 0.75);
  liveCoords.yukiPos.set(1.65, 0, 0.85);
  liveCoords.yukiYaw = -0.45;
  avatarAutonomy.route = [];
  avatarAutonomy.activeEmote = 'idle';
}
