import { forwardRef, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { edgePresence } from '../newtech/edgePresence';
import { gameInput, liveCoords } from './physicsAndNav';

interface ZoharAvatarProps {
  speaking: boolean;
  thinking: boolean;
  watchingVision: boolean;
  yukiConnected: boolean;
  playable: boolean;
  followYuki: boolean;
  selectable: boolean;
  selected: boolean;
  onSelect: (obj: THREE.Object3D) => void;
  memoryCount: number;
  getVocalAmplitude: () => number;
}

const ZoharAvatar = forwardRef<THREE.Group, ZoharAvatarProps>(function ZoharAvatar(
  {
    speaking,
    thinking,
    watchingVision,
    yukiConnected,
    playable,
    followYuki,
    selectable,
    selected,
    onSelect,
    memoryCount,
    getVocalAmplitude,
  },
  forwardedRef,
) {
  const { camera } = useThree();
  const localRef = useRef<THREE.Group | null>(null);
  const setRefs = (n: THREE.Group | null) => {
    localRef.current = n;
    if (typeof forwardedRef === 'function') forwardedRef(n);
    else if (forwardedRef) forwardedRef.current = n;
  };

  const ring1 = useRef<THREE.Mesh>(null);
  const ring2 = useRef<THREE.Mesh>(null);
  const ring3 = useRef<THREE.Mesh>(null);
  const core = useRef<THREE.Mesh>(null);
  const motes = useRef<THREE.Group>(null);
  const fwd = useRef(new THREE.Vector3());
  const right = useRef(new THREE.Vector3());
  const targetY = useRef(1.55);

  const motePositions = useMemo(() => {
    const count = Math.max(4, Math.min(14, memoryCount || 4));
    return Array.from({ length: count }, (_, idx) => {
      const a = (idx / count) * Math.PI * 2;
      const r = 0.56 + (idx % 3) * 0.08;
      return [Math.cos(a) * r, ((idx % 5) - 2) * 0.08, Math.sin(a) * r] as [number, number, number];
    });
  }, [memoryCount]);

  useFrame(({ clock }, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime;
    const amp = getVocalAmplitude();
    const spin = thinking ? 2.6 : speaking || amp > 0.05 ? 1.9 : playable ? 1.4 : 0.75;

    if (ring1.current) {
      ring1.current.rotation.x += dt * 0.65 * spin;
      ring1.current.rotation.y += dt * 0.95 * spin;
    }
    if (ring2.current) {
      ring2.current.rotation.y -= dt * 0.8 * spin;
      ring2.current.rotation.z += dt * 0.55 * spin;
    }
    if (ring3.current) ring3.current.rotation.z -= dt * 0.45 * spin;
    if (core.current) {
      const pulse = 1 + (amp > 0.02 ? amp * 0.32 : speaking ? Math.abs(Math.sin(t * 10)) * 0.18 : Math.sin(t * 2.2) * 0.05);
      core.current.scale.setScalar(pulse);
    }
    if (motes.current) motes.current.rotation.y += dt * 0.4;

    const root = localRef.current;
    if (!root) return;

    if (playable) {
      const mag = Math.min(1, Math.hypot(gameInput.x, gameInput.y));
      if (mag > 0.06) {
        camera.getWorldDirection(fwd.current);
        fwd.current.y = 0;
        if (fwd.current.lengthSq() < 0.0001) fwd.current.set(0, 0, -1);
        fwd.current.normalize();
        right.current.set(-fwd.current.z, 0, fwd.current.x);

        const spd = (gameInput.sprint ? 8.5 : 5.2) * mag;
        const nx = root.position.x + (fwd.current.x * gameInput.y + right.current.x * gameInput.x) * spd * dt;
        const nz = root.position.z + (fwd.current.z * gameInput.y + right.current.z * gameInput.x) * spd * dt;
        if (Math.hypot(nx, nz) <= 23.5) {
          root.position.x = nx;
          root.position.z = nz;
        }
      }
      if (gameInput.jumpQueued) {
        targetY.current = targetY.current > 2.6 ? 1.55 : 3.4;
        gameInput.jumpQueued = false;
      }
      root.position.y += (targetY.current + Math.sin(t * 2.2) * 0.12 - root.position.y) * 0.1;
    } else if (followYuki && yukiConnected) {
      const yaw = liveCoords.yukiYaw;
      const sx = liveCoords.yukiPos.x - Math.cos(yaw) * 1.15 - Math.sin(yaw) * 0.6;
      const sz = liveCoords.yukiPos.z + Math.sin(yaw) * 1.15 - Math.cos(yaw) * 0.6;
      const sy = liveCoords.yukiPos.y + 1.65 + Math.sin(t * 2.1) * 0.12;
      root.position.x += (sx - root.position.x) * Math.min(1, dt * 3.8);
      root.position.y += (sy - root.position.y) * Math.min(1, dt * 4.2);
      root.position.z += (sz - root.position.z) * Math.min(1, dt * 3.8);
    } else if (!selected) {
      root.position.y = 1.55 + Math.sin(t * 1.7) * 0.09;
    }

    const gazeYawOffset = edgePresence.active ? edgePresence.gazeX * 0.55 : 0;
    const gazePitchOffset = edgePresence.active ? -edgePresence.gazeY * 0.35 : 0;
    const lookYaw = (watchingVision ? -2.4 : yukiConnected ? 0.85 : 0.2) + gazeYawOffset;
    root.rotation.y += (lookYaw - root.rotation.y) * 0.08;
    root.rotation.x += (gazePitchOffset - root.rotation.x) * 0.08;
    liveCoords.zoharPos.copy(root.position);
  });

  return (
    <group
      ref={setRefs}
      name="zohar"
      position={[-1.35, 1.55, 0.75]}
      onClick={(e) => {
        if (!selectable || !localRef.current) return;
        e.stopPropagation();
        onSelect(localRef.current);
      }}
    >
      <mesh ref={core} castShadow>
        <icosahedronGeometry args={[0.21, 1]} />
        <meshStandardMaterial
          color="#0ea5e9"
          emissive="#38bdf8"
          emissiveIntensity={speaking ? 2.8 : thinking ? 2.2 : 1.4}
          roughness={0.12}
          metalness={0.75}
        />
      </mesh>
      <mesh position={[0, 0, 0.2]}>
        <sphereGeometry args={[0.065, 16, 16]} />
        <meshBasicMaterial color={watchingVision ? [3.2, 2.4, 0.8] : [2.4, 1.9, 0.7]} toneMapped={false} />
      </mesh>
      <mesh ref={ring1}>
        <torusGeometry args={[0.36, 0.017, 14, 64]} />
        <meshStandardMaterial color="#fbbf24" emissive="#f59e0b" emissiveIntensity={1.2} metalness={0.9} roughness={0.18} />
      </mesh>
      <mesh ref={ring2} rotation={[Math.PI / 3, 0, 0]}>
        <torusGeometry args={[0.45, 0.013, 12, 64]} />
        <meshBasicMaterial color={selected ? [2.8, 1.0, 3.0] : [0.55, 2.0, 3.1]} toneMapped={false} />
      </mesh>
      <mesh ref={ring3} rotation={[-Math.PI / 4, Math.PI / 4, 0]}>
        <torusGeometry args={[0.53, 0.009, 12, 64]} />
        <meshBasicMaterial color="#a5f3fc" transparent opacity={0.35} />
      </mesh>

      <group ref={motes}>
        {motePositions.map((pos, idx) => (
          <mesh key={idx} position={pos}>
            <octahedronGeometry args={[0.03, 0]} />
            <meshBasicMaterial color={idx % 2 === 0 ? [0.6, 2.3, 3.2] : [2.8, 2.1, 0.7]} toneMapped={false} />
          </mesh>
        ))}
      </group>

      <pointLight color="#38bdf8" intensity={speaking ? 2.8 : 1.5} distance={6} />

      <Html position={[0, 0.72, 0]} center distanceFactor={6.5} zIndexRange={[5, 0]}>
        <div
          className={`pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap backdrop-blur-md transition ${
            selected || playable
              ? 'border-sky-300 bg-sky-500/35 text-white'
              : speaking || thinking
                ? 'border-sky-300/60 bg-sky-500/30 text-white'
                : 'border-white/15 bg-black/50 text-sky-100/90'
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${thinking ? 'bg-amber-300' : speaking ? 'bg-sky-300' : 'bg-cyan-400'}`} />
          Zohar (AI #1){playable ? ' · P1' : thinking ? ' · thinking' : speaking ? ' · speaking' : ''}
        </div>
      </Html>
    </group>
  );
});

export default ZoharAvatar;
