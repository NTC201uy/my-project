import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { spatialAudio } from '../live/spatialAudio';
import { liveCoords } from './gameControls';
import { physicsProps, stepPhysicsProps } from './physicsWorld';

interface InteractivePropsPanel {
  onToggleWeather: () => void;
  onTriggerAiTalk: () => void;
}

/**
 * Interactive 3D game world props:
 * - 3 real-physics grabbable glowing artifacts (gravity, bounce, carry, toss)
 * - Creator Studio Chair in front of the computer desk (Yuki can sit here!)
 * - Clickable physical holographic console buttons on the desk edge
 */
export default function InteractiveProps({
  onToggleWeather,
  onTriggerAiTalk,
}: InteractivePropsPanel) {
  const meshRefs = useRef<Array<THREE.Mesh | null>>([]);

  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    stepPhysicsProps(delta, liveCoords.yukiPos, liveCoords.yukiYaw);

    for (let i = 0; i < physicsProps.length; i += 1) {
      const mesh = meshRefs.current[i];
      const body = physicsProps[i];
      if (!mesh) continue;
      mesh.position.copy(body.pos);
      mesh.rotation.y = t * (body.heldBy ? 2.4 : 0.75) + i;
      mesh.rotation.x = t * 0.45 + i;
    }
  });

  return (
    <group>
      {/* Interactive Creator Chair facing the triple-monitor workstation */}
      <group position={[0, 0, -1.15]} rotation={[0, Math.PI, 0]}>
        {/* Pedestal base */}
        <mesh position={[0, 0.06, 0]}>
          <cylinderGeometry args={[0.36, 0.42, 0.08, 24]} />
          <meshStandardMaterial color="#1e293b" metalness={0.85} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.28, 0]}>
          <cylinderGeometry args={[0.05, 0.05, 0.4, 12]} />
          <meshStandardMaterial color="#334155" metalness={0.9} roughness={0.2} />
        </mesh>
        {/* Seat cushion */}
        <mesh position={[0, 0.5, 0]} castShadow>
          <boxGeometry args={[0.64, 0.09, 0.6]} />
          <meshStandardMaterial color="#171430" roughness={0.5} metalness={0.2} />
        </mesh>
        {/* Ergonomic backrest with glowing neon spine */}
        <mesh position={[0, 0.98, -0.27]} rotation={[-0.1, 0, 0]} castShadow>
          <boxGeometry args={[0.56, 0.92, 0.08]} />
          <meshStandardMaterial color="#1a1638" roughness={0.45} metalness={0.25} />
        </mesh>
        <mesh position={[0, 1.0, -0.32]} rotation={[-0.1, 0, 0]}>
          <boxGeometry args={[0.05, 0.72, 0.02]} />
          <meshBasicMaterial color={[0.6, 2.2, 3.2]} toneMapped={false} />
        </mesh>
      </group>

      {/* Interactive Physical Console Buttons on the front-left of the Computer Desk */}
      <group position={[-1.55, 0.93, -2.02]}>
        <mesh
          onClick={(e) => {
            e.stopPropagation();
            spatialAudio.playChime(640);
            onToggleWeather();
          }}
        >
          <cylinderGeometry args={[0.08, 0.09, 0.04, 16]} />
          <meshBasicMaterial color={[0.6, 2.3, 3.2]} toneMapped={false} />
        </mesh>
        <mesh
          position={[0.24, 0, 0]}
          onClick={(e) => {
            e.stopPropagation();
            spatialAudio.playChime(780);
            onTriggerAiTalk();
          }}
        >
          <cylinderGeometry args={[0.08, 0.09, 0.04, 16]} />
          <meshBasicMaterial color={[2.8, 0.9, 3.0]} toneMapped={false} />
        </mesh>
      </group>

      {/* Real-Physics Grabbable / Tossable Glowing Props */}
      {physicsProps.map((prop, idx) => (
        <mesh
          key={prop.id}
          ref={(el) => {
            meshRefs.current[idx] = el;
          }}
          position={[prop.pos.x, prop.pos.y, prop.pos.z]}
          castShadow
          onClick={(e) => {
            e.stopPropagation();
            // Click/tap any physics prop to give it an upward playful bounce!
            prop.heldBy = null;
            prop.vel.set((Math.random() - 0.5) * 2.5, 4.6, (Math.random() - 0.5) * 2.5);
            spatialAudio.playChime(540 + idx * 90);
          }}
        >
          {prop.shape === 'orb' ? (
            <icosahedronGeometry args={[prop.radius, 1]} />
          ) : prop.shape === 'cube' ? (
            <boxGeometry args={[prop.radius * 1.6, prop.radius * 1.6, prop.radius * 1.6]} />
          ) : (
            <octahedronGeometry args={[prop.radius * 1.15, 0]} />
          )}
          <meshStandardMaterial
            color="#0f172a"
            emissive={new THREE.Color(prop.color[0] * 0.45, prop.color[1] * 0.45, prop.color[2] * 0.45)}
            emissiveIntensity={2.2}
            metalness={0.75}
            roughness={0.18}
          />
        </mesh>
      ))}
    </group>
  );
}
