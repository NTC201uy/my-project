import { forwardRef, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { gameInput, liveCoords } from './gameControls';

interface ZoharEntityProps {
  speaking: boolean;
  thinking: boolean;
  watchingVision: boolean;
  talkingToYuki: boolean;
  playable: boolean;
  followYuki: boolean;
  selectable: boolean;
  selected: boolean;
  onSelect: (obj: THREE.Object3D) => void;
  memoryCount: number;
}

/**
 * Zohar — the living app entity & Yuki's partner in crime.
 * - Flies faithfully beside Yuki's shoulder when you walk in Play mode (companion AI!)
 * - Becomes directly flyable when you switch control to Zohar
 * - Selectable & movable anywhere in Move 3D mode
 * - HDR glowing core & rings bloom cinematically
 */
const ZoharEntity = forwardRef<THREE.Group, ZoharEntityProps>(function ZoharEntity(
  {
    speaking,
    thinking,
    watchingVision,
    talkingToYuki,
    playable,
    followYuki,
    selectable,
    selected,
    onSelect,
    memoryCount,
  },
  forwardedRef,
) {
  const { camera } = useThree();
  const localRef = useRef<THREE.Group | null>(null);
  const setRefs = (node: THREE.Group | null) => {
    localRef.current = node;
    if (typeof forwardedRef === 'function') forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const ring1Ref = useRef<THREE.Mesh>(null);
  const ring2Ref = useRef<THREE.Mesh>(null);
  const ring3Ref = useRef<THREE.Mesh>(null);
  const coreRef = useRef<THREE.Mesh>(null);
  const motesRef = useRef<THREE.Group>(null);
  const forwardVec = useRef(new THREE.Vector3());
  const rightVec = useRef(new THREE.Vector3());
  const goalPos = useRef(new THREE.Vector3(1.55, 1.55, 0.65));

  const motePositions = useMemo(() => {
    const count = Math.max(3, Math.min(14, memoryCount || 3));
    return Array.from({ length: count }, (_, idx) => {
      const angle = (idx / count) * Math.PI * 2;
      const radius = 0.54 + (idx % 3) * 0.08;
      const height = ((idx % 5) - 2) * 0.08;
      return [Math.cos(angle) * radius, height, Math.sin(angle) * radius] as [number, number, number];
    });
  }, [memoryCount]);

  useFrame(({ clock }, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime;
    const speed = thinking ? 2.6 : speaking ? 1.8 : playable ? 1.5 : 0.75;

    if (ring1Ref.current) {
      ring1Ref.current.rotation.x += dt * 0.65 * speed;
      ring1Ref.current.rotation.y += dt * 0.95 * speed;
    }
    if (ring2Ref.current) {
      ring2Ref.current.rotation.y -= dt * 0.8 * speed;
      ring2Ref.current.rotation.z += dt * 0.55 * speed;
    }
    if (ring3Ref.current) {
      ring3Ref.current.rotation.z -= dt * 0.45 * speed;
    }
    if (coreRef.current) {
      const pulse = 1 + (speaking ? Math.abs(Math.sin(t * 10)) * 0.18 : Math.sin(t * 2.2) * 0.05);
      coreRef.current.scale.setScalar(pulse);
    }
    if (motesRef.current) {
      motesRef.current.rotation.y += dt * 0.4;
    }

    const root = localRef.current;
    if (!root) return;

    if (playable) {
      const ix = gameInput.x;
      const iy = gameInput.y;
      const mag = Math.min(1, Math.hypot(ix, iy));
      if (mag > 0.06) {
        camera.getWorldDirection(forwardVec.current);
        forwardVec.current.y = 0;
        if (forwardVec.current.lengthSq() < 0.0001) forwardVec.current.set(0, 0, -1);
        forwardVec.current.normalize();
        rightVec.current.set(-forwardVec.current.z, 0, forwardVec.current.x);

        const flySpeed = (gameInput.sprint ? 8.5 : 5.2) * mag;
        const nextX = root.position.x + (forwardVec.current.x * iy + rightVec.current.x * ix) * flySpeed * dt;
        const nextZ = root.position.z + (forwardVec.current.z * iy + rightVec.current.z * ix) * flySpeed * dt;
        if (Math.hypot(nextX, nextZ) <= 23.5) {
          root.position.x = nextX;
          root.position.z = nextZ;
        }
      }
      if (gameInput.jumpQueued) {
        goalPos.current.y = goalPos.current.y > 2.6 ? 1.55 : 3.2;
        gameInput.jumpQueued = false;
      }
      root.position.y += (goalPos.current.y + Math.sin(t * 2.2) * 0.12 - root.position.y) * 0.1;
    } else if (followYuki) {
      // Smooth sci-fi drone companion following Yuki's right-rear shoulder!
      const yaw = liveCoords.yukiYaw;
      const shoulderX = liveCoords.yukiPos.x + Math.cos(yaw) * 1.15 - Math.sin(yaw) * 0.65;
      const shoulderZ = liveCoords.yukiPos.z - Math.sin(yaw) * 1.15 - Math.cos(yaw) * 0.65;
      const shoulderY = liveCoords.yukiPos.y + 1.65 + Math.sin(t * 2.1) * 0.12;
      root.position.x += (shoulderX - root.position.x) * Math.min(1, dt * 3.8);
      root.position.y += (shoulderY - root.position.y) * Math.min(1, dt * 4.2);
      root.position.z += (shoulderZ - root.position.z) * Math.min(1, dt * 3.8);
    } else if (!selected) {
      // Gentle hover bob when stationary in studio/orbit mode
      root.position.y = Math.max(0.8, root.position.y) + Math.sin(t * 1.8) * 0.0018;
    }

    const targetRotY = talkingToYuki ? -1.15 : watchingVision ? 2.45 : -0.25;
    root.rotation.y += (targetRotY - root.rotation.y) * 0.06;
    liveCoords.zoharPos.copy(root.position);
  });

  return (
    <group
      ref={setRefs}
      name="zohar"
      position={[1.55, 1.55, 0.65]}
      onClick={(e) => {
        if (!selectable || !localRef.current) return;
        e.stopPropagation();
        onSelect(localRef.current);
      }}
    >
      {/* HDR Core Crystal */}
      <mesh ref={coreRef} castShadow>
        <icosahedronGeometry args={[0.2, 1]} />
        <meshStandardMaterial
          color="#0ea5e9"
          emissive="#38bdf8"
          emissiveIntensity={speaking ? 2.8 : thinking ? 2.2 : 1.4}
          roughness={0.12}
          metalness={0.75}
        />
      </mesh>

      {/* HDR Optical Vision Lens */}
      <mesh position={[0, 0, 0.195]}>
        <sphereGeometry args={[0.062, 16, 16]} />
        <meshBasicMaterial
          color={watchingVision ? [3.2, 2.4, 0.8] : [2.4, 1.9, 0.7]}
          toneMapped={false}
        />
      </mesh>

      {/* Counter-rotating HDR Gold & Cyan Rings */}
      <mesh ref={ring1Ref}>
        <torusGeometry args={[0.35, 0.017, 14, 64]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#f59e0b"
          emissiveIntensity={1.2}
          metalness={0.9}
          roughness={0.18}
        />
      </mesh>
      <mesh ref={ring2Ref} rotation={[Math.PI / 3, 0, 0]}>
        <torusGeometry args={[0.44, 0.013, 12, 64]} />
        <meshBasicMaterial
          color={selected ? [2.8, 1.0, 3.0] : [0.55, 2.0, 3.1]}
          toneMapped={false}
        />
      </mesh>
      <mesh ref={ring3Ref} rotation={[-Math.PI / 4, Math.PI / 4, 0]}>
        <torusGeometry args={[0.52, 0.009, 12, 64]} />
        <meshBasicMaterial color="#a5f3fc" transparent opacity={0.35} />
      </mesh>

      {/* Orbiting HDR Memory Motes */}
      <group ref={motesRef}>
        {motePositions.map((pos, idx) => (
          <mesh key={idx} position={pos}>
            <octahedronGeometry args={[0.03, 0]} />
            <meshBasicMaterial
              color={idx % 2 === 0 ? [0.6, 2.3, 3.2] : [2.8, 2.1, 0.7]}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>

      <pointLight color="#38bdf8" intensity={speaking ? 2.6 : 1.4} distance={5.5} />

      <Html position={[0, 0.68, 0]} center distanceFactor={6.5} zIndexRange={[5, 0]}>
        <div
          className={`pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap backdrop-blur-md transition ${
            selected || playable
              ? 'border-sky-300 bg-sky-500/35 text-white'
              : speaking || thinking
                ? 'border-sky-300/60 bg-sky-500/30 text-white'
                : 'border-white/15 bg-black/45 text-sky-100/90'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              thinking ? 'bg-amber-300' : speaking ? 'bg-sky-300' : 'bg-cyan-400'
            }`}
          />
          Zohar{playable ? ' · P1' : selected ? ' · moving' : ` · ${memoryCount}`}
        </div>
      </Html>
    </group>
  );
});

export default ZoharEntity;
