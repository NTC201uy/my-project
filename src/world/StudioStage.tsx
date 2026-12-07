import { Canvas } from '@react-three/fiber';
import { ContactShadows, OrbitControls, Sparkles, Stars } from '@react-three/drei';
import * as THREE from 'three';
import type { EntityId } from '../../shared/types';
import type { VisionSource } from '../live/videoPipeline';
import VisionScreen from './VisionScreen';
import YukiAvatar from './YukiAvatar';
import ZoharEntity from './ZoharEntity';

interface StudioStageProps {
  speaking: EntityId | null;
  thinking: EntityId | null;
  memoryCount: number;
  videoElement: HTMLVideoElement | null;
  visionSource: VisionSource;
  liveConnected: boolean;
  vrmUrl: string | null;
  getVocalAmplitude: () => number;
}

function ObservatoryFloor() {
  return (
    <group position={[0, 0, 0]}>
      {/* Main dark obsidian glass platform */}
      <mesh position={[0, -0.08, 0]} receiveShadow>
        <cylinderGeometry args={[3.4, 3.1, 0.16, 64]} />
        <meshStandardMaterial color="#0b0e1e" roughness={0.28} metalness={0.75} />
      </mesh>
      {/* Luminous edge rings */}
      <mesh position={[0, 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[3.28, 3.36, 72]} />
        <meshBasicMaterial color="#6366f1" transparent opacity={0.45} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.95, 1.98, 64]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.22} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

export default function StudioStage({
  speaking,
  thinking,
  memoryCount,
  videoElement,
  visionSource,
  liveConnected,
  vrmUrl,
  getVocalAmplitude,
}: StudioStageProps) {
  const watchingVision = visionSource !== 'none';

  return (
    <Canvas
      camera={{ position: [0.1, 1.9, 4.75], fov: 44 }}
      dpr={[1, 2]}
      shadows
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      onCreated={({ camera }) => camera.lookAt(0, 1.25, -0.2)}
    >
      <color attach="background" args={['#060712']} />
      <fog attach="fog" args={['#060712', 7.5, 17]} />

      {/* Cinematic 3-point studio lighting */}
      <ambientLight intensity={0.42} />
      <hemisphereLight args={['#c4b5fd', '#0f172a', 0.55]} />
      <directionalLight position={[-2.5, 4.5, 3.5]} intensity={1.55} color="#fce7f3" castShadow />
      <directionalLight position={[3.2, 3.0, -2.0]} intensity={1.1} color="#38bdf8" />
      <pointLight position={[-1.4, 2.2, 1.2]} intensity={0.9} color="#e879f9" distance={5} />

      <Stars radius={42} depth={25} count={1800} factor={2.8} saturation={0.3} fade speed={0.4} />
      <Sparkles
        count={48}
        scale={[6.5, 3.2, 5.5]}
        position={[0, 1.6, -0.3]}
        size={2.2}
        speed={0.25}
        color="#c4b5fd"
      />

      <ObservatoryFloor />

      <VisionScreen
        videoElement={videoElement}
        visionSource={visionSource}
        liveConnected={liveConnected}
      />

      <YukiAvatar
        speaking={speaking === 'yuki'}
        thinking={thinking === 'yuki'}
        watchingVision={watchingVision}
        vrmUrl={vrmUrl}
        getVocalAmplitude={getVocalAmplitude}
      />

      <ZoharEntity
        speaking={speaking === 'zohar'}
        thinking={thinking === 'zohar'}
        watchingVision={watchingVision}
        memoryCount={memoryCount}
      />

      <ContactShadows position={[0, 0.01, 0]} opacity={0.55} scale={6.8} blur={2.3} far={2.4} />

      <OrbitControls
        target={[0, 1.25, -0.2]}
        enablePan={false}
        minDistance={2.8}
        maxDistance={8.5}
        minPolarAngle={Math.PI / 5}
        maxPolarAngle={Math.PI / 2.05}
      />
    </Canvas>
  );
}
