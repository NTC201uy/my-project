import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

interface YukiAvatarProps {
  speaking: boolean;
  thinking: boolean;
  watchingVision: boolean;
  talkingToZohar: boolean;
  vrmUrl: string | null;
  getVocalAmplitude: () => number;
}

function CustomVrmYuki({
  url,
  speaking,
  watchingVision,
  getVocalAmplitude,
}: {
  url: string;
  speaking: boolean;
  watchingVision: boolean;
  getVocalAmplitude: () => number;
}) {
  const [vrm, setVrm] = useState<VRM | null>(null);
  const groupRef = useRef<THREE.Group>(null);
  const smoothAmp = useRef(0);

  useEffect(() => {
    let active = true;
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    loader.load(
      url,
      (gltf) => {
        if (!active) return;
        const loaded = gltf.userData.vrm as VRM | undefined;
        if (!loaded) return;
        VRMUtils.removeUnnecessaryVertices(gltf.scene);
        VRMUtils.removeUnnecessaryJoints(gltf.scene);
        // Face the camera (+Z) cleanly.
        loaded.scene.rotation.y = Math.PI;
        setVrm(loaded);
      },
      undefined,
      (err) => {
        console.error('[Animate] Failed to load VRM:', err);
      },
    );

    return () => {
      active = false;
      setVrm((prev) => {
        if (prev) VRMUtils.deepDispose(prev.scene);
        return null;
      });
    };
  }, [url]);

  useFrame(({ clock }, delta) => {
    if (!vrm) return;
    const t = clock.elapsedTime;
    vrm.update(delta);

    // Real-time audio-driven lip sync (falls back to gentle motion during text replies).
    const liveAmp = getVocalAmplitude();
    const targetAmp =
      liveAmp > 0.01 ? liveAmp : speaking ? 0.3 + Math.abs(Math.sin(t * 11)) * 0.45 : 0;
    smoothAmp.current += (targetAmp - smoothAmp.current) * 0.35;

    const em = vrm.expressionManager;
    if (em) {
      em.setValue('aa', Math.min(1, smoothAmp.current * 1.15));
      em.setValue('ih', Math.min(0.6, smoothAmp.current * 0.4 * Math.abs(Math.cos(t * 9))));
      const blink = t % 4.4 < 0.13 ? 1 : 0;
      em.setValue('blink', blink);
    }

    if (groupRef.current) {
      const targetRotY = watchingVision ? 0.42 : 0.08;
      groupRef.current.rotation.y += (targetRotY - groupRef.current.rotation.y) * 0.06;
    }
  });

  if (!vrm) return null;
  return (
    <group ref={groupRef} position={[-0.75, 0, 0.25]}>
      <primitive object={vrm.scene} />
    </group>
  );
}

function StylizedYuki({
  speaking,
  thinking,
  watchingVision,
  talkingToZohar,
  getVocalAmplitude,
}: Omit<YukiAvatarProps, 'vrmUrl'>) {
  const rootRef = useRef<THREE.Group>(null);
  const torsoRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const mouthRef = useRef<THREE.Mesh>(null);
  const leftEyeRef = useRef<THREE.Group>(null);
  const rightEyeRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);
  const auraRef = useRef<THREE.Mesh>(null);
  const smoothAmp = useRef(0);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;

    // Audio-amplitude lip sync at 60fps from Gemini Live audio player.
    const liveAmp = getVocalAmplitude();
    const targetAmp =
      liveAmp > 0.01 ? liveAmp : speaking ? 0.25 + Math.abs(Math.sin(t * 12.5)) * 0.55 : 0;
    smoothAmp.current += (targetAmp - smoothAmp.current) * 0.38;

    if (rootRef.current) {
      rootRef.current.position.y = Math.sin(t * 1.5) * 0.03;
      const targetTurn = talkingToZohar ? 0.95 : watchingVision ? -2.45 : 0.22;
      rootRef.current.rotation.y += (targetTurn - rootRef.current.rotation.y) * 0.06;
    }

    if (torsoRef.current) {
      // Subtle breathing
      const breath = 1 + Math.sin(t * 2.1) * 0.015;
      torsoRef.current.scale.set(breath, 1, breath);
    }

    if (headRef.current) {
      const lookX = watchingVision ? -0.05 : Math.sin(t * 0.6) * 0.03;
      const lookY = watchingVision ? 0.22 : Math.sin(t * 0.45) * 0.08;
      const tiltZ = thinking
        ? Math.sin(t * 2.4) * 0.12
        : speaking
          ? Math.sin(t * 3.8) * 0.04
          : Math.sin(t * 0.7) * 0.025;

      headRef.current.rotation.x += (lookX - headRef.current.rotation.x) * 0.08;
      headRef.current.rotation.y += (lookY - headRef.current.rotation.y) * 0.08;
      headRef.current.rotation.z += (tiltZ - headRef.current.rotation.z) * 0.08;
    }

    if (mouthRef.current) {
      const openY = 0.22 + smoothAmp.current * 1.35;
      const widthX = 1.25 - smoothAmp.current * 0.2;
      mouthRef.current.scale.set(widthX, openY, 0.7);
    }

    const blink = t % 4.1 < 0.12 ? 0.08 : 1;
    if (leftEyeRef.current) leftEyeRef.current.scale.y = blink;
    if (rightEyeRef.current) rightEyeRef.current.scale.y = blink;

    if (leftArmRef.current && rightArmRef.current) {
      const talkGesture = speaking ? Math.sin(t * 5.2) * 0.12 : 0;
      leftArmRef.current.rotation.z = 0.22 + Math.sin(t * 1.4) * 0.04 + talkGesture;
      rightArmRef.current.rotation.z = -0.22 - Math.sin(t * 1.4 + 0.5) * 0.04 - talkGesture;
    }

    if (auraRef.current) {
      const s = 1 + smoothAmp.current * 0.25;
      auraRef.current.scale.set(s, s, 1);
    }
  });

  return (
    <group ref={rootRef} position={[-1.45, 0.05, 0.75]}>
      {/* Luminous stage ring under Yuki */}
      <mesh ref={auraRef} position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.42, 0.52, 48]} />
        <meshBasicMaterial
          color="#e879f9"
          transparent
          opacity={speaking ? 0.7 : 0.28}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Torso / jacket silhouette */}
      <group ref={torsoRef} position={[0, 0.68, 0]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.22, 0.34, 0.85, 32]} />
          <meshStandardMaterial
            color="#2b194d"
            roughness={0.35}
            metalness={0.15}
            emissive="#7e22ce"
            emissiveIntensity={speaking ? 0.35 : 0.12}
          />
        </mesh>
        {/* Glowing trim collar */}
        <mesh position={[0, 0.38, 0.02]} rotation={[0.18, 0, 0]}>
          <torusGeometry args={[0.2, 0.032, 16, 40]} />
          <meshStandardMaterial color="#f5d0fe" emissive="#e879f9" emissiveIntensity={0.8} />
        </mesh>
        {/* Neck */}
        <mesh position={[0, 0.5, 0]}>
          <cylinderGeometry args={[0.075, 0.085, 0.18, 16]} />
          <meshStandardMaterial color="#ffe4d6" roughness={0.55} />
        </mesh>
        {/* Subtle arms */}
        <mesh ref={leftArmRef} position={[-0.31, 0.1, 0]} rotation={[0, 0, 0.22]} castShadow>
          <capsuleGeometry args={[0.065, 0.42, 8, 16]} />
          <meshStandardMaterial color="#3b1d6a" roughness={0.4} />
        </mesh>
        <mesh ref={rightArmRef} position={[0.31, 0.1, 0]} rotation={[0, 0, -0.22]} castShadow>
          <capsuleGeometry args={[0.065, 0.42, 8, 16]} />
          <meshStandardMaterial color="#3b1d6a" roughness={0.4} />
        </mesh>
      </group>

      {/* Head */}
      <group ref={headRef} position={[0, 1.44, 0]}>
        {/* Face */}
        <mesh castShadow>
          <sphereGeometry args={[0.33, 36, 36]} />
          <meshStandardMaterial color="#ffe8dc" roughness={0.55} />
        </mesh>

        {/* Expressive Eyes with glowing iris + catchlight */}
        <group ref={leftEyeRef} position={[-0.115, 0.025, 0.295]}>
          <mesh>
            <sphereGeometry args={[0.052, 18, 18]} />
            <meshStandardMaterial color="#1a1033" roughness={0.15} />
          </mesh>
          <mesh position={[0, -0.008, 0.036]}>
            <sphereGeometry args={[0.028, 14, 14]} />
            <meshStandardMaterial color="#c084fc" emissive="#d946ef" emissiveIntensity={1.2} />
          </mesh>
          <mesh position={[0.016, 0.018, 0.044]}>
            <sphereGeometry args={[0.011, 10, 10]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </group>

        <group ref={rightEyeRef} position={[0.115, 0.025, 0.295]}>
          <mesh>
            <sphereGeometry args={[0.052, 18, 18]} />
            <meshStandardMaterial color="#1a1033" roughness={0.15} />
          </mesh>
          <mesh position={[0, -0.008, 0.036]}>
            <sphereGeometry args={[0.028, 14, 14]} />
            <meshStandardMaterial color="#c084fc" emissive="#d946ef" emissiveIntensity={1.2} />
          </mesh>
          <mesh position={[0.016, 0.018, 0.044]}>
            <sphereGeometry args={[0.011, 10, 10]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </group>

        {/* Soft blush */}
        <mesh position={[-0.19, -0.055, 0.255]}>
          <sphereGeometry args={[0.042, 12, 12]} />
          <meshBasicMaterial color="#fb7185" transparent opacity={0.35} />
        </mesh>
        <mesh position={[0.19, -0.055, 0.255]}>
          <sphereGeometry args={[0.042, 12, 12]} />
          <meshBasicMaterial color="#fb7185" transparent opacity={0.35} />
        </mesh>

        {/* Audio-driven mouth */}
        <mesh ref={mouthRef} position={[0, -0.12, 0.308]} scale={[1.25, 0.22, 0.7]}>
          <sphereGeometry args={[0.042, 16, 16]} />
          <meshStandardMaterial color="#9f1239" roughness={0.4} />
        </mesh>

        {/* Sculpted Hair: Crown + Back + Side Framing Locks + Twin Tails */}
        <mesh position={[0, 0.03, -0.02]}>
          <sphereGeometry args={[0.365, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.48]} />
          <meshStandardMaterial color="#4c1d95" roughness={0.35} metalness={0.2} side={THREE.DoubleSide} />
        </mesh>
        <mesh position={[0, -0.02, -0.03]}>
          <sphereGeometry args={[0.37, 32, 20, Math.PI * 0.88, Math.PI * 1.24, 0, Math.PI * 0.82]} />
          <meshStandardMaterial color="#3b0764" roughness={0.4} metalness={0.18} side={THREE.DoubleSide} />
        </mesh>
        {/* Front bangs */}
        <mesh position={[-0.08, 0.22, 0.25]} rotation={[0.45, 0.15, 0.2]}>
          <coneGeometry args={[0.085, 0.24, 12]} />
          <meshStandardMaterial color="#5b21b6" roughness={0.35} />
        </mesh>
        <mesh position={[0.07, 0.23, 0.26]} rotation={[0.45, -0.12, -0.18]}>
          <coneGeometry args={[0.085, 0.24, 12]} />
          <meshStandardMaterial color="#5b21b6" roughness={0.35} />
        </mesh>
        {/* Side framing locks */}
        <mesh position={[-0.27, -0.1, 0.12]} rotation={[0.05, 0, 0.12]}>
          <capsuleGeometry args={[0.065, 0.34, 8, 12]} />
          <meshStandardMaterial color="#4c1d95" roughness={0.35} />
        </mesh>
        <mesh position={[0.27, -0.1, 0.12]} rotation={[0.05, 0, -0.12]}>
          <capsuleGeometry args={[0.065, 0.34, 8, 12]} />
          <meshStandardMaterial color="#4c1d95" roughness={0.35} />
        </mesh>
        {/* Luminous hair clip */}
        <mesh position={[-0.22, 0.22, 0.22]} rotation={[0, 0.5, 0.35]}>
          <octahedronGeometry args={[0.055, 0]} />
          <meshStandardMaterial color="#f0abfc" emissive="#e879f9" emissiveIntensity={1.6} />
        </mesh>
      </group>

      {/* Subtle floating nameplate */}
      <Html position={[0, 2.02, 0]} center distanceFactor={6.5} zIndexRange={[5, 0]}>
        <div
          className={`pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap backdrop-blur-md transition ${
            speaking
              ? 'border-fuchsia-300/60 bg-fuchsia-500/30 text-white shadow-lg shadow-fuchsia-500/20'
              : 'border-white/15 bg-black/45 text-white/85'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              speaking ? 'bg-fuchsia-300' : thinking ? 'bg-amber-300' : 'bg-emerald-400'
            }`}
          />
          Yuki{thinking ? ' · thinking' : speaking ? ' · speaking' : ''}
        </div>
      </Html>
    </group>
  );
}

export default function YukiAvatar(props: YukiAvatarProps) {
  if (props.vrmUrl) {
    return (
      <CustomVrmYuki
        url={props.vrmUrl}
        speaking={props.speaking}
        watchingVision={props.watchingVision}
        getVocalAmplitude={props.getVocalAmplitude}
      />
    );
  }
  return <StylizedYuki {...props} />;
}
