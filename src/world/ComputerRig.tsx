import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { VisionSource } from '../live/videoPipeline';
import type { GpuMetrics } from './gpuTelemetry';

interface ComputerRigProps {
  videoElement: HTMLVideoElement | null;
  visionSource: VisionSource;
  liveConnected: boolean;
  gpuMetrics: GpuMetrics;
  aiDialogueActive: boolean;
  memoryCount: number;
  speaking: 'yuki' | 'zohar' | null;
}

/**
 * Giant futuristic 3D Computer Workstation inside the Animate world:
 * - Wide curved obsidian studio desk with glowing accent trim
 * - Huge center ultrawide screen displaying the LIVE camera/screen VideoTexture
 * - Left angled screen rendering a live 2D CanvasTexture of real GPU FPS & metrics
 * - Right angled screen rendering a live AI-to-AI neural link monitor
 * - Glass PC Tower with glowing GPU card and 3 spinning fans
 * - Mechanical RGB keyboard, mouse, and creator chair
 */
export default function ComputerRig({
  videoElement,
  visionSource,
  liveConnected,
  gpuMetrics,
  aiDialogueActive,
  memoryCount,
  speaking,
}: ComputerRigProps) {
  const fan1Ref = useRef<THREE.Mesh>(null);
  const fan2Ref = useRef<THREE.Mesh>(null);
  const fan3Ref = useRef<THREE.Mesh>(null);
  const fpsHistoryRef = useRef<number[]>(Array(24).fill(60));
  const lastDrawRef = useRef(0);

  // Live video texture for the giant center ultrawide monitor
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

  // Dynamic CanvasTexture for the Left GPU Monitor
  const gpuCanvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 320;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { canvas: c, tex };
  }, []);

  // Dynamic CanvasTexture for the Right AI-to-AI Link Monitor
  const aiCanvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 320;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { canvas: c, tex };
  }, []);

  // Standby CanvasTexture for Center Ultrawide when camera/screen is off
  const centerStandby = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { canvas: c, tex };
  }, []);

  useEffect(() => {
    return () => {
      gpuCanvas.tex.dispose();
      aiCanvas.tex.dispose();
      centerStandby.tex.dispose();
    };
  }, [gpuCanvas, aiCanvas, centerStandby]);

  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    const fanSpeed = gpuMetrics.boostActive ? 14 : 8.5;
    if (fan1Ref.current) fan1Ref.current.rotation.z -= delta * fanSpeed;
    if (fan2Ref.current) fan2Ref.current.rotation.z -= delta * fanSpeed;
    if (fan3Ref.current) fan3Ref.current.rotation.z -= delta * fanSpeed;

    // Redraw side monitor canvases ~3 times per second (cheap & crisp)
    if (t - lastDrawRef.current < 0.35) return;
    lastDrawRef.current = t;

    fpsHistoryRef.current = [...fpsHistoryRef.current.slice(1), gpuMetrics.fps];

    // 1. Draw Left GPU Monitor
    const gctx = gpuCanvas.canvas.getContext('2d');
    if (gctx) {
      gctx.fillStyle = '#070b1a';
      gctx.fillRect(0, 0, 512, 320);

      gctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
      gctx.lineWidth = 2;
      gctx.strokeRect(10, 10, 492, 300);

      gctx.fillStyle = '#38bdf8';
      gctx.font = 'bold 20px monospace';
      gctx.fillText('GPU TELEMETRY // BOOST ENGINE', 26, 44);

      const fpsCol =
        gpuMetrics.fps >= 55 ? '#34d399' : gpuMetrics.fps >= 38 ? '#fbbf24' : '#fb7185';
      gctx.fillStyle = fpsCol;
      gctx.font = 'bold 64px monospace';
      gctx.fillText(`${gpuMetrics.fps} FPS`, 26, 118);

      gctx.fillStyle = '#94a3b8';
      gctx.font = '18px monospace';
      gctx.fillText(`${gpuMetrics.frameMs} ms  |  DPR ${gpuMetrics.dpr}x  |  ${gpuMetrics.tier.toUpperCase()}`, 26, 150);
      gctx.fillText(`CALLS: ${gpuMetrics.drawCalls}   TRIS: ${gpuMetrics.triangles.toLocaleString()}`, 26, 178);

      // FPS Sparkline
      gctx.strokeStyle = fpsCol;
      gctx.lineWidth = 3;
      gctx.beginPath();
      const hist = fpsHistoryRef.current;
      hist.forEach((val, idx) => {
        const x = 26 + (idx / (hist.length - 1)) * 460;
        const y = 285 - Math.min(80, (val / 70) * 80);
        if (idx === 0) gctx.moveTo(x, y);
        else gctx.lineTo(x, y);
      });
      gctx.stroke();

      gpuCanvas.tex.needsUpdate = true;
    }

    // 2. Draw Right AI-to-AI Link Monitor
    const actx = aiCanvas.canvas.getContext('2d');
    if (actx) {
      actx.fillStyle = '#09071a';
      actx.fillRect(0, 0, 512, 320);
      actx.strokeStyle = aiDialogueActive ? 'rgba(232, 121, 249, 0.5)' : 'rgba(129, 140, 248, 0.25)';
      actx.lineWidth = 2;
      actx.strokeRect(10, 10, 492, 300);

      actx.fillStyle = '#e879f9';
      actx.font = 'bold 20px monospace';
      actx.fillText('DUAL-AI LINK // YUKI <-> ZOHAR', 26, 44);

      actx.fillStyle = aiDialogueActive ? '#34d399' : '#cbd5e1';
      actx.font = 'bold 26px monospace';
      actx.fillText(aiDialogueActive ? '● AUTONOMOUS DIALOGUE LIVE' : '○ STANDBY · READY TO TALK', 26, 94);

      actx.fillStyle = '#f5d0fe';
      actx.font = '18px monospace';
      actx.fillText(`AGENT A: YUKI ${speaking === 'yuki' ? '[SPEAKING]' : '[LISTENING]'}`, 26, 144);
      actx.fillStyle = '#7dd3fc';
      actx.fillText(`AGENT B: ZOHAR ${speaking === 'zohar' ? '[SPEAKING]' : '[OBSERVING]'}`, 26, 178);
      actx.fillStyle = '#94a3b8';
      actx.fillText(`SHARED MEMORY NODES: ${memoryCount}`, 26, 214);

      // Animated waveform bars
      for (let i = 0; i < 28; i += 1) {
        const h = speaking
          ? 12 + Math.abs(Math.sin(t * 7 + i * 0.6)) * 46
          : 6 + Math.abs(Math.sin(t * 2 + i * 0.4)) * 12;
        actx.fillStyle = i % 2 === 0 ? '#e879f9' : '#38bdf8';
        actx.fillRect(26 + i * 16.5, 290 - h, 10, h);
      }

      aiCanvas.tex.needsUpdate = true;
    }

    // 3. Draw Center Standby Monitor (when no live video is playing)
    if (!videoTexture) {
      const cctx = centerStandby.canvas.getContext('2d');
      if (cctx) {
        cctx.fillStyle = '#070918';
        cctx.fillRect(0, 0, 640, 360);

        // Subtle grid
        cctx.strokeStyle = 'rgba(99, 102, 241, 0.14)';
        cctx.lineWidth = 1;
        for (let x = 0; x < 640; x += 40) {
          cctx.beginPath();
          cctx.moveTo(x, 0);
          cctx.lineTo(x, 360);
          cctx.stroke();
        }
        for (let y = 0; y < 360; y += 40) {
          cctx.beginPath();
          cctx.moveTo(0, y);
          cctx.lineTo(640, y);
          cctx.stroke();
        }

        cctx.fillStyle = liveConnected ? '#38bdf8' : '#e879f9';
        cctx.font = 'bold 28px monospace';
        cctx.textAlign = 'center';
        cctx.fillText(
          liveConnected ? 'ANIMATE OS // LIVE AUDIO CONNECTED' : 'ANIMATE STUDIO WORKSTATION',
          320,
          155,
        );
        cctx.fillStyle = '#94a3b8';
        cctx.font = '18px monospace';
        cctx.fillText('Turn on Camera or Screen Share to stream live video here', 320, 198);
        cctx.textAlign = 'left';

        centerStandby.tex.needsUpdate = true;
      }
    }
  });

  const hasLiveVideo = Boolean(videoTexture && visionSource !== 'none');

  return (
    <group position={[0, 0, -2.6]}>
      {/* Main Wide Creator Desk Surface */}
      <mesh position={[0, 0.86, 0]} receiveShadow castShadow>
        <boxGeometry args={[4.4, 0.09, 1.45]} />
        <meshStandardMaterial color="#11162b" roughness={0.28} metalness={0.78} />
      </mesh>
      {/* Glowing front edge trim (HDR bloom) */}
      <mesh position={[0, 0.86, 0.73]}>
        <boxGeometry args={[4.38, 0.024, 0.015]} />
        <meshBasicMaterial
          color={hasLiveVideo ? [0.5, 2.1, 3.2] : [2.2, 0.9, 3.0]}
          toneMapped={false}
        />
      </mesh>

      {/* Sculpted Desk Legs */}
      <mesh position={[-1.95, 0.43, 0]} castShadow>
        <boxGeometry args={[0.14, 0.86, 1.15]} />
        <meshStandardMaterial color="#0b0f20" metalness={0.85} roughness={0.3} />
      </mesh>
      <mesh position={[1.95, 0.43, 0]} castShadow>
        <boxGeometry args={[0.14, 0.86, 1.15]} />
        <meshStandardMaterial color="#0b0f20" metalness={0.85} roughness={0.3} />
      </mesh>

      {/* CENTER HUGE ULTRAWIDE MONITOR */}
      <group position={[0, 1.85, -0.35]}>
        {/* Bezel */}
        <mesh castShadow>
          <boxGeometry args={[2.56, 1.42, 0.07]} />
          <meshStandardMaterial color="#0a0e1d" metalness={0.85} roughness={0.22} />
        </mesh>
        {/* Live Video or Standby Screen */}
        <mesh position={[0, 0, 0.04]}>
          <planeGeometry args={[2.44, 1.32]} />
          <meshBasicMaterial
            map={hasLiveVideo && videoTexture ? videoTexture : centerStandby.tex}
            toneMapped={false}
          />
        </mesh>
        {/* Monitor Stand Neck */}
        <mesh position={[0, -0.82, -0.05]}>
          <boxGeometry args={[0.24, 0.42, 0.1]} />
          <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.25} />
        </mesh>
        {/* Top live status bar (HDR bloom) */}
        <mesh position={[0, 0.725, 0.01]}>
          <boxGeometry args={[1.8, 0.022, 0.02]} />
          <meshBasicMaterial
            color={hasLiveVideo ? [3.0, 0.7, 1.1] : liveConnected ? [0.5, 2.2, 3.2] : [1.3, 1.4, 3.0]}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* LEFT ANGLED MONITOR — Real-Time GPU Telemetry */}
      <group position={[-1.88, 1.72, 0.02]} rotation={[0, 0.42, 0]}>
        <mesh castShadow>
          <boxGeometry args={[1.28, 0.84, 0.055]} />
          <meshStandardMaterial color="#0a0e1d" metalness={0.85} roughness={0.22} />
        </mesh>
        <mesh position={[0, 0, 0.032]}>
          <planeGeometry args={[1.2, 0.76]} />
          <meshBasicMaterial map={gpuCanvas.tex} toneMapped={false} />
        </mesh>
        <mesh position={[0, -0.64, -0.04]}>
          <boxGeometry args={[0.12, 0.46, 0.08]} />
          <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.25} />
        </mesh>
      </group>

      {/* RIGHT ANGLED MONITOR — AI-to-AI Neural Link */}
      <group position={[1.88, 1.72, 0.02]} rotation={[0, -0.42, 0]}>
        <mesh castShadow>
          <boxGeometry args={[1.28, 0.84, 0.055]} />
          <meshStandardMaterial color="#0a0e1d" metalness={0.85} roughness={0.22} />
        </mesh>
        <mesh position={[0, 0, 0.032]}>
          <planeGeometry args={[1.2, 0.76]} />
          <meshBasicMaterial map={aiCanvas.tex} toneMapped={false} />
        </mesh>
        <mesh position={[0, -0.64, -0.04]}>
          <boxGeometry args={[0.12, 0.46, 0.08]} />
          <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.25} />
        </mesh>
      </group>

      {/* ILLUMINATED GLASS GPU PC TOWER (Right side of desk) */}
      <group position={[2.68, 1.28, -0.08]} rotation={[0, -0.18, 0]}>
        {/* Outer Chassis */}
        <mesh castShadow>
          <boxGeometry args={[0.56, 0.96, 0.86]} />
          <meshStandardMaterial
            color="#0b1024"
            metalness={0.85}
            roughness={0.2}
            transparent
            opacity={0.78}
          />
        </mesh>
        {/* Internal Glowing GPU Card */}
        <mesh position={[0, -0.08, 0]}>
          <boxGeometry args={[0.42, 0.14, 0.62]} />
          <meshStandardMaterial
            color="#1e1b4b"
            emissive="#38bdf8"
            emissiveIntensity={gpuMetrics.boostActive ? 1.8 : 0.9}
            metalness={0.7}
            roughness={0.2}
          />
        </mesh>
        {/* 3 Spinning Illuminated Cooling Fans on front panel (HDR bloom) */}
        {[-0.26, 0, 0.26].map((y, idx) => (
          <mesh
            key={idx}
            ref={idx === 0 ? fan1Ref : idx === 1 ? fan2Ref : fan3Ref}
            position={[0, y, 0.438]}
          >
            <torusGeometry args={[0.1, 0.022, 8, 6]} />
            <meshBasicMaterial
              color={gpuMetrics.boostActive ? [0.6, 2.6, 1.7] : [0.5, 2.1, 3.2]}
              toneMapped={false}
            />
          </mesh>
        ))}
        {/* Vertical RGB accent pillar inside tower */}
        <mesh position={[-0.22, 0.1, 0.2]}>
          <boxGeometry args={[0.04, 0.65, 0.04]} />
          <meshBasicMaterial color="#e879f9" />
        </mesh>
      </group>

      {/* MECHANICAL RGB KEYBOARD + MOUSE + DESK MAT */}
      <mesh position={[0, 0.91, 0.28]}>
        <boxGeometry args={[1.6, 0.008, 0.56]} />
        <meshStandardMaterial color="#090d1a" roughness={0.8} />
      </mesh>
      <group position={[-0.12, 0.935, 0.3]}>
        <mesh castShadow>
          <boxGeometry args={[0.78, 0.035, 0.26]} />
          <meshStandardMaterial color="#181c30" metalness={0.6} roughness={0.35} />
        </mesh>
        {/* RGB underglow strip */}
        <mesh position={[0, -0.012, 0.135]}>
          <boxGeometry args={[0.76, 0.012, 0.01]} />
          <meshBasicMaterial color="#e879f9" />
        </mesh>
      </group>
      {/* Mouse */}
      <mesh position={[0.48, 0.932, 0.3]} castShadow>
        <capsuleGeometry args={[0.045, 0.07, 6, 12]} />
        <meshStandardMaterial color="#1e243b" emissive="#38bdf8" emissiveIntensity={0.4} />
      </mesh>

      {/* Glowing Floor Data Conduits linking the PC to Yuki & Zohar */}
      <mesh position={[-0.7, 0.012, 1.35]} rotation={[-Math.PI / 2, 0, 0.28]}>
        <planeGeometry args={[0.06, 2.5]} />
        <meshBasicMaterial color="#e879f9" transparent opacity={0.45} />
      </mesh>
      <mesh position={[0.9, 0.012, 1.3]} rotation={[-Math.PI / 2, 0, -0.25]}>
        <planeGeometry args={[0.06, 2.4]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.45} />
      </mesh>
    </group>
  );
}
