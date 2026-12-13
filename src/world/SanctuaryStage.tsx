import { memo, useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, OrbitControls, Sparkles, Stars, TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { VisionTelemetry } from '../vision/streamingVlmEngine';
import CommandWorkstation from './CommandWorkstation';
import GpuEngine, {
  configForTier,
  type ActiveQualityTier,
  type GpuMetrics,
  type GpuQualityMode,
} from './GpuEngine';
import { AtmosphereAndBloom, WEATHER_META, type WeatherTheme } from './pbrAndSky';
import {
  liveCoords,
  resetWorldCoords,
  type GizmoMode,
  type InteractionMode,
  type PlayableActor,
} from './physicsAndNav';
import SanctuaryWorld from './SanctuaryWorld';
import YukiEyeCam from './YukiEyeCam';
import YukiPortalAvatar from './YukiPortalAvatar';
import ZoharAvatar from './ZoharAvatar';

export type CameraPreset = 'studio' | 'computer' | 'portal' | 'world';

export interface CustomGlbItem {
  id: string;
  name: string;
  url: string;
  position: [number, number, number];
}

const PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  studio: { pos: [0.1, 2.35, 5.8], target: [0, 1.35, -0.8] },
  computer: { pos: [0, 1.95, 0.85], target: [0, 1.68, -2.8] },
  portal: { pos: [0.3, 1.85, 4.3], target: [0.2, 1.35, 0.8] },
  world: { pos: [11.5, 9.2, 16.5], target: [-1.0, 1.5, -1.2] },
};

function UploadedGlb({
  item,
  selectable,
  onSelect,
}: {
  item: CustomGlbItem;
  selectable: boolean;
  onSelect: (id: string, obj: THREE.Object3D) => void;
}) {
  const [scene, setScene] = useState<THREE.Group | null>(null);
  useEffect(() => {
    let alive = true;
    new GLTFLoader().load(item.url, (gltf) => {
      if (!alive) return;
      const root = gltf.scene;
      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const s = 1.65 / Math.max(size.x, size.y, size.z, 0.001);
      root.scale.setScalar(s);
      root.position.set(-center.x * s, -box.min.y * s, -center.z * s);
      const wrap = new THREE.Group();
      wrap.add(root);
      setScene(wrap);
    });
    return () => {
      alive = false;
      setScene(null);
    };
  }, [item.url]);

  if (!scene) return null;
  return (
    <group
      name={item.id}
      position={item.position}
      onClick={(e) => {
        if (!selectable) return;
        e.stopPropagation();
        onSelect(item.id, e.eventObject);
      }}
    >
      <primitive object={scene} />
    </group>
  );
}

function CameraController({
  preset,
  mode,
  actor,
  controlsRef,
}: {
  preset: CameraPreset;
  mode: InteractionMode;
  actor: PlayableActor;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}) {
  const { camera } = useThree();
  const goalPos = useRef(new THREE.Vector3(...PRESETS.studio.pos));
  const goalTarget = useRef(new THREE.Vector3(...PRESETS.studio.target));
  const anim = useRef(false);
  const lastTracked = useRef(new THREE.Vector3(-1.35, 1.55, 0.75));
  const delta = useRef(new THREE.Vector3());

  useEffect(() => {
    if (mode === 'play') return;
    goalPos.current.set(...PRESETS[preset].pos);
    goalTarget.current.set(...PRESETS[preset].target);
    anim.current = true;
  }, [preset, mode]);

  useEffect(() => {
    if (mode !== 'play') return;
    const f = actor === 'yuki' ? liveCoords.yukiPos : liveCoords.zoharPos;
    lastTracked.current.set(f.x, f.y + (actor === 'yuki' ? 1.25 : 0.05), f.z);
    if (controlsRef.current) {
      controlsRef.current.target.copy(lastTracked.current);
      controlsRef.current.update();
    }
  }, [mode, actor, controlsRef]);

  useFrame(() => {
    if (mode === 'play' && controlsRef.current) {
      const f = actor === 'yuki' ? liveCoords.yukiPos : liveCoords.zoharPos;
      const ty = f.y + (actor === 'yuki' ? 1.25 : 0.05);
      delta.current.set(f.x - lastTracked.current.x, ty - lastTracked.current.y, f.z - lastTracked.current.z);
      if (delta.current.lengthSq() > 0.000001) {
        camera.position.add(delta.current);
        controlsRef.current.target.add(delta.current);
        lastTracked.current.set(f.x, ty, f.z);
        controlsRef.current.update();
      }
      return;
    }
    if (!anim.current) return;
    camera.position.lerp(goalPos.current, 0.08);
    if (controlsRef.current) {
      controlsRef.current.target.lerp(goalTarget.current, 0.08);
      controlsRef.current.update();
    }
    if (camera.position.distanceTo(goalPos.current) < 0.05) anim.current = false;
  });

  return null;
}

function NeuralBridgeBeam({ active, speaking }: { active: boolean; speaking: 'zohar' | 'yuki_mcp' | null }) {
  const orb = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!orb.current || !active) return;
    const p = (clock.elapsedTime * 0.9) % 1;
    const dir = speaking === 'yuki_mcp' ? -1 : 1;
    const a = liveCoords.zoharPos;
    const b = liveCoords.yukiPos;
    orb.current.position.set(
      THREE.MathUtils.lerp(dir === 1 ? a.x : b.x, dir === 1 ? b.x : a.x, p),
      1.55 + Math.sin(p * Math.PI) * 0.3,
      THREE.MathUtils.lerp(dir === 1 ? a.z : b.z, dir === 1 ? b.z : a.z, p),
    );
  });
  if (!active) return null;
  return (
    <mesh ref={orb} position={[0, 1.5, 0.8]}>
      <sphereGeometry args={[0.085, 14, 14]} />
      <meshBasicMaterial color={speaking === 'yuki_mcp' ? [0.5, 3.0, 1.9] : [0.6, 2.4, 3.4]} toneMapped={false} />
    </mesh>
  );
}

export interface SanctuaryStageProps {
  speaking: 'zohar' | 'yuki_mcp' | null;
  thinking: 'zohar' | 'yuki_mcp' | null;
  yukiConnected: boolean;
  yukiName: string;
  twoAiDialogueActive: boolean;
  videoElement: HTMLVideoElement | null;
  yukiEyeCanvas: HTMLCanvasElement | null;
  yukiEyesActive: boolean;
  yukiFreeWill: boolean;
  onYukiEyeCanvas: (canvas: HTMLCanvasElement | null) => void;
  vision: VisionTelemetry;
  liveConnected: boolean;
  memoryCount: number;
  evolutionCount: number;
  weather: WeatherTheme;
  onCycleWeather: () => void;
  onTriggerTwoAiTalk: () => void;
  cameraPreset: CameraPreset;
  interactionMode: InteractionMode;
  activeActor: PlayableActor;
  gizmoMode: GizmoMode;
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  resetSignal: number;
  customProps: CustomGlbItem[];
  gpuMode: GpuQualityMode;
  gpuMetrics: GpuMetrics;
  onGpuMetrics: (m: GpuMetrics) => void;
  vrmUrl: string | null;
  getVocalAmplitude: () => number;
}

const SanctuaryStage = memo(function SanctuaryStage(props: SanctuaryStageProps) {
  const [tier, setTier] = useState<ActiveQualityTier>('balanced');
  const [selectedObj, setSelectedObj] = useState<THREE.Object3D | null>(null);
  const [dragging, setDragging] = useState(false);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const zoharRef = useRef<THREE.Group | null>(null);
  const yukiRef = useRef<THREE.Group | null>(null);
  const pcRef = useRef<THREE.Group | null>(null);

  const effTier: ActiveQualityTier = props.gpuMode === 'auto' ? tier : props.gpuMode;
  const cfg = configForTier(effTier);
  const meta = WEATHER_META[props.weather];
  const moveMode = props.interactionMode === 'move';
  const playMode = props.interactionMode === 'play';
  const watchingVision = props.vision.source !== 'none';

  useEffect(() => {
    if (!moveMode) {
      setSelectedObj(null);
      props.onSelectId(null);
    }
  }, [moveMode, props]);

  useEffect(() => {
    if (props.resetSignal === 0) return;
    resetWorldCoords();
    zoharRef.current?.position.set(-1.35, 1.55, 0.75);
    yukiRef.current?.position.set(1.65, 0, 0.85);
    pcRef.current?.position.set(0, 0, 0);
    setSelectedObj(null);
    props.onSelectId(null);
  }, [props]);

  useEffect(() => {
    if (!moveMode) return;
    if (props.selectedId === 'zohar' && zoharRef.current) setSelectedObj(zoharRef.current);
    else if (props.selectedId === 'yuki' && yukiRef.current && props.yukiConnected) setSelectedObj(yukiRef.current);
    else if (props.selectedId === 'computer' && pcRef.current) setSelectedObj(pcRef.current);
    else if (props.selectedId === null) setSelectedObj(null);
  }, [props.selectedId, props.yukiConnected, moveMode]);

  return (
    <Canvas
      camera={{ position: PRESETS.studio.pos, fov: 46, near: 0.1, far: 160 }}
      dpr={cfg.dpr}
      shadows={cfg.shadows}
      gl={{
        antialias: effTier !== 'boost',
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.12,
      }}
      onPointerMissed={() => {
        if (moveMode) {
          setSelectedObj(null);
          props.onSelectId(null);
        }
      }}
    >
      <color attach="background" args={[meta.fogColor]} />
      <fog attach="fog" args={[meta.fogColor, 26, 78]} />

      <GpuEngine mode={props.gpuMode} activeTier={tier} onTierChange={setTier} onMetrics={props.onGpuMetrics} />
      <AtmosphereAndBloom weather={props.weather} enableBloom={cfg.bloom} particleCount={cfg.sparkleCount} />
      <CameraController preset={props.cameraPreset} mode={props.interactionMode} actor={props.activeActor} controlsRef={controlsRef} />

      <ambientLight intensity={0.36} />
      <hemisphereLight args={[meta.keyLight, '#0f172a', 0.58]} />
      <directionalLight position={[-4, 8.5, 5]} intensity={1.65} color={meta.keyLight} castShadow={cfg.shadows} shadow-mapSize={[1024, 1024]} />
      <directionalLight position={[6, 5, -4]} intensity={1.2} color={meta.rimLight} />
      <pointLight position={[0, 2.8, -1.6]} intensity={1.2} color="#818cf8" distance={9} />

      <Stars radius={68} depth={35} count={cfg.starCount} factor={3.0} saturation={0.35} fade speed={0.3} />
      <Sparkles count={cfg.sparkleCount} scale={[18, 6, 18]} position={[0, 3.0, -1]} size={2.3} speed={0.22} color={meta.keyLight} />

      <SanctuaryWorld
        pillarCount={cfg.pillarCount}
        reflectorRes={cfg.reflectorRes}
        twoAisLive={props.yukiConnected}
        weather={props.weather}
        onCycleWeather={props.onCycleWeather}
        onTriggerTwoAiTalk={props.onTriggerTwoAiTalk}
      />

      <group
        ref={pcRef}
        name="computer"
        onClick={(e) => {
          if (!moveMode || !pcRef.current) return;
          e.stopPropagation();
          props.onSelectId('computer');
          setSelectedObj(pcRef.current);
        }}
      >
        <CommandWorkstation
          videoElement={props.videoElement}
          eyeCanvas={props.yukiEyeCanvas}
          vision={props.vision}
          liveConnected={props.liveConnected}
          gpuMetrics={props.gpuMetrics}
          yukiConnected={props.yukiConnected}
          yukiName={props.yukiName}
          evolutionCount={props.evolutionCount}
          memoryCount={props.memoryCount}
        />
      </group>

      <ZoharAvatar
        ref={zoharRef}
        speaking={props.speaking === 'zohar'}
        thinking={props.thinking === 'zohar'}
        watchingVision={watchingVision}
        yukiConnected={props.yukiConnected}
        playable={playMode && props.activeActor === 'zohar'}
        followYuki={playMode && props.activeActor === 'yuki'}
        selectable={moveMode}
        selected={moveMode && props.selectedId === 'zohar'}
        onSelect={(obj) => {
          props.onSelectId('zohar');
          setSelectedObj(obj);
        }}
        memoryCount={props.memoryCount}
        getVocalAmplitude={props.getVocalAmplitude}
      />

      <YukiPortalAvatar
        ref={yukiRef}
        connected={props.yukiConnected}
        name={props.yukiName}
        speaking={props.speaking === 'yuki_mcp'}
        thinking={props.thinking === 'yuki_mcp'}
        zoharSpeaking={props.speaking === 'zohar'}
        watchingVision={watchingVision}
        freeWill={props.yukiFreeWill}
        playable={playMode && props.activeActor === 'yuki' && props.yukiConnected}
        selectable={moveMode && props.yukiConnected}
        selected={moveMode && props.selectedId === 'yuki' && dragging}
        onSelect={(obj) => {
          props.onSelectId('yuki');
          setSelectedObj(obj);
        }}
        vrmUrl={props.vrmUrl}
      />

      <YukiEyeCam
        active={props.yukiEyesActive}
        yukiConnected={props.yukiConnected}
        onEyeCanvasReady={props.onYukiEyeCanvas}
      />

      {props.customProps.map((item) => (
        <UploadedGlb
          key={item.id}
          item={item}
          selectable={moveMode}
          onSelect={(id, obj) => {
            props.onSelectId(id);
            setSelectedObj(obj);
          }}
        />
      ))}

      {moveMode && selectedObj && (
        <TransformControls
          object={selectedObj}
          mode={props.gizmoMode}
          size={0.85}
          onMouseDown={() => setDragging(true)}
          onMouseUp={() => setDragging(false)}
        />
      )}

      <NeuralBridgeBeam active={props.twoAiDialogueActive} speaking={props.speaking} />

      {cfg.contactShadows && <ContactShadows position={[0, 0.015, 0]} opacity={0.45} scale={12} blur={2.4} far={3} />}

      <OrbitControls
        ref={controlsRef}
        enabled={!dragging}
        target={PRESETS.studio.target}
        enablePan={true}
        minDistance={2.2}
        maxDistance={28}
        minPolarAngle={Math.PI / 8}
        maxPolarAngle={Math.PI / 2.04}
      />
    </Canvas>
  );
});

export default SanctuaryStage;
