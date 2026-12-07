import { useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows, Float, Html, OrbitControls, Sparkles, Stars } from '@react-three/drei';
import type { Group, Mesh } from 'three';
import { CHARACTERS } from '../../shared/characters';
import type { CharacterId } from '../../shared/types';

interface WorldProps {
  speaking: CharacterId | null;
  thinking: CharacterId | null;
  memoryCount: number;
}

interface AvatarProps {
  id: CharacterId;
  position: [number, number, number];
  facing: number;
  speaking: boolean;
  thinking: boolean;
}

function Avatar({ id, position, facing, speaking, thinking }: AvatarProps) {
  const root = useRef<Group>(null);
  const head = useRef<Group>(null);
  const mouth = useRef<Mesh>(null);
  const eyeLeft = useRef<Mesh>(null);
  const eyeRight = useRef<Mesh>(null);
  const halo = useRef<Mesh>(null);
  const offset = id === 'yuki' ? 0 : 1.7;
  const profile = CHARACTERS[id];
  const isYuki = id === 'yuki';

  useFrame(({ clock }) => {
    const t = clock.elapsedTime + offset;
    if (root.current) {
      const bounce = speaking ? Math.abs(Math.sin(t * 7)) * 0.05 : 0;
      root.current.position.y = position[1] + Math.sin(t * 1.6) * 0.04 + bounce;
    }
    if (head.current) {
      head.current.rotation.z = thinking ? Math.sin(t * 2.2) * 0.14 : Math.sin(t * 0.8) * 0.03;
      head.current.rotation.x = speaking ? Math.sin(t * 5) * 0.05 : 0;
    }
    // Placeholder mouth movement. TODO (Later): drive this from real lip-sync visemes.
    if (mouth.current) {
      const open = speaking ? 0.35 + Math.abs(Math.sin(t * 13)) * 1.1 : 0.3;
      mouth.current.scale.y += (open - mouth.current.scale.y) * 0.4;
    }
    const blink = t % 4.2 < 0.12 ? 0.1 : 1;
    if (eyeLeft.current) eyeLeft.current.scale.y = blink;
    if (eyeRight.current) eyeRight.current.scale.y = blink;
    if (halo.current) halo.current.rotation.z = t * 0.6;
  });

  const skin = isYuki ? '#ffe4d6' : '#e6fffb';

  return (
    <group ref={root} position={position} rotation={[0, facing, 0]}>
      {/* Body */}
      <mesh position={[0, 0.55, 0]} castShadow>
        <capsuleGeometry args={[0.32, 0.5, 8, 24]} />
        <meshStandardMaterial
          color={profile.color}
          roughness={0.45}
          emissive={profile.color}
          emissiveIntensity={speaking ? 0.35 : 0.08}
        />
      </mesh>

      {/* Head */}
      <group ref={head} position={[0, 1.35, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[0.38, 32, 32]} />
          <meshStandardMaterial color={skin} roughness={0.6} />
        </mesh>

        <mesh ref={eyeLeft} position={[-0.13, 0.04, 0.34]}>
          <sphereGeometry args={[0.05, 16, 16]} />
          <meshStandardMaterial color="#1f1535" />
        </mesh>
        <mesh ref={eyeRight} position={[0.13, 0.04, 0.34]}>
          <sphereGeometry args={[0.05, 16, 16]} />
          <meshStandardMaterial color="#1f1535" />
        </mesh>

        <mesh ref={mouth} position={[0, -0.13, 0.355]} scale={[1.4, 0.3, 0.6]}>
          <sphereGeometry args={[0.05, 16, 16]} />
          <meshStandardMaterial color="#7f1d3a" />
        </mesh>

        {isYuki ? (
          <>
            {/* Cheeks */}
            <mesh position={[-0.21, -0.07, 0.29]}>
              <sphereGeometry args={[0.05, 12, 12]} />
              <meshStandardMaterial color="#f9a8d4" transparent opacity={0.7} />
            </mesh>
            <mesh position={[0.21, -0.07, 0.29]}>
              <sphereGeometry args={[0.05, 12, 12]} />
              <meshStandardMaterial color="#f9a8d4" transparent opacity={0.7} />
            </mesh>
            {/* Hair: top cap, back, and two buns */}
            <mesh>
              <sphereGeometry args={[0.41, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.33]} />
              <meshStandardMaterial color="#7c3aed" roughness={0.5} side={2} />
            </mesh>
            <mesh>
              <sphereGeometry args={[0.41, 32, 16, Math.PI, Math.PI, 0, Math.PI * 0.78]} />
              <meshStandardMaterial color="#7c3aed" roughness={0.5} side={2} />
            </mesh>
            <mesh position={[-0.3, 0.3, -0.05]}>
              <sphereGeometry args={[0.13, 16, 16]} />
              <meshStandardMaterial color="#7c3aed" roughness={0.5} />
            </mesh>
            <mesh position={[0.3, 0.3, -0.05]}>
              <sphereGeometry args={[0.13, 16, 16]} />
              <meshStandardMaterial color="#7c3aed" roughness={0.5} />
            </mesh>
          </>
        ) : (
          <>
            {/* Ezer: hood and a halo, the "helper" spirit of the app */}
            <mesh>
              <sphereGeometry args={[0.42, 32, 16, Math.PI * 0.85, Math.PI * 1.3, 0, Math.PI * 0.7]} />
              <meshStandardMaterial color="#0f766e" roughness={0.7} side={2} />
            </mesh>
            <mesh ref={halo} position={[0, 0.58, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.26, 0.025, 12, 48]} />
              <meshStandardMaterial
                color="#fde68a"
                emissive="#fbbf24"
                emissiveIntensity={speaking ? 2 : 1}
              />
            </mesh>
          </>
        )}
      </group>

      <Html position={[0, 2.25, 0]} center distanceFactor={7} zIndexRange={[10, 0]}>
        <div
          className={`pointer-events-none rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap shadow-md transition ${
            speaking ? 'bg-white text-stone-900' : 'bg-black/45 text-white'
          }`}
        >
          {profile.name}
          {thinking ? ' · thinking…' : speaking ? ' · talking' : ''}
        </div>
      </Html>
    </group>
  );
}

function MemoryCrystal({ count }: { count: number }) {
  const crystal = useRef<Mesh>(null);
  useFrame((_, delta) => {
    if (crystal.current) crystal.current.rotation.y += delta * 0.6;
  });
  const scale = 0.18 + Math.min(count, 12) * 0.015;

  return (
    <Float speed={2} floatIntensity={0.6} rotationIntensity={0.2}>
      <group position={[0, 1.15, -0.6]}>
        <mesh ref={crystal} scale={scale}>
          <octahedronGeometry args={[1, 0]} />
          <meshStandardMaterial
            color="#a5f3fc"
            emissive="#22d3ee"
            emissiveIntensity={0.6 + Math.min(count, 12) * 0.08}
            transparent
            opacity={0.85}
            roughness={0.1}
          />
        </mesh>
        <pointLight color="#67e8f9" intensity={1.5 + count * 0.2} distance={3} />
        <Html position={[0, -0.45, 0]} center distanceFactor={7} zIndexRange={[10, 0]}>
          <div className="pointer-events-none rounded-full bg-cyan-950/60 px-2.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-cyan-100">
            Shared memory · {count}
          </div>
        </Html>
      </group>
    </Float>
  );
}

function Island() {
  const trees: Array<[number, number, number]> = [
    [-2.3, 0.2, -1.2],
    [2.2, 0.2, -1.4],
    [-1.6, 0.2, -2.1],
    [1.4, 0.2, -2.2],
  ];
  return (
    <group>
      <mesh position={[0, 0, 0]} receiveShadow>
        <cylinderGeometry args={[3.2, 2.6, 0.4, 48]} />
        <meshStandardMaterial color="#c4b5fd" roughness={0.9} />
      </mesh>
      <mesh position={[0, -0.75, 0]}>
        <coneGeometry args={[2.6, 1.1, 48]} />
        <meshStandardMaterial color="#6d28d9" roughness={1} />
      </mesh>
      {trees.map((pos, i) => (
        <group key={i} position={pos}>
          <mesh position={[0, 0.2, 0]}>
            <cylinderGeometry args={[0.05, 0.07, 0.4, 8]} />
            <meshStandardMaterial color="#78350f" />
          </mesh>
          <mesh position={[0, 0.65, 0]} castShadow>
            <coneGeometry args={[0.3, 0.7, 12]} />
            <meshStandardMaterial color={i % 2 ? '#f0abfc' : '#99f6e4'} roughness={0.6} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export default function World3D({ speaking, thinking, memoryCount }: WorldProps) {
  return (
    <Canvas
      camera={{ position: [0, 2.3, 5.6], fov: 45 }}
      dpr={[1, 2]}
      shadows
      gl={{ antialias: true }}
      onCreated={({ camera }) => camera.lookAt(0, 1.1, 0)}
    >
      <color attach="background" args={['#1e1b4b']} />
      <fog attach="fog" args={['#1e1b4b', 9, 18]} />
      <ambientLight intensity={0.55} />
      <directionalLight position={[3, 6, 4]} intensity={1.6} castShadow />
      <hemisphereLight args={['#f5d0fe', '#312e81', 0.5]} />

      <Stars radius={40} depth={20} count={1500} factor={3} fade speed={0.6} />
      <Sparkles count={40} scale={[6, 3, 4]} position={[0, 1.5, 0]} size={2.5} speed={0.3} color="#f5d0fe" />

      <Island />
      <Avatar
        id="yuki"
        position={[-0.95, 0.2, 0.3]}
        facing={0.35}
        speaking={speaking === 'yuki'}
        thinking={thinking === 'yuki'}
      />
      <Avatar
        id="ezer"
        position={[0.95, 0.2, 0.3]}
        facing={-0.35}
        speaking={speaking === 'ezer'}
        thinking={thinking === 'ezer'}
      />
      <MemoryCrystal count={memoryCount} />
      <ContactShadows position={[0, 0.21, 0]} opacity={0.4} scale={6} blur={2.4} far={2} />

      <OrbitControls
        target={[0, 1.1, 0]}
        enablePan={false}
        minDistance={3.5}
        maxDistance={9}
        maxPolarAngle={Math.PI / 2.1}
      />
    </Canvas>
  );
}
