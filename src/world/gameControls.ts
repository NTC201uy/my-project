import * as THREE from 'three';

export type InteractionMode = 'play' | 'move' | 'orbit';
export type GizmoMode = 'translate' | 'rotate' | 'scale';
export type ControllableActor = 'yuki' | 'zohar';
export type SelectableId = 'yuki' | 'zohar' | 'computer' | string;

/**
 * Shared 60fps mutable input & spatial coordinates.
 * Read inside useFrame without triggering React re-renders.
 */
export const gameInput = {
  x: 0, // -1 left .. +1 right
  y: 0, // -1 back .. +1 forward
  sprint: false,
  jumpQueued: false,
};

export const liveCoords = {
  yukiPos: new THREE.Vector3(-1.45, 0, 0.75),
  yukiYaw: 0.22,
  zoharPos: new THREE.Vector3(1.55, 1.55, 0.65),
};

/** Keeps walking characters safely on the command deck, the 4 glass bridges, or the outer ring. */
export function isWalkable(x: number, z: number): boolean {
  const r = Math.hypot(x, z);
  if (r <= 9.25) return true; // Main Command Deck
  if (r >= 19.6 && r <= 22.8) return true; // Outer Sanctuary Ring
  if (r <= 22.5 && (Math.abs(x) <= 1.25 || Math.abs(z) <= 1.25)) return true; // 4 Sweeping Walkways
  return false;
}

export function resetWorldCoords(): void {
  liveCoords.yukiPos.set(-1.45, 0, 0.75);
  liveCoords.yukiYaw = 0.22;
  liveCoords.zoharPos.set(1.55, 1.55, 0.65);
}
