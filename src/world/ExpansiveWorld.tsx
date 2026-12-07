import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

interface ExpansiveWorldProps {
  pillarCount: number;
  aiDialogueActive: boolean;
}

/**
 * Massive multi-tier spatial cyber-observatory world built with THREE.InstancedMesh
 * so even a huge 60m world stays under ~60 draw calls for high FPS on mobile & desktop.
 */
export default function ExpansiveWorld({ pillarCount, aiDialogueActive }: ExpansiveWorldProps) {
  const pillarsRef = useRef<THREE.InstancedMesh>(null);
  const beaconsRef = useRef<THREE.InstancedMesh>(null);
  const skylineRef = useRef<THREE.InstancedMesh>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const outerRingRef = useRef<THREE.Mesh>(null);

  // Populate instanced architectural monoliths, walkway beacons, and distant horizon skyline
  useEffect(() => {
    const dummy = new THREE.Object3D();

    // 1. Towering Sanctuary Pillars encircling the 16m outer ring
    if (pillarsRef.current) {
      for (let i = 0; i < pillarCount; i += 1) {
        const angle = (i / pillarCount) * Math.PI * 2;
        const radius = 12.5 + (i % 2) * 2.2;
        const height = 6.5 + (i % 3) * 2.8;
        dummy.position.set(Math.cos(angle) * radius, height / 2 - 0.5, Math.sin(angle) * radius);
        dummy.rotation.set(0, -angle, 0);
        dummy.scale.set(1, height, 1);
        dummy.updateMatrix();
        pillarsRef.current.setMatrixAt(i, dummy.matrix);
      }
      pillarsRef.current.instanceMatrix.needsUpdate = true;
    }

    // 2. Walkway light beacons along the 4 grand bridges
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

    // 3. Distant floating skyline monoliths at 28m–46m radius
    if (skylineRef.current) {
      const count = 48;
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.04;
        const radius = 27 + (i % 5) * 4.2;
        const h = 8 + ((i * 7) % 18);
        const w = 1.4 + (i % 3) * 0.9;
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
      haloRef.current.rotation.z += delta * (aiDialogueActive ? 0.14 : 0.05);
    }
    if (outerRingRef.current) {
      outerRingRef.current.rotation.z -= delta * 0.025;
    }
  });

  return (
    <group>
      {/* Massive Primary Command Deck (10m radius) */}
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <cylinderGeometry args={[9.6, 8.8, 0.28, 72]} />
        <meshStandardMaterial color="#080b19" roughness={0.28} metalness={0.78} />
      </mesh>

      {/* Luminous Concentric Deck Rings */}
      <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[9.35, 9.55, 72]} />
        <meshBasicMaterial color="#6366f1" transparent opacity={0.5} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[5.4, 5.48, 64]} />
        <meshBasicMaterial
          color={aiDialogueActive ? '#e879f9' : '#38bdf8'}
          transparent
          opacity={0.35}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh position={[0, 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[2.5, 2.55, 48]} />
        <meshBasicMaterial color="#a855f7" transparent opacity={0.25} side={THREE.DoubleSide} />
      </mesh>

      {/* Four Grand Sweeping Glass Walkways extending to the Outer Sanctuary Ring */}
      {[0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2].map((rot, idx) => (
        <group key={idx} rotation={[0, rot, 0]}>
          <mesh position={[0, -0.1, 15.5]} receiveShadow>
            <boxGeometry args={[2.8, 0.16, 13.5]} />
            <meshStandardMaterial color="#0c1026" roughness={0.35} metalness={0.75} />
          </mesh>
          <mesh position={[0, -0.01, 15.5]}>
            <boxGeometry args={[0.08, 0.02, 13.4]} />
            <meshBasicMaterial color="#38bdf8" transparent opacity={0.4} />
          </mesh>
        </group>
      ))}

      {/* Giant Outer Ring Platform (20m–23m radius) */}
      <mesh ref={outerRingRef} position={[0, -0.18, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[19.5, 23.2, 72]} />
        <meshStandardMaterial
          color="#0a0e22"
          roughness={0.4}
          metalness={0.75}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Soaring Tilted Orbital Halo Arch over the entire world */}
      <mesh ref={haloRef} position={[0, 8.2, -3]} rotation={[Math.PI / 2.6, 0.15, 0]}>
        <torusGeometry args={[15.5, 0.08, 12, 96]} />
        <meshBasicMaterial
          color={aiDialogueActive ? '#e879f9' : '#38bdf8'}
          transparent
          opacity={0.42}
        />
      </mesh>

      {/* Instanced Towering Sanctuary Pillars (1 draw call!) */}
      <instancedMesh ref={pillarsRef} args={[undefined, undefined, pillarCount]}>
        <boxGeometry args={[0.55, 1, 0.55]} />
        <meshStandardMaterial
          color="#131936"
          emissive="#312e81"
          emissiveIntensity={0.65}
          metalness={0.8}
          roughness={0.25}
        />
      </instancedMesh>

      {/* Instanced Walkway Beacons (1 draw call!) */}
      <instancedMesh ref={beaconsRef} args={[undefined, undefined, 40]}>
        <cylinderGeometry args={[0.06, 0.08, 0.7, 8]} />
        <meshBasicMaterial color="#7dd3fc" />
      </instancedMesh>

      {/* Instanced Distant Cyber Skyline Monoliths (1 draw call!) */}
      <instancedMesh ref={skylineRef} args={[undefined, undefined, 48]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          color="#090c1c"
          emissive="#1e1b4b"
          emissiveIntensity={0.4}
          metalness={0.6}
          roughness={0.5}
        />
      </instancedMesh>
    </group>
  );
}
