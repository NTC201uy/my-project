import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { MeshReflectorMaterial } from '@react-three/drei';
import * as THREE from 'three';
import { createHexDeckTextures } from './pbrTextures';

interface ExpansiveWorldProps {
  pillarCount: number;
  reflectorRes: number;
  aiDialogueActive: boolean;
}

/**
 * Next-gen multi-tier spatial observatory world:
 * - Real-time mirror-reflective dark obsidian command deck (MeshReflectorMaterial)
 * - HDR glowing neon floor rings & sweeping glass bridges to a 23m outer sanctuary
 * - Instanced soaring light pillars, beacons, and distant skyline monoliths (3 draw calls total)
 */
export default function ExpansiveWorld({
  pillarCount,
  reflectorRes,
  aiDialogueActive,
}: ExpansiveWorldProps) {
  const pillarsRef = useRef<THREE.InstancedMesh>(null);
  const beaconsRef = useRef<THREE.InstancedMesh>(null);
  const skylineRef = useRef<THREE.InstancedMesh>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const outerRingRef = useRef<THREE.Mesh>(null);
  const pbr = useMemo(() => createHexDeckTextures(), []);

  useEffect(() => {
    return () => {
      pbr.albedo.dispose();
      pbr.roughness.dispose();
      pbr.bump.dispose();
    };
  }, [pbr]);

  useEffect(() => {
    const dummy = new THREE.Object3D();

    if (pillarsRef.current) {
      for (let i = 0; i < pillarCount; i += 1) {
        const angle = (i / pillarCount) * Math.PI * 2;
        const radius = 12.5 + (i % 2) * 2.2;
        const height = 7.2 + (i % 3) * 3.0;
        dummy.position.set(Math.cos(angle) * radius, height / 2 - 0.5, Math.sin(angle) * radius);
        dummy.rotation.set(0, -angle, 0);
        dummy.scale.set(1, height, 1);
        dummy.updateMatrix();
        pillarsRef.current.setMatrixAt(i, dummy.matrix);
      }
      pillarsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (beaconsRef.current) {
      let idx = 0;
      const dirs: Array<[number, number]> = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dz] of dirs) {
        for (let step = 1; step <= 5; step += 1) {
          const dist = 6.5 + step * 3.0;
          const sideOffset = 1.45;
          for (const side of [-1, 1]) {
            if (idx >= 40) break;
            const x = dx * dist + dz * side * sideOffset;
            const z = dz * dist + dx * side * sideOffset;
            dummy.position.set(x, 0.35, z);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            beaconsRef.current.setMatrixAt(idx, dummy.matrix);
            idx += 1;
          }
        }
      }
      beaconsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (skylineRef.current) {
      const count = 48;
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.04;
        const radius = 27 + (i % 5) * 4.2;
        const h = 9 + ((i * 7) % 19);
        const w = 1.5 + (i % 3) * 0.9;
        dummy.position.set(Math.cos(angle) * radius, h / 2 - 6, Math.sin(angle) * radius);
        dummy.rotation.set(0, -angle, 0);
        dummy.scale.set(w, h, w);
        dummy.updateMatrix();
        skylineRef.current.setMatrixAt(i, dummy.matrix);
      }
      skylineRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [pillarCount]);

  useFrame((_, delta) => {
    if (haloRef.current) {
      haloRef.current.rotation.z += delta * (aiDialogueActive ? 0.16 : 0.05);
    }
    if (outerRingRef.current) {
      outerRingRef.current.rotation.z -= delta * 0.02;
    }
  });

  return (
    <group>
      {/* Reflective PBR Mirror-Obsidian Command Deck Surface */}
      <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[9.6, 72]} />
        {reflectorRes > 0 ? (
          <MeshReflectorMaterial
            resolution={reflectorRes}
            blur={[260, 90]}
            mixBlur={0.75}
            mixStrength={1.65}
            roughness={0.34}
            roughnessMap={pbr.roughness}
            map={pbr.albedo}
            depthScale={0.45}
            minDepthThreshold={0.4}
            maxDepthThreshold={1.4}
            color="#c7d2fe"
            metalness={0.76}
            mirror={0.62}
          />
        ) : (
          <meshStandardMaterial
            map={pbr.albedo}
            roughnessMap={pbr.roughness}
            bumpMap={pbr.bump}
            bumpScale={0.02}
            roughness={0.28}
            metalness={0.82}
          />
        )}
      </mesh>

      {/* Walkable Grand Illuminated Staircase rising to the Elevated Sky Terrace (y = 2.2m) */}
      <group>
        {Array.from({ length: 11 }, (_, step) => {
          const t = (step + 1) / 11;
          const y = t * 2.2;
          const z = 2.6 - t * 4.4;
          return (
            <group key={step} position={[-6.9, y - 0.08, z]}>
              <mesh receiveShadow castShadow>
                <boxGeometry args={[2.2, 0.14, 0.44]} />
                <meshStandardMaterial color="#101630" metalness={0.82} roughness={0.28} />
              </mesh>
              <mesh position={[0, 0.075, 0.21]}>
                <boxGeometry args={[2.16, 0.018, 0.02]} />
                <meshBasicMaterial color={[0.55, 2.0, 3.1]} toneMapped={false} />
              </mesh>
            </group>
          );
        })}

        {/* Elevated Sky Terrace Balcony Platform (y = 2.2m) */}
        <mesh position={[-7.1, 2.1, -4.1]} receiveShadow castShadow>
          <boxGeometry args={[3.9, 0.2, 4.7]} />
          <meshStandardMaterial
            map={pbr.albedo}
            roughnessMap={pbr.roughness}
            metalness={0.8}
            roughness={0.28}
          />
        </mesh>
        {/* Terrace Glowing Glass Edge Trim */}
        <mesh position={[-5.15, 2.22, -4.1]}>
          <boxGeometry args={[0.04, 0.04, 4.7]} />
          <meshBasicMaterial color={[2.6, 0.9, 2.9]} toneMapped={false} />
        </mesh>
        {/* Terrace Support Columns */}
        <mesh position={[-5.4, 1.05, -2.1]}>
          <cylinderGeometry args={[0.14, 0.18, 2.1, 16]} />
          <meshStandardMaterial color="#131938" metalness={0.85} roughness={0.25} />
        </mesh>
        <mesh position={[-5.4, 1.05, -6.0]}>
          <cylinderGeometry args={[0.14, 0.18, 2.1, 16]} />
          <meshStandardMaterial color="#131938" metalness={0.85} roughness={0.25} />
        </mesh>
      </group>

      {/* Deck Structural Rim */}
      <mesh position={[0, -0.18, 0]}>
        <cylinderGeometry args={[9.6, 8.6, 0.34, 72]} />
        <meshStandardMaterial color="#0b1024" roughness={0.25} metalness={0.85} />
      </mesh>

      {/* HDR Emissive Concentric Deck Rings (blooms cinematically!) */}
      <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[9.38, 9.56, 72]} />
        <meshBasicMaterial color={[1.1, 1.35, 3.0]} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[5.4, 5.47, 64]} />
        <meshBasicMaterial
          color={aiDialogueActive ? [2.8, 0.9, 2.8] : [0.55, 1.9, 2.9]}
          toneMapped={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh position={[0, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[2.5, 2.54, 48]} />
        <meshBasicMaterial color={[1.7, 0.7, 2.6]} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>

      {/* Four Grand Sweeping Glass Walkways extending to the Outer Sanctuary Ring */}
      {[0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2].map((rot, idx) => (
        <group key={idx} rotation={[0, rot, 0]}>
          <mesh position={[0, -0.09, 15.5]} receiveShadow>
            <boxGeometry args={[2.8, 0.16, 13.5]} />
            <meshStandardMaterial color="#0c1129" roughness={0.26} metalness={0.82} />
          </mesh>
          <mesh position={[0, 0.004, 15.5]}>
            <boxGeometry args={[0.07, 0.016, 13.4]} />
            <meshBasicMaterial color={[0.45, 1.8, 2.8]} toneMapped={false} />
          </mesh>
        </group>
      ))}

      {/* Giant Outer Ring Platform (19.5m–23.2m radius) */}
      <mesh ref={outerRingRef} position={[0, -0.14, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[19.5, 23.2, 72]} />
        <meshStandardMaterial
          color="#0a0e24"
          roughness={0.32}
          metalness={0.82}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Soaring HDR Orbital Halo Arch */}
      <mesh ref={haloRef} position={[0, 8.4, -3]} rotation={[Math.PI / 2.6, 0.15, 0]}>
        <torusGeometry args={[15.5, 0.09, 12, 96]} />
        <meshBasicMaterial
          color={aiDialogueActive ? [2.8, 0.9, 2.9] : [0.55, 1.9, 3.0]}
          toneMapped={false}
        />
      </mesh>

      {/* Instanced Towering Sanctuary Pillars (1 draw call) */}
      <instancedMesh ref={pillarsRef} args={[undefined, undefined, pillarCount]}>
        <boxGeometry args={[0.58, 1, 0.58]} />
        <meshStandardMaterial
          color="#131938"
          emissive="#4338ca"
          emissiveIntensity={0.85}
          metalness={0.86}
          roughness={0.2}
        />
      </instancedMesh>

      {/* Instanced HDR Walkway Beacons (1 draw call — blooms!) */}
      <instancedMesh ref={beaconsRef} args={[undefined, undefined, 40]}>
        <cylinderGeometry args={[0.055, 0.075, 0.72, 8]} />
        <meshBasicMaterial color={[0.7, 2.1, 3.2]} toneMapped={false} />
      </instancedMesh>

      {/* Instanced Distant Cyber Skyline Monoliths (1 draw call) */}
      <instancedMesh ref={skylineRef} args={[undefined, undefined, 48]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          color="#090c1f"
          emissive="#312e81"
          emissiveIntensity={0.55}
          metalness={0.72}
          roughness={0.35}
        />
      </instancedMesh>
    </group>
  );
}
