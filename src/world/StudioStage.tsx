import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, OrbitControls, Sparkles, Stars } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { EntityId } from '../../shared/types';
import type { VisionSource } from '../live/videoPipeline';
import ComputerRig from './ComputerRig';
import ExpansiveWorld from './ExpansiveWorld';
import GpuGovernor from './GpuGovernor';
import {
  configForTier,
  type ActiveQualityTier,
  type GpuMetrics,
  type GpuQualityMode,
} from './gpuTelemetry';
import YukiAvatar from './YukiAvatar';
import ZoharEntity from './ZoharEntity';

export type CameraPreset = 'studio' | 'computer' | 'dialogue' | 'world';

const CAMERA_PRESETS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  studio: { pos: [0.1, 2.35, 5.8], target: [0, 1.35, -0.8] },
  computer: { pos: [0, 1.95, 0.85], target: [0, 1.68, -2.8] },
  dialogue: { pos: [0.05, 1.75, 4.1], target: [0.05, 1.35, 0.7] },
  world: { pos: [11.5, 9.2, 16.5], target: [0, 1.4, -1.0] },
};

function CameraRig({
  preset,
  controlsRef,
}: {
  preset: CameraPreset;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const { camera } = useThree();
  const goalPos = useRef(new THREE.Vector3(...CAMERA_PRESETS.studio.pos));
  const goalTarget = useRef(new THREE.Vector3(...CAMERA_PRESETS.studio.target));
  const animating = useRef(false);

  useEffect(() => {
    const cfg = CAMERA_PRESETS[preset];
    goalPos.current.set(...cfg.pos);
    goalTarget.current.set(...cfg.target);
    animating.current = true;
  }, [preset]);

  useFrame(() => {
    if (!animating.current) return;
    camera.position.lerp(goalPos.current, 0.08);
    if (controlsRef.current) {
      controlsRef.current.target.lerp(goalTarget.current, 0.08);
      controlsRef.current.update();
    }
    if (camera.position.distanceTo(goalPos.current) < 0.05) {
      animating.current = false;
    }
  });

  return null;
}

/** Subtle glowing pulse beam connecting Yuki and Zohar during AI-to-AI dialogue. */
function NeuralDialogueBeam({
  active,
  speaking,
}: {
  active: boolean;
  speaking: EntityId | null;
}) {
  const orbRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    if (!orbRef.current || !active) return;
    const t = clock.elapsedTime;
    // Travel from Yuki (-1.45) to Zohar (+1.55) or vice versa depending on who is talking
    const dir = speaking === 'zohar' ? -1 : 1;
    const progress = (t * 0.9) % 1;
    const x = dir === 1 ? -1.2 + progress * 2.5 : 1.3 - progress * 2.5;
    orbRef.current.position.set(x, 1.48 + Math.sin(progress * Math.PI) * 0.25, 0.7);
  });

  if (!active) return null;

  return (
    <group>
      <mesh position={[0.05, 1.48, 0.7]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.012, 0.012, 2.55, 8]} />
        <meshBasicMaterial
          color={speaking === 'zohar' ? '#38bdf8' : '#e879f9'}
          transparent
          opacity={0.45}
        />
      </mesh>
      <mesh ref={orbRef} position={[0, 1.5, 0.7]}>
        <sphereGeometry args={[0.065, 12, 12]} />
        <meshBasicMaterial color={speaking === 'zohar' ? '#7dd3fc' : '#f5d0fe'} />
      </mesh>
    </group>
  );
}

interface StudioStageProps {
  speaking: EntityId | null;
  thinking: EntityId | null;
  memoryCount: number;
  videoElement: HTMLVideoElement | null;
  visionSource: VisionSource;
  liveConnected: boolean;
  aiDialogueActive: boolean;
  cameraPreset: CameraPreset;
  gpuMode: GpuQualityMode;
  gpuMetrics: GpuMetrics;
  onGpuMetrics: (metrics: GpuMetrics) => void;
  vrmUrl: string | null;
  getVocalAmplitude: () => number;
}

export default function StudioStage({
  speaking,
  thinking,
  memoryCount,
  videoElement,
  visionSource,
  liveConnected,
  aiDialogueActive,
  cameraPreset,
  gpuMode,
  gpuMetrics,
  onGpuMetrics,
  vrmUrl,
  getVocalAmplitude,
}: StudioStageProps) {
  const [activeTier, setActiveTier] = useState<ActiveQualityTier>('balanced');
  const controlsRef = useRef<OrbitControlsImpl | null>(null);

  const effectiveTier: ActiveQualityTier = gpuMode === 'auto' ? activeTier : gpuMode;
  const tierCfg = configForTier(effectiveTier);
  const watchingVision = visionSource !== 'none';

  return (
    <Canvas
      camera={{ position: CAMERA_PRESETS.studio.pos, fov: 46, near: 0.1, far: 140 }}
      dpr={tierCfg.dpr}
      shadows={tierCfg.shadows}
      gl={{ antialias: effectiveTier !== 'boost', powerPreference: 'high-performance' }}
    >
      <color attach="background" args={['#050611']} />
      <fog attach="fog" args={['#050611', 22, 68]} />

      <GpuGovernor
        mode={gpuMode}
        activeTier={activeTier}
        onTierChange={setActiveTier}
        onMetrics={onGpuMetrics}
      />

      <CameraRig preset={cameraPreset} controlsRef={controlsRef} />

      {/* Studio & Horizon Lighting */}
      <ambientLight intensity={0.44} />
      <hemisphereLight args={['#c4b5fd', '#0f172a', 0.6]} />
      <directionalLight
        position={[-4, 8, 5]}
        intensity={1.5}
        color="#fce7f3"
        castShadow={tierCfg.shadows}
      />
      <directionalLight position={[6, 5, -4]} intensity={1.15} color="#38bdf8" />
      <pointLight position={[0, 2.8, -1.6]} intensity={1.1} color="#818cf8" distance={8} />

      <Stars
        radius={65}
        depth={35}
        count={tierCfg.starCount}
        factor={3.2}
        saturation={0.35}
        fade
        speed={0.3}
      />
      <Sparkles
        count={tierCfg.sparkleCount}
        scale={[16, 6, 16]}
        position={[0, 3.0, -1]}
        size={2.5}
        speed={0.22}
        color="#c4b5fd"
      />

      {/* Massive Instanced Cyber-Observatory World */}
      <ExpansiveWorld pillarCount={tierCfg.pillarCount} aiDialogueActive={aiDialogueActive} />

      {/* Giant 3-Monitor Computer Rig & Spinning GPU Tower */}
      <ComputerRig
        videoElement={videoElement}
        visionSource={visionSource}
        liveConnected={liveConnected}
        gpuMetrics={gpuMetrics}
        aiDialogueActive={aiDialogueActive}
        memoryCount={memoryCount}
        speaking={speaking}
      />

      {/* Yuki & Zohar + AI-to-AI Dialogue Beam */}
      <YukiAvatar
        speaking={speaking === 'yuki'}
        thinking={thinking === 'yuki'}
        watchingVision={watchingVision}
        talkingToZohar={aiDialogueActive}
        vrmUrl={vrmUrl}
        getVocalAmplitude={getVocalAmplitude}
      />

      <ZoharEntity
        speaking={speaking === 'zohar'}
        thinking={thinking === 'zohar'}
        watchingVision={watchingVision}
        talkingToYuki={aiDialogueActive}
        memoryCount={memoryCount}
      />

      <NeuralDialogueBeam active={aiDialogueActive} speaking={speaking} />

      {tierCfg.contactShadows && (
        <ContactShadows position={[0, 0.01, 0]} opacity={0.45} scale={12} blur={2.4} far={3} />
      )}

      <OrbitControls
        ref={controlsRef}
        target={CAMERA_PRESETS.studio.target}
        enablePan={true}
        minDistance={2.2}
        maxDistance={26}
        minPolarAngle={Math.PI / 8}
        maxPolarAngle={Math.PI / 2.04}
      />
    </Canvas>
  );
}
