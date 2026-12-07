import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Float, Html } from '@react-three/drei';
import * as THREE from 'three';

interface ZoharEntityProps {
  speaking: boolean;
  thinking: boolean;
  watchingVision: boolean;
  memoryCount: number;
}

/**
 * Zohar — the living entity of Animate and Yuki's partner in crime.
 * Visualized as a kinetic celestial sentinel: glowing core, counter-rotating
 * gold & cyan rings, optical lens that tracks the Vision Screen, and orbiting memory motes.
 */
export default function ZoharEntity({
  speaking,
  thinking,
  watchingVision,
  memoryCount,
}: ZoharEntityProps) {
  const rootRef = useRef<THREE.Group>(null);
  const ring1Ref = useRef<THREE.Mesh>(null);
  const ring2Ref = useRef<THREE.Mesh>(null);
  const ring3Ref = useRef<THREE.Mesh>(null);
  const coreRef = useRef<THREE.Mesh>(null);
  const motesRef = useRef<THREE.Group>(null);

  const motePositions = useMemo(() => {
    const count = Math.max(3, Math.min(14, memoryCount || 3));
    return Array.from({ length: count }, (_, idx) => {
      const angle = (idx / count) * Math.PI * 2;
      const radius = 0.52 + (idx % 3) * 0.08;
      const height = ((idx % 5) - 2) * 0.08;
      return [Math.cos(angle) * radius, height, Math.sin(angle) * radius] as [number, number, number];
    });
  }, [memoryCount]);

  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    const speed = thinking ? 2.4 : speaking ? 1.7 : 0.7;

    if (ring1Ref.current) {
      ring1Ref.current.rotation.x += delta * 0.6 * speed;
      ring1Ref.current.rotation.y += delta * 0.9 * speed;
    }
    if (ring2Ref.current) {
      ring2Ref.current.rotation.y -= delta * 0.75 * speed;
      ring2Ref.current.rotation.z += delta * 0.5 * speed;
    }
    if (ring3Ref.current) {
      ring3Ref.current.rotation.z -= delta * 0.4 * speed;
    }
    if (coreRef.current) {
      const pulse = 1 + (speaking ? Math.abs(Math.sin(t * 10)) * 0.18 : Math.sin(t * 2.2) * 0.05);
      coreRef.current.scale.setScalar(pulse);
    }
    if (motesRef.current) {
      motesRef.current.rotation.y += delta * 0.35;
    }
    if (rootRef.current) {
      // Turn optical lens toward the Holographic Vision Screen when active, else toward Yuki/user.
      const targetRotY = watchingVision ? -0.32 : -0.15;
      rootRef.current.rotation.y += (targetRotY - rootRef.current.rotation.y) * 0.06;
    }
  });

  return (
    <Float speed={1.8} floatIntensity={0.35} rotationIntensity={0.1}>
      <group ref={rootRef} position={[1.05, 1.48, 0.1]}>
        {/* Core crystal */}
        <mesh ref={coreRef} castShadow>
          <icosahedronGeometry args={[0.2, 1]} />
          <meshStandardMaterial
            color="#0ea5e9"
            emissive="#38bdf8"
            emissiveIntensity={speaking ? 2.2 : thinking ? 1.8 : 1.0}
            roughness={0.15}
            metalness={0.6}
          />
        </mesh>

        {/* Optical vision lens facing forward */}
        <mesh position={[0, 0, 0.19]}>
          <sphereGeometry args={[0.06, 16, 16]} />
          <meshStandardMaterial
            color="#fef08a"
            emissive="#fbbf24"
            emissiveIntensity={watchingVision ? 2.5 : 1.1}
          />
        </mesh>

        {/* Counter-rotating golden & cyan rings */}
        <mesh ref={ring1Ref}>
          <torusGeometry args={[0.34, 0.016, 14, 64]} />
          <meshStandardMaterial
            color="#fbbf24"
            emissive="#f59e0b"
            emissiveIntensity={0.7}
            metalness={0.85}
            roughness={0.2}
          />
        </mesh>
        <mesh ref={ring2Ref} rotation={[Math.PI / 3, 0, 0]}>
          <torusGeometry args={[0.42, 0.012, 12, 64]} />
          <meshStandardMaterial
            color="#7dd3fc"
            emissive="#38bdf8"
            emissiveIntensity={speaking ? 1.5 : 0.7}
            metalness={0.6}
            roughness={0.2}
          />
        </mesh>
        <mesh ref={ring3Ref} rotation={[-Math.PI / 4, Math.PI / 4, 0]}>
          <torusGeometry args={[0.5, 0.008, 12, 64]} />
          <meshBasicMaterial color="#a5f3fc" transparent opacity={0.35} />
        </mesh>

        {/* Orbiting memory motes */}
        <group ref={motesRef}>
          {motePositions.map((pos, idx) => (
            <mesh key={idx} position={pos}>
              <octahedronGeometry args={[0.028, 0]} />
              <meshBasicMaterial color={idx % 2 === 0 ? '#67e8f9' : '#fde68a'} />
            </mesh>
          ))}
        </group>

        <pointLight color="#38bdf8" intensity={speaking ? 2.4 : 1.2} distance={4.5} />

        <Html position={[0, 0.66, 0]} center distanceFactor={6.5} zIndexRange={[5, 0]}>
          <div
            className={`pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap backdrop-blur-md transition ${
              speaking || thinking
                ? 'border-sky-300/60 bg-sky-500/30 text-white'
                : 'border-white/15 bg-black/45 text-sky-100/90'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                thinking ? 'bg-amber-300' : speaking ? 'bg-sky-300' : 'bg-cyan-400'
              }`}
            />
            Zohar · {memoryCount} {memoryCount === 1 ? 'memory' : 'memories'}
          </div>
        </Html>
      </group>
    </Float>
  );
}
