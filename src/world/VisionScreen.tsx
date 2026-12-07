import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { VisionSource } from '../live/videoPipeline';

interface VisionScreenProps {
  videoElement: HTMLVideoElement | null;
  visionSource: VisionSource;
  liveConnected: boolean;
}

/**
 * Floating holographic glass monitor inside the 3D world.
 * Displays your live camera or screen feed as a real-time THREE.VideoTexture
 * so Yuki and Zohar visually watch the same live stream with you.
 */
export default function VisionScreen({
  videoElement,
  visionSource,
  liveConnected,
}: VisionScreenProps) {
  const frameRef = useRef<THREE.Group>(null);
  const pulseRingRef = useRef<THREE.Mesh>(null);

  const videoTexture = useMemo(() => {
    if (!videoElement) return null;
    const tex = new THREE.VideoTexture(videoElement);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }, [videoElement]);

  useEffect(() => {
    return () => {
      videoTexture?.dispose();
    };
  }, [videoTexture]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (frameRef.current) {
      frameRef.current.position.y = 1.42 + Math.sin(t * 1.1) * 0.03;
    }
    if (pulseRingRef.current) {
      pulseRingRef.current.rotation.z = t * 0.5;
    }
  });

  const active = Boolean(videoTexture && visionSource !== 'none');

  return (
    <group ref={frameRef} position={[0.18, 1.42, -1.35]} rotation={[0.04, -0.05, 0]}>
      {/* Sleek holographic glass backing */}
      <mesh>
        <boxGeometry args={[2.16, 1.26, 0.035]} />
        <meshStandardMaterial
          color="#0f172a"
          metalness={0.8}
          roughness={0.25}
          emissive={active ? '#0284c7' : '#312e81'}
          emissiveIntensity={active ? 0.45 : 0.2}
        />
      </mesh>

      {/* Screen surface */}
      {active && videoTexture ? (
        <mesh position={[0, 0, 0.022]}>
          <planeGeometry args={[2.04, 1.15]} />
          <meshBasicMaterial map={videoTexture} toneMapped={false} />
        </mesh>
      ) : (
        <group position={[0, 0, 0.022]}>
          <mesh>
            <planeGeometry args={[2.04, 1.15]} />
            <meshStandardMaterial
              color="#0b1026"
              emissive="#1e1b4b"
              emissiveIntensity={0.65}
              transparent
              opacity={0.92}
            />
          </mesh>
          <mesh ref={pulseRingRef} position={[0, 0.04, 0.005]}>
            <ringGeometry args={[0.22, 0.25, 48]} />
            <meshBasicMaterial
              color={liveConnected ? '#38bdf8' : '#818cf8'}
              transparent
              opacity={0.55}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>
      )}

      {/* Top edge accent bar */}
      <mesh position={[0, 0.64, 0.01]}>
        <boxGeometry args={[1.6, 0.018, 0.02]} />
        <meshBasicMaterial color={active ? '#38bdf8' : liveConnected ? '#e879f9' : '#6366f1'} />
      </mesh>

      <Html position={[0, -0.76, 0]} center distanceFactor={7.2} zIndexRange={[4, 0]}>
        <div className="pointer-events-none flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2.5 py-0.5 text-[10px] font-medium tracking-wide whitespace-nowrap text-slate-200/90 backdrop-blur-md">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              active ? 'bg-rose-400 animate-pulse' : liveConnected ? 'bg-sky-400' : 'bg-slate-400'
            }`}
          />
          {active
            ? visionSource === 'screen'
              ? 'LIVE SCREEN VISION'
              : 'LIVE CAMERA VISION'
            : liveConnected
              ? 'VOICE LIVE · TURN ON CAMERA OR SCREEN'
              : 'HOLOGRAPHIC VISION STAGE'}
        </div>
      </Html>
    </group>
  );
}
