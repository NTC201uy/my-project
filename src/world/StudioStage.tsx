import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, OrbitControls, Sparkles, Stars, TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { EntityId } from '../../shared/types';
import type { VisionSource } from '../live/videoPipeline';
import AtmosphereSky, { WEATHER_META, type WeatherTheme } from './AtmosphereSky';
import ComputerRig from './ComputerRig';
import ExpansiveWorld from './ExpansiveWorld';
import ExternalAiAvatar from './ExternalAiAvatar';
import {
  liveCoords,
  resetWorldCoords,
  type ControllableActor,
  type GizmoMode,
  type InteractionMode,
  type SelectableId,
} from './gameControls';
import GpuGovernor from './GpuGovernor';
import {
  configForTier,
  type ActiveQualityTier,
  type GpuMetrics,
  type GpuQualityMode,
} from './gpuTelemetry';
import InteractiveProps from './InteractiveProps';
import CustomGlbProp, { type CustomPropItem } from './MovableProp';
import PostEffects from './PostEffects';
import YukiAvatar from './YukiAvatar';
import ZoharEntity from './ZoharEntity';

export type CameraPreset = 'studio' | 'computer' | 'dialogue' | 'world';

const CAMERA_PRESETS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  studio: { pos: [0.1, 2.35, 5.8], target: [0, 1.35, -0.8] },
  computer: { pos: [0, 1.95, 0.85], target: [0, 1.68, -2.8] },
  dialogue: { pos: [0.25, 1.8, 4.4], target: [0.35, 1.35, 0.9] },
  world: { pos: [11.5, 9.2, 16.5], target: [-1.0, 1.5, -1.2] },
};

function CameraController({
  preset,
  interactionMode,
  activeActor,
  controlsRef,
}: {
  preset: CameraPreset;
  interactionMode: InteractionMode;
  activeActor: ControllableActor;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const { camera } = useThree();
  const goalPos = useRef(new THREE.Vector3(...CAMERA_PRESETS.studio.pos));
  const goalTarget = useRef(new THREE.Vector3(...CAMERA_PRESETS.studio.target));
  const animating = useRef(false);
  const lastTracked = useRef(new THREE.Vector3(-1.45, 1.25, 0.75));
  const deltaVec = useRef(new THREE.Vector3());

  useEffect(() => {
    if (interactionMode === 'play') return;
    const cfg = CAMERA_PRESETS[preset];
    goalPos.current.set(...cfg.pos);
    goalTarget.current.set(...cfg.target);
    animating.current = true;
  }, [preset, interactionMode]);

  useEffect(() => {
    if (interactionMode !== 'play') return;
    const focus = activeActor === 'yuki' ? liveCoords.yukiPos : liveCoords.zoharPos;
    lastTracked.current.set(focus.x, focus.y + (activeActor === 'yuki' ? 1.25 : 0.1), focus.z);
    if (controlsRef.current) {
      controlsRef.current.target.copy(lastTracked.current);
      controlsRef.current.update();
    }
  }, [interactionMode, activeActor, controlsRef]);

  useFrame(() => {
    if (interactionMode === 'play' && controlsRef.current) {
      const focus = activeActor === 'yuki' ? liveCoords.yukiPos : liveCoords.zoharPos;
      const targetY = focus.y + (activeActor === 'yuki' ? 1.25 : 0.05);
      deltaVec.current.set(
        focus.x - lastTracked.current.x,
        targetY - lastTracked.current.y,
        focus.z - lastTracked.current.z,
      );
      if (deltaVec.current.lengthSq() > 0.000001) {
        camera.position.add(deltaVec.current);
        controlsRef.current.target.add(deltaVec.current);
        lastTracked.current.set(focus.x, targetY, focus.z);
        controlsRef.current.update();
      }
      return;
    }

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

function NeuralDialogueBeam({
  active,
  speaking,
  visitorPresent,
}: {
  active: boolean;
  speaking: EntityId | 'visitor' | null;
  visitorPresent: boolean;
}) {
  const orbRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    if (!orbRef.current || !active) return;
    const t = clock.elapsedTime;
    const partnerPos = visitorPresent
      ? new THREE.Vector3(2.65, 1.45, 1.85)
      : liveCoords.zoharPos;
    const dir = speaking === 'yuki' ? 1 : -1;
    const progress = (t * 0.9) % 1;
    const a = liveCoords.yukiPos;
    const fromX = dir === 1 ? a.x : partnerPos.x;
    const toX = dir === 1 ? partnerPos.x : a.x;
    const fromZ = dir === 1 ? a.z : partnerPos.z;
    const toZ = dir === 1 ? partnerPos.z : a.z;
    orbRef.current.position.set(
      THREE.MathUtils.lerp(fromX, toX, progress),
      1.55 + Math.sin(progress * Math.PI) * 0.3,
      THREE.MathUtils.lerp(fromZ, toZ, progress),
    );
  });

  if (!active) return null;

  return (
    <mesh ref={orbRef} position={[0, 1.5, 0.7]}>
      <sphereGeometry args={[0.085, 14, 14]} />
      <meshBasicMaterial
        color={
          speaking === 'visitor'
            ? [0.5, 3.0, 1.8]
            : speaking === 'zohar'
              ? [0.6, 2.4, 3.4]
              : [3.0, 1.0, 3.2]
        }
        toneMapped={false}
      />
    </mesh>
  );
}

interface StudioStageProps {
  speaking: EntityId | 'visitor' | null;
  thinking: EntityId | 'visitor' | null;
  memoryCount: number;
  videoElement: HTMLVideoElement | null;
  visionSource: VisionSource;
  liveConnected: boolean;
  aiDialogueActive: boolean;
  visitorConnected: boolean;
  visitorName: string;
  weather: WeatherTheme;
  onToggleWeather: () => void;
  onTriggerAiTalk: () => void;
  cameraPreset: CameraPreset;
  interactionMode: InteractionMode;
  activeActor: ControllableActor;
  gizmoMode: GizmoMode;
  selectedId: SelectableId | null;
  onSelectId: (id: SelectableId | null) => void;
  resetSignal: number;
  customProps: CustomPropItem[];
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
  visitorConnected,
  visitorName,
  weather,
  onToggleWeather,
  onTriggerAiTalk,
  cameraPreset,
  interactionMode,
  activeActor,
  gizmoMode,
  selectedId,
  onSelectId,
  resetSignal,
  customProps,
  gpuMode,
  gpuMetrics,
  onGpuMetrics,
  vrmUrl,
  getVocalAmplitude,
}: StudioStageProps) {
  const [activeTier, setActiveTier] = useState<ActiveQualityTier>('balanced');
  const [selectedObject, setSelectedObject] = useState<THREE.Object3D | null>(null);
  const [draggingGizmo, setDraggingGizmo] = useState(false);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const yukiRef = useRef<THREE.Group | null>(null);
  const zoharRef = useRef<THREE.Group | null>(null);
  const computerRef = useRef<THREE.Group | null>(null);

  const effectiveTier: ActiveQualityTier = gpuMode === 'auto' ? activeTier : gpuMode;
  const tierCfg = configForTier(effectiveTier);
  const weatherMeta = WEATHER_META[weather];
  const watchingVision = visionSource !== 'none';
  const moveMode = interactionMode === 'move';
  const playMode = interactionMode === 'play';

  useEffect(() => {
    if (!moveMode) {
      setSelectedObject(null);
      onSelectId(null);
    }
  }, [moveMode, onSelectId]);

  useEffect(() => {
    if (resetSignal === 0) return;
    resetWorldCoords();
    yukiRef.current?.position.set(-1.45, 0, 0.75);
    yukiRef.current?.rotation.set(0, 0.22, 0);
    yukiRef.current?.scale.setScalar(1);
    zoharRef.current?.position.set(1.55, 1.55, 0.65);
    zoharRef.current?.rotation.set(0, 0, 0);
    zoharRef.current?.scale.setScalar(1);
    computerRef.current?.position.set(0, 0, 0);
    computerRef.current?.rotation.set(0, 0, 0);
    computerRef.current?.scale.setScalar(1);
    setSelectedObject(null);
    onSelectId(null);
  }, [resetSignal, onSelectId]);

  useEffect(() => {
    if (!moveMode) return;
    if (selectedId === 'yuki' && yukiRef.current) setSelectedObject(yukiRef.current);
    else if (selectedId === 'zohar' && zoharRef.current) setSelectedObject(zoharRef.current);
    else if (selectedId === 'computer' && computerRef.current) setSelectedObject(computerRef.current);
    else if (selectedId === null) setSelectedObject(null);
  }, [selectedId, moveMode]);

  return (
    <Canvas
      camera={{ position: CAMERA_PRESETS.studio.pos, fov: 46, near: 0.1, far: 160 }}
      dpr={tierCfg.dpr}
      shadows={tierCfg.shadows}
      gl={{
        antialias: effectiveTier !== 'boost',
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.12,
      }}
      onPointerMissed={() => {
        if (moveMode) {
          setSelectedObject(null);
          onSelectId(null);
        }
      }}
    >
      <color attach="background" args={[weatherMeta.fogColor]} />
      <fog attach="fog" args={[weatherMeta.fogColor, 26, 78]} />

      <GpuGovernor
        mode={gpuMode}
        activeTier={activeTier}
        onTierChange={setActiveTier}
        onMetrics={onGpuMetrics}
      />

      <PostEffects enableBloom={tierCfg.bloom} />
      <AtmosphereSky weather={weather} particleCount={tierCfg.sparkleCount} />

      <CameraController
        preset={cameraPreset}
        interactionMode={interactionMode}
        activeActor={activeActor}
        controlsRef={controlsRef}
      />

      {/* Dynamic Weather-Aware Studio Lighting */}
      <ambientLight intensity={0.36} />
      <hemisphereLight args={[weatherMeta.keyLight, '#0f172a', 0.58]} />
      <directionalLight
        position={[-4, 8.5, 5]}
        intensity={1.65}
        color={weatherMeta.keyLight}
        castShadow={tierCfg.shadows}
        shadow-mapSize={[1024, 1024]}
      />
      <directionalLight position={[6, 5, -4]} intensity={1.2} color={weatherMeta.rimLight} />
      <pointLight position={[0, 2.8, -1.6]} intensity={1.2} color="#818cf8" distance={9} />

      <Stars
        radius={68}
        depth={35}
        count={tierCfg.starCount}
        factor={3.0}
        saturation={0.35}
        fade
        speed={0.3}
      />
      <Sparkles
        count={tierCfg.sparkleCount}
        scale={[18, 6, 18]}
        position={[0, 3.0, -1]}
        size={2.3}
        speed={0.22}
        color={weatherMeta.keyLight}
      />

      {/* Massive PBR Mirror-Reflective World + Walkable Glowing Stairs & Sky Terrace */}
      <ExpansiveWorld
        pillarCount={tierCfg.pillarCount}
        reflectorRes={tierCfg.reflectorRes}
        aiDialogueActive={aiDialogueActive}
      />

      {/* Interactive Physics Orbs/Cubes, Creator Chair & Physical Desk Buttons */}
      <InteractiveProps onToggleWeather={onToggleWeather} onTriggerAiTalk={onTriggerAiTalk} />

      {/* Giant 3-Monitor Computer Rig & Spinning GPU Tower */}
      <group
        ref={computerRef}
        name="computer"
        onClick={(e) => {
          if (!moveMode || !computerRef.current) return;
          e.stopPropagation();
          onSelectId('computer');
          setSelectedObject(computerRef.current);
        }}
      >
        <ComputerRig
          videoElement={videoElement}
          visionSource={visionSource}
          liveConnected={liveConnected}
          gpuMetrics={gpuMetrics}
          aiDialogueActive={aiDialogueActive}
          memoryCount={memoryCount}
          speaking={speaking === 'yuki' || speaking === 'zohar' ? speaking : null}
        />
      </group>

      {/* Sculpted Multi-Jointed Yuki with Spring Hair/Cloth Physics & Autonomous AI */}
      <YukiAvatar
        ref={yukiRef}
        speaking={speaking === 'yuki'}
        thinking={thinking === 'yuki'}
        watchingVision={watchingVision}
        talkingToZohar={aiDialogueActive && !visitorConnected}
        visitorPresent={visitorConnected}
        playable={playMode && activeActor === 'yuki'}
        selectable={moveMode}
        selected={moveMode && selectedId === 'yuki'}
        onSelect={(obj) => {
          onSelectId('yuki');
          setSelectedObject(obj);
        }}
        vrmUrl={vrmUrl}
        getVocalAmplitude={getVocalAmplitude}
      />

      {/* Zohar — Companion Drone & App Entity */}
      <ZoharEntity
        ref={zoharRef}
        speaking={speaking === 'zohar'}
        thinking={thinking === 'zohar'}
        watchingVision={watchingVision}
        talkingToYuki={aiDialogueActive && !visitorConnected}
        playable={playMode && activeActor === 'zohar'}
        followYuki={playMode && activeActor === 'yuki'}
        selectable={moveMode}
        selected={moveMode && selectedId === 'zohar'}
        onSelect={(obj) => {
          onSelectId('zohar');
          setSelectedObject(obj);
        }}
        memoryCount={memoryCount}
      />

      {/* External AI Arriving Through a Dimensional MCP Portal! */}
      <ExternalAiAvatar
        visible={visitorConnected}
        name={visitorName}
        speaking={speaking === 'visitor'}
        thinking={thinking === 'visitor'}
        watchingVision={watchingVision}
      />

      {/* User-Uploaded .glb / .gltf 3D Models */}
      {customProps.map((item) => (
        <CustomGlbProp
          key={item.id}
          item={item}
          selectable={moveMode}
          selected={moveMode && selectedId === item.id}
          onSelect={(id, obj) => {
            onSelectId(id);
            setSelectedObject(obj);
          }}
        />
      ))}

      {moveMode && selectedObject && (
        <TransformControls
          object={selectedObject}
          mode={gizmoMode}
          size={0.85}
          onMouseDown={() => setDraggingGizmo(true)}
          onMouseUp={() => setDraggingGizmo(false)}
        />
      )}

      <NeuralDialogueBeam
        active={aiDialogueActive}
        speaking={speaking}
        visitorPresent={visitorConnected}
      />

      {tierCfg.contactShadows && (
        <ContactShadows position={[0, 0.015, 0]} opacity={0.45} scale={12} blur={2.4} far={3} />
      )}

      <OrbitControls
        ref={controlsRef}
        enabled={!draggingGizmo}
        target={CAMERA_PRESETS.studio.target}
        enablePan={true}
        minDistance={2.2}
        maxDistance={28}
        minPolarAngle={Math.PI / 8}
        maxPolarAngle={Math.PI / 2.04}
      />
    </Canvas>
  );
}
