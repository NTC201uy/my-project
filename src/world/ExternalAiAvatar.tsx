import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';

interface ExternalAiAvatarProps {
  visible: boolean;
  name: string;
  speaking: boolean;
  thinking: boolean;
  watchingVision: boolean;
}

/**
 * Dimensional Portal + Holographic 3D Avatar for an External AI that entered
 * Yuki's world through an MCP connector!
 */
export default function ExternalAiAvatar({
  visible,
  name,
  speaking,
  thinking,
  watchingVision,
}: ExternalAiAvatarProps) {
  const portalRingRef = useRef<THREE.Mesh>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const haloRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }, delta) => {
    if (!visible) return;
    const t = clock.elapsedTime;
    if (portalRingRef.current) {
      portalRingRef.current.rotation.z += delta * 1.4;
    }
    if (haloRef.current) {
      haloRef.current.rotation.y += delta * (speaking ? 2.4 : 0.9);
      haloRef.current.rotation.x = Math.sin(t * 1.5) * 0.3;
    }
    if (bodyRef.current) {
      bodyRef.current.position.y = 0.08 + Math.sin(t * 2.0) * 0.05;
      const targetYaw = watchingVision ? -2.2 : -0.95;
      bodyRef.current.rotation.y += (targetYaw - bodyRef.current.rotation.y) * 0.06;
    }
  });

  if (!visible) return null;

  return (
    <group position={[2.65, 0, 1.85]}>
      {/* Glowing Emerald-Gold Dimensional MCP Arrival Portal */}
      <mesh ref={portalRingRef} position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.62, 0.78, 48]} />
        <meshBasicMaterial color={[0.45, 2.8, 1.65]} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.62, 32]} />
        <meshBasicMaterial color="#065f46" transparent opacity={0.45} side={THREE.DoubleSide} />
      </mesh>

      {/* Materialized External AI Entity */}
      <group ref={bodyRef}>
        {/* Holographic Sculpted Torso */}
        <mesh position={[0, 0.88, 0]} castShadow>
          <cylinderGeometry args={[0.18, 0.28, 0.88, 24]} />
          <meshStandardMaterial
            color="#064e3b"
            emissive="#10b981"
            emissiveIntensity={speaking ? 1.8 : 0.7}
            roughness={0.2}
            metalness={0.75}
            transparent
            opacity={0.9}
          />
        </mesh>

        {/* Sculpted Visor Head */}
        <group position={[0, 1.54, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.27, 28, 28]} />
            <meshStandardMaterial color="#0f172a" metalness={0.85} roughness={0.18} />
          </mesh>
          {/* Glowing Visor Bar */}
          <mesh position={[0, 0.02, 0.22]}>
            <boxGeometry args={[0.3, 0.075, 0.08]} />
            <meshBasicMaterial
              color={speaking ? [1.2, 3.2, 2.0] : [0.5, 2.5, 1.7]}
              toneMapped={false}
            />
          </mesh>
          {/* Floating MCP Crown Halo */}
          <mesh ref={haloRef} position={[0, 0.36, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.25, 0.02, 10, 40]} />
            <meshBasicMaterial color={[2.8, 2.1, 0.6]} toneMapped={false} />
          </mesh>
        </group>
      </group>

      <pointLight position={[0, 1.4, 0]} color="#34d399" intensity={speaking ? 2.6 : 1.2} distance={5} />

      <Html position={[0, 2.25, 0]} center distanceFactor={6.5} zIndexRange={[5, 0]}>
        <div
          className={`pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap backdrop-blur-md transition ${
            speaking
              ? 'border-emerald-300 bg-emerald-500/35 text-white'
              : 'border-emerald-400/30 bg-black/55 text-emerald-100'
          }`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
          {name} (MCP){thinking ? ' · thinking' : speaking ? ' · speaking' : ''}
        </div>
      </Html>
    </group>
  );
}
