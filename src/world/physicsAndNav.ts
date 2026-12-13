import * as THREE from 'three';
import { spatialAudio } from '../vision/audioPipeline';

export type InteractionMode = 'play' | 'move' | 'orbit';
export type GizmoMode = 'translate' | 'rotate' | 'scale';
export type PlayableActor = 'zohar' | 'yuki';
export type AvatarEmote = 'idle' | 'wave' | 'sit' | 'work' | 'excited' | 'look_around';
export type WaypointId =
  | 'studio'
  | 'computer'
  | 'terrace'
  | 'portal'
  | 'center'
  | 'orb'
  | 'cube'
  | 'prism'
  | 'zohar'
  | 'wander';
export type LookTarget = 'auto' | 'screen' | 'zohar' | 'user' | 'sky' | 'orb' | 'cube' | 'prism';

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
  yukiHeadYaw: 0,
  yukiHeadPitch: 0,
};

export const WAYPOINTS: Record<
  Exclude<WaypointId, 'zohar' | 'wander'>,
  { pos: [number, number, number]; faceYaw?: number; arriveEmote?: AvatarEmote; label: string }
> = {
  studio: { pos: [1.65, 0, 0.85], faceYaw: -0.45, arriveEmote: 'idle', label: 'observatory deck' },
  computer: { pos: [0, 0, -1.15], faceYaw: Math.PI, arriveEmote: 'sit', label: 'command workstation' },
  terrace: { pos: [-6.9, 2.2, -3.4], faceYaw: 0.9, arriveEmote: 'look_around', label: 'sky terrace' },
  portal: { pos: [1.65, 0, 0.85], faceYaw: -0.4, arriveEmote: 'wave', label: 'MCP portal' },
  center: { pos: [0, 0, 2.0], faceYaw: 0, arriveEmote: 'look_around', label: 'center deck' },
  orb: { pos: [-2.4, 0, 2.1], arriveEmote: 'excited', label: 'Quantum Orb' },
  cube: { pos: [2.4, 0, 2.0], arriveEmote: 'excited', label: 'Holo Cube' },
  prism: { pos: [0.1, 0, 3.1], arriveEmote: 'excited', label: 'Solar Prism' },
};

export interface AutonomousSteerInput {
  /** Ego-centric forward/back (-1 = S, +1 = W). */
  forward: number;
  /** Ego-centric strafe (-1 = A/left, +1 = D/right). */
  strafe: number;
  /** Body yaw angular steering (-1 = turn right, +1 = turn left). */
  turn: number;
  sprint: boolean;
  jumpQueued: boolean;
  /** performance.now() timestamp when this steering impulse ends. */
  until: number;
}

export const avatarAutonomy = {
  freeWill: true,
  currentIntent: 'exploring',
  route: [] as THREE.Vector3[],
  finalYaw: null as number | null,
  arriveEmote: 'idle' as AvatarEmote,
  activeEmote: 'idle' as AvatarEmote,
  emoteUntil: 0,
  grabOnArrive: false,
  targetArtifactId: null as string | null,
  lookTarget: 'auto' as LookTarget,
  lookUntil: 0,
  lastHumanControlAt: 0,
  nextWanderAt: 0,
  // Direct ThinkStream -> Yuki character controller steering state
  autonomousInput: {
    forward: 0,
    strafe: 0,
    turn: 0,
    sprint: false,
    jumpQueued: false,
    until: 0,
  } as AutonomousSteerInput,
  lastThinkMotorAt: 0,
  lastThinkAction: '',
  // Read-only runtime feedback exported by the live avatar frame loop.
  controllerConnected: false,
  controllerSelected: false,
  controllerPlayable: false,
  controllerMoving: false,
  controllerSpeed: 0,
  controllerUpdatedAt: 0,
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

function buildRouteToPoint(dest: THREE.Vector3, isTerraceDest: boolean): THREE.Vector3[] {
  const onTerrace = liveCoords.yukiPos.y > 1.2;
  const stairBot = new THREE.Vector3(-6.9, 0, 2.8);
  const stairTop = new THREE.Vector3(-6.9, 2.2, -2.0);
  if (isTerraceDest && !onTerrace) {
    return [stairBot, stairTop, dest];
  }
  if (!isTerraceDest && onTerrace) {
    return [stairTop, stairBot, dest];
  }
  // If walking across the desk zone from behind or side, detour cleanly in front of the desk
  if (liveCoords.yukiPos.z < -1.5 && dest.z > 0.5 && Math.abs(liveCoords.yukiPos.x) < 2.5) {
    return [new THREE.Vector3(dest.x > 0 ? 3.2 : -3.2, 0, -0.5), dest];
  }
  return [dest];
}

export function commandAvatarLookAt(target: LookTarget, durationSec = 9): void {
  avatarAutonomy.lookTarget = target;
  avatarAutonomy.lookUntil = target === 'auto' ? 0 : performance.now() + durationSec * 1000;
}

/**
 * Dispatches direct ego-centric WASD / turn / jump steering inputs straight into Yuki's
 * 3D character controller (e.g. driven by ThinkStream's `<think>` reasoning loop).
 */
export function commandAvatarSteer(opts: {
  forward?: number;
  strafe?: number;
  turn?: number;
  sprint?: boolean;
  jump?: boolean;
  durationSec?: number;
  intent?: string;
}): void {
  const now = performance.now();
  const durationMs = THREE.MathUtils.clamp((opts.durationSec ?? 1.5) * 1000, 250, 5000);
  avatarAutonomy.route = [];
  avatarAutonomy.finalYaw = null;
  avatarAutonomy.activeEmote = 'idle';
  avatarAutonomy.autonomousInput.forward = THREE.MathUtils.clamp(opts.forward ?? 0, -1, 1);
  avatarAutonomy.autonomousInput.strafe = THREE.MathUtils.clamp(opts.strafe ?? 0, -1, 1);
  avatarAutonomy.autonomousInput.turn = THREE.MathUtils.clamp(opts.turn ?? 0, -1.8, 1.8);
  avatarAutonomy.autonomousInput.sprint = Boolean(opts.sprint);
  if (opts.jump) avatarAutonomy.autonomousInput.jumpQueued = true;
  avatarAutonomy.autonomousInput.until = now + durationMs;
  avatarAutonomy.lastThinkMotorAt = now;
  avatarAutonomy.nextWanderAt = Math.max(avatarAutonomy.nextWanderAt, now + 9500);
  if (opts.intent) {
    avatarAutonomy.currentIntent = opts.intent;
    avatarAutonomy.lastThinkAction = opts.intent;
  }
}

/**
 * Dispatches a 3D navigation displacement vector (dx, dz) — either world-space or
 * relative to Yuki's current heading — clamped safely onto walkable sanctuary floor.
 */
export function commandAvatarMoveVector(
  dx: number,
  dz: number,
  opts?: {
    relativeToHeading?: boolean;
    arriveEmote?: AvatarEmote;
    lookTarget?: LookTarget;
    intent?: string;
  },
): { targetX: number; targetZ: number } | null {
  const now = performance.now();
  let worldDx = dx;
  let worldDz = dz;
  if (opts?.relativeToHeading) {
    const yaw = liveCoords.yukiYaw;
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    // dx = strafe (+right / -left), dz = forward (+ahead / -back)
    worldDx = rightX * dx + fwdX * dz;
    worldDz = rightZ * dx + fwdZ * dz;
  }

  let targetX = liveCoords.yukiPos.x + worldDx;
  let targetZ = liveCoords.yukiPos.z + worldDz;

  // Keep target safely within the main deck or terrace bounds
  const r = Math.hypot(targetX, targetZ);
  if (r > 8.2 && liveCoords.yukiPos.y < 1.2) {
    const scale = 8.2 / r;
    targetX *= scale;
    targetZ *= scale;
  }
  const resolved = resolveCollisions(targetX, targetZ, liveCoords.yukiPos.y, 0.45);
  targetX = resolved.x;
  targetZ = resolved.z;

  const floorY = getFloorHeight(targetX, targetZ);
  if (floorY === null) return null;

  avatarAutonomy.autonomousInput.until = 0;
  avatarAutonomy.activeEmote = 'idle';
  avatarAutonomy.grabOnArrive = false;
  avatarAutonomy.targetArtifactId = null;
  avatarAutonomy.arriveEmote = opts?.arriveEmote ?? 'look_around';
  avatarAutonomy.finalYaw = null;
  avatarAutonomy.lastThinkMotorAt = now;
  avatarAutonomy.nextWanderAt = Math.max(avatarAutonomy.nextWanderAt, now + 9500);
  if (opts?.lookTarget) commandAvatarLookAt(opts.lookTarget, 8);
  if (opts?.intent) {
    avatarAutonomy.currentIntent = opts.intent;
    avatarAutonomy.lastThinkAction = opts.intent;
  }
  avatarAutonomy.route = buildRouteToPoint(new THREE.Vector3(targetX, floorY, targetZ), floorY > 1.2);
  return { targetX, targetZ };
}

/** Immediately halts Yuki's active autonomous route and WASD steering impulse. */
export function commandAvatarStop(intent = 'observing calmly'): void {
  const now = performance.now();
  avatarAutonomy.route = [];
  avatarAutonomy.autonomousInput.forward = 0;
  avatarAutonomy.autonomousInput.strafe = 0;
  avatarAutonomy.autonomousInput.turn = 0;
  avatarAutonomy.autonomousInput.sprint = false;
  avatarAutonomy.autonomousInput.jumpQueued = false;
  avatarAutonomy.autonomousInput.until = 0;
  avatarAutonomy.lastThinkMotorAt = now;
  avatarAutonomy.currentIntent = intent;
  avatarAutonomy.lastThinkAction = intent;
}

export function commandAvatarWander(): void {
  // Pick a safe scenic point around the obsidian deck or terrace
  const spots: Array<{ pos: [number, number, number]; intent: string; emote: AvatarEmote; look: LookTarget; terrace?: boolean }> = [
    { pos: [3.6, 0, 2.8], intent: 'exploring east deck', emote: 'look_around', look: 'auto' },
    { pos: [-3.5, 0, 3.2], intent: 'strolling near orbs', emote: 'look_around', look: 'orb' },
    { pos: [0.4, 0, 4.6], intent: 'admiring the horizon', emote: 'look_around', look: 'sky' },
    { pos: [-4.6, 0, -0.4], intent: 'wandering by stairs', emote: 'look_around', look: 'zohar' },
    { pos: [4.8, 0, -1.2], intent: 'checking out the skyline', emote: 'look_around', look: 'sky' },
    { pos: [0, 0, -1.15], intent: 'watching the workstation', emote: 'sit', look: 'screen' },
    { pos: [-6.9, 2.2, -3.4], intent: 'climbing to sky terrace', emote: 'look_around', look: 'sky', terrace: true },
  ];
  // Avoid picking a spot right next to Yuki's current position
  const candidates = spots.filter(
    (s) => Math.hypot(s.pos[0] - liveCoords.yukiPos.x, s.pos[2] - liveCoords.yukiPos.z) > 2.2,
  );
  const pick = (candidates.length > 0 ? candidates : spots)[Math.floor(Math.random() * (candidates.length || spots.length))];

  avatarAutonomy.activeEmote = 'idle';
  avatarAutonomy.grabOnArrive = false;
  avatarAutonomy.targetArtifactId = null;
  avatarAutonomy.arriveEmote = pick.emote;
  avatarAutonomy.finalYaw = null;
  avatarAutonomy.currentIntent = pick.intent;
  commandAvatarLookAt(pick.look, 10);
  avatarAutonomy.route = buildRouteToPoint(new THREE.Vector3(...pick.pos), Boolean(pick.terrace));
}

export function commandAvatarGoTo(target: WaypointId, opts?: { grab?: boolean; intent?: string }): void {
  // A new autonomous route supersedes stale joystick/keyboard values. Without this,
  // a latched playable input can make Yuki's frame loop cancel the route every frame.
  gameInput.x = 0;
  gameInput.y = 0;
  gameInput.sprint = false;
  gameInput.jumpQueued = false;
  avatarAutonomy.autonomousInput.forward = 0;
  avatarAutonomy.autonomousInput.strafe = 0;
  avatarAutonomy.autonomousInput.turn = 0;
  avatarAutonomy.autonomousInput.until = 0;
  if (target === 'wander') {
    commandAvatarWander();
    return;
  }

  avatarAutonomy.activeEmote = 'idle';
  avatarAutonomy.targetArtifactId = null;

  if (target === 'zohar') {
    const angle = Math.atan2(
      liveCoords.yukiPos.z - liveCoords.zoharPos.z,
      liveCoords.yukiPos.x - liveCoords.zoharPos.x,
    );
    const destX = THREE.MathUtils.clamp(liveCoords.zoharPos.x + Math.cos(angle) * 1.45, -7.8, 7.8);
    const destZ = THREE.MathUtils.clamp(liveCoords.zoharPos.z + Math.sin(angle) * 1.45, -7.8, 7.8);
    const dest = new THREE.Vector3(destX, 0, destZ);
    avatarAutonomy.grabOnArrive = false;
    avatarAutonomy.arriveEmote = 'wave';
    avatarAutonomy.finalYaw = Math.atan2(liveCoords.zoharPos.x - destX, liveCoords.zoharPos.z - destZ);
    avatarAutonomy.currentIntent = opts?.intent || 'walking to Zohar';
    commandAvatarLookAt('zohar', 12);
    avatarAutonomy.route = buildRouteToPoint(dest, false);
    return;
  }

  // Dynamic position tracking for the 3 grabbable physics artifacts
  const artifactMap: Partial<Record<WaypointId, string>> = {
    orb: 'quantum-orb',
    cube: 'holo-cube',
    prism: 'solar-prism',
  };
  const artId = artifactMap[target];
  if (artId) {
    const art = physicsArtifacts.find((a) => a.id === artId);
    if (art) {
      const dest = new THREE.Vector3(art.pos.x, 0, art.pos.z);
      avatarAutonomy.grabOnArrive = opts?.grab ?? true;
      avatarAutonomy.targetArtifactId = art.id;
      avatarAutonomy.arriveEmote = 'excited';
      avatarAutonomy.finalYaw = null;
      avatarAutonomy.currentIntent = opts?.intent || `inspecting ${art.label}`;
      commandAvatarLookAt(target as LookTarget, 10);
      avatarAutonomy.route = buildRouteToPoint(dest, art.pos.y > 1.2);
      return;
    }
  }

  const wp = WAYPOINTS[target];
  avatarAutonomy.grabOnArrive = opts?.grab ?? false;
  avatarAutonomy.arriveEmote = wp.arriveEmote ?? 'idle';
  avatarAutonomy.finalYaw = wp.faceYaw ?? null;
  avatarAutonomy.currentIntent = opts?.intent || `heading to ${wp.label}`;
  if (target === 'computer') commandAvatarLookAt('screen', 15);
  else if (target === 'terrace') commandAvatarLookAt('sky', 12);
  avatarAutonomy.route = buildRouteToPoint(new THREE.Vector3(...wp.pos), target === 'terrace');
}

export function commandAvatarEmote(emote: AvatarEmote, durationSec = 4.5): void {
  avatarAutonomy.activeEmote = emote;
  avatarAutonomy.emoteUntil =
    emote === 'sit' || emote === 'work' ? Infinity : performance.now() + durationSec * 1000;
  if (emote === 'look_around') avatarAutonomy.currentIntent = 'looking around';
  else if (emote === 'wave') avatarAutonomy.currentIntent = 'waving';
  else if (emote === 'excited') avatarAutonomy.currentIntent = 'celebrating';
  else if (emote === 'sit' || emote === 'work') avatarAutonomy.currentIntent = 'watching screen';
  if (emote === 'wave' || emote === 'excited') spatialAudio.playChime(660);
}

export function commandToggleGrab(holder: 'yuki' | 'zohar', preferredId?: string | null): void {
  const held = physicsArtifacts.find((p) => p.heldBy === holder);
  if (held && (!preferredId || held.id === preferredId)) {
    held.heldBy = null;
    const yaw = holder === 'yuki' ? liveCoords.yukiYaw : 0;
    held.vel.set(Math.sin(yaw) * 3.6, 3.0, Math.cos(yaw) * 3.6);
    spatialAudio.playChime(440);
    return;
  }
  const refPos = holder === 'yuki' ? liveCoords.yukiPos : liveCoords.zoharPos;
  let best: PhysicsArtifact | null = null;
  if (preferredId) {
    const exact = physicsArtifacts.find((p) => p.id === preferredId);
    if (exact && Math.hypot(exact.pos.x - refPos.x, exact.pos.z - refPos.z) < 3.4) {
      best = exact;
    }
  }
  if (!best) {
    let bestDist = 3.0;
    for (const p of physicsArtifacts) {
      const d = Math.hypot(p.pos.x - refPos.x, p.pos.z - refPos.z);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
  }
  if (best) {
    if (held) held.heldBy = null;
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
  liveCoords.yukiHeadYaw = 0;
  liveCoords.yukiHeadPitch = 0;
  avatarAutonomy.route = [];
  avatarAutonomy.autonomousInput.forward = 0;
  avatarAutonomy.autonomousInput.strafe = 0;
  avatarAutonomy.autonomousInput.turn = 0;
  avatarAutonomy.autonomousInput.sprint = false;
  avatarAutonomy.autonomousInput.jumpQueued = false;
  avatarAutonomy.autonomousInput.until = 0;
  avatarAutonomy.lastThinkAction = '';
  avatarAutonomy.activeEmote = 'idle';
  avatarAutonomy.currentIntent = 'ready';
  avatarAutonomy.lookTarget = 'auto';
}
