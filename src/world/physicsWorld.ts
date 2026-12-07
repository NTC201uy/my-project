import * as THREE from 'three';

export interface RigidBodyProp {
  id: string;
  label: string;
  shape: 'orb' | 'cube' | 'prism';
  color: [number, number, number];
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  heldBy: 'yuki' | null;
}

/**
 * Computes exact walkable floor height at (x, z), including the grand glowing
 * staircase rising from y=0 to the elevated Sky Terrace (y=2.2m).
 */
export function getFloorHeight(x: number, z: number): number | null {
  // 1. Elevated Sky Terrace Balcony (West-Northwest overlook, y = 2.2)
  if (x >= -9.0 && x <= -5.2 && z >= -6.4 && z <= -1.8) {
    return 2.2;
  }

  // 2. Walkable Illuminated Stair Ramp climbing from z = +2.4 (y=0) up to z = -1.8 (y=2.2)
  if (x >= -8.0 && x <= -5.8 && z > -1.8 && z <= 2.6) {
    const t = THREE.MathUtils.clamp((2.6 - z) / 4.4, 0, 1);
    return t * 2.2;
  }

  // 3. Main Command Deck (radius 9.3m)
  const r = Math.hypot(x, z);
  if (r <= 9.3) return 0;

  // 4. Outer Sanctuary Ring (radius 19.6m..22.8m)
  if (r >= 19.6 && r <= 22.8) return 0;

  // 5. Four Sweeping Glass Walkways
  if (r <= 22.5 && (Math.abs(x) <= 1.25 || Math.abs(z) <= 1.25)) return 0;

  return null;
}

interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

// Solid furniture obstacles on the main deck (Computer Desk + PC Tower)
const SOLID_BOXES: BoxCollider[] = [
  { minX: -2.4, maxX: 2.35, minZ: -3.45, maxZ: -1.8 }, // Giant Curved Desk
  { minX: 2.3, maxX: 3.1, minZ: -3.15, maxZ: -2.05 }, // Illuminated PC Tower
];

/**
 * Pushes a moving character smoothly out of solid desk/tower colliders
 * so they slide around furniture like a real 3D game.
 */
export function resolveCollisions(
  x: number,
  z: number,
  y: number,
  radius = 0.38,
): { x: number; z: number } {
  let outX = x;
  let outZ = z;

  // Only collide with main-deck furniture when near deck height
  if (y < 1.8) {
    for (const box of SOLID_BOXES) {
      const closestX = THREE.MathUtils.clamp(outX, box.minX, box.maxX);
      const closestZ = THREE.MathUtils.clamp(outZ, box.minZ, box.maxZ);
      const dx = outX - closestX;
      const dz = outZ - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = radius - dist;
          outX += (dx / dist) * push;
          outZ += (dz / dist) * push;
        } else {
          // Inside box: push toward nearest front edge (+Z)
          outZ = box.maxZ + radius;
        }
      }
    }
  }

  return { x: outX, z: outZ };
}

/** Shared live rigid-body interactive props (zero React re-renders at 60fps). */
export const physicsProps: RigidBodyProp[] = [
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
    pos: new THREE.Vector3(2.4, 0.26, 2.0),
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

export function findNearestProp(x: number, z: number, maxDist = 2.2): RigidBodyProp | null {
  let best: RigidBodyProp | null = null;
  let bestD = maxDist;
  for (const p of physicsProps) {
    const d = Math.hypot(p.pos.x - x, p.pos.z - z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

export function getHeldProp(holder: 'yuki'): RigidBodyProp | null {
  return physicsProps.find((p) => p.heldBy === holder) ?? null;
}

export function stepPhysicsProps(
  dt: number,
  yukiPos: THREE.Vector3,
  yukiYaw: number,
): void {
  const stepDt = Math.min(dt, 0.04);
  for (const p of physicsProps) {
    if (p.heldBy === 'yuki') {
      // Smoothly float right in front of Yuki's hands
      const handX = yukiPos.x + Math.sin(yukiYaw) * 0.58;
      const handZ = yukiPos.z + Math.cos(yukiYaw) * 0.58;
      const handY = yukiPos.y + 1.05;
      p.pos.lerp(new THREE.Vector3(handX, handY, handZ), 0.35);
      p.vel.set(0, 0, 0);
      continue;
    }

    // Gravity & velocity integration
    p.vel.y -= 13.5 * stepDt;
    p.pos.addScaledVector(p.vel, stepDt);

    const floorY = getFloorHeight(p.pos.x, p.pos.z) ?? 0;
    if (p.pos.y < floorY + p.radius) {
      p.pos.y = floorY + p.radius;
      if (Math.abs(p.vel.y) > 0.6) {
        p.vel.y = -p.vel.y * 0.52; // Crisp elastic bounce!
      } else {
        p.vel.y = 0;
      }
      // Floor rolling friction
      p.vel.x *= 0.88;
      p.vel.z *= 0.88;
    }

    // Keep inside deck radius
    const r = Math.hypot(p.pos.x, p.pos.z);
    if (r > 8.8) {
      const scale = 8.8 / r;
      p.pos.x *= scale;
      p.pos.z *= scale;
      p.vel.x *= -0.5;
      p.vel.z *= -0.5;
    }

    // Solid collision with desk
    const resolved = resolveCollisions(p.pos.x, p.pos.z, p.pos.y, p.radius);
    p.pos.x = resolved.x;
    p.pos.z = resolved.z;
  }
}
