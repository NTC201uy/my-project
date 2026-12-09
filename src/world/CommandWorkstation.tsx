import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { VisionTelemetry } from '../vision/streamingVlmEngine';
import type { GpuMetrics } from './GpuEngine';

interface CommandWorkstationProps {
  videoElement: HTMLVideoElement | null;
  eyeCanvas: HTMLCanvasElement | null;
  vision: VisionTelemetry;
  liveConnected: boolean;
  gpuMetrics: GpuMetrics;
  yukiConnected: boolean;
  yukiName: string;
  evolutionCount: number;
  memoryCount: number;
}

const CommandWorkstation = memo(function CommandWorkstation({
  videoElement,
  eyeCanvas,
  vision,
  liveConnected,
  gpuMetrics,
  yukiConnected,
  yukiName,
  evolutionCount,
  memoryCount,
}: CommandWorkstationProps) {
  const fan1 = useRef<THREE.Mesh>(null);
  const fan2 = useRef<THREE.Mesh>(null);
  const fan3 = useRef<THREE.Mesh>(null);
  const fpsHist = useRef<number[]>(Array(24).fill(60));
  const lastDraw = useRef(0);

  const videoTex = useMemo(() => {
    if (!videoElement) return null;
    const t = new THREE.VideoTexture(videoElement);
    t.colorSpace = THREE.SRGBColorSpace;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    return t;
  }, [videoElement]);

  const eyeTex = useMemo(() => {
    if (!eyeCanvas) return null;
    const t = new THREE.CanvasTexture(eyeCanvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    return t;
  }, [eyeCanvas]);

  useEffect(() => () => videoTex?.dispose(), [videoTex]);
  useEffect(() => () => eyeTex?.dispose(), [eyeTex]);

  const leftCanvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 384;
    c.height = 240;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { c, tex };
  }, []);

  const rightCanvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 384;
    c.height = 240;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { c, tex };
  }, []);

  const centerStandby = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return { c, tex };
  }, []);

  useEffect(() => {
    return () => {
      leftCanvas.tex.dispose();
      rightCanvas.tex.dispose();
      centerStandby.tex.dispose();
    };
  }, [leftCanvas, rightCanvas, centerStandby]);

  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    const fSpd = gpuMetrics.boostActive ? 14 : 8.5;
    if (fan1.current) fan1.current.rotation.z -= delta * fSpd;
    if (fan2.current) fan2.current.rotation.z -= delta * fSpd;
    if (fan3.current) fan3.current.rotation.z -= delta * fSpd;

    if (eyeTex && vision.source === 'yuki_eyes') {
      eyeTex.needsUpdate = true;
    }

    if (t - lastDraw.current < 0.48) return;
    lastDraw.current = t;
    fpsHist.current = [...fpsHist.current.slice(1), gpuMetrics.fps];

    // Left Monitor: Real GPU FPS + 8 FPS StreamingVLM Vision Telemetry
    const g = leftCanvas.c.getContext('2d');
    if (g) {
      g.save();
      g.scale(0.75, 0.75);
      g.fillStyle = '#060a18';
      g.fillRect(0, 0, 512, 320);
      g.strokeStyle = 'rgba(56,189,248,0.28)';
      g.lineWidth = 2;
      g.strokeRect(10, 10, 492, 300);

      g.fillStyle = '#38bdf8';
      g.font = 'bold 18px monospace';
      g.fillText('GPU + THINKSTREAM VLM TELEMETRY', 24, 42);

      const fpsCol = gpuMetrics.fps >= 55 ? '#34d399' : gpuMetrics.fps >= 38 ? '#fbbf24' : '#fb7185';
      g.fillStyle = fpsCol;
      g.font = 'bold 54px monospace';
      g.fillText(`${gpuMetrics.fps} FPS`, 24, 108);

      g.fillStyle = '#94a3b8';
      g.font = '16px monospace';
      g.fillText(`${gpuMetrics.frameMs}ms | DPR ${gpuMetrics.dpr}x | CALLS ${gpuMetrics.drawCalls}`, 24, 138);

      g.fillStyle = vision.source !== 'none' ? '#34d399' : '#64748b';
      const tsTag = vision.thinkStreamActive ? `TS:${vision.thinkPhase.toUpperCase()} RCSM:${vision.rcsmCount}` : vision.eventType.toUpperCase();
      g.fillText(
        `VISION: ${vision.actualFps}/${vision.targetFps} FPS | BUF ${vision.bufferDepth}f | ${tsTag}`,
        24,
        170,
      );

      g.fillStyle = '#1e293b';
      g.fillRect(24, 186, 464, 12);
      g.fillStyle = vision.eventType === 'scene_cut' ? '#fb7185' : '#38bdf8';
      g.fillRect(24, 186, Math.round(464 * vision.motionScore), 12);

      g.strokeStyle = fpsCol;
      g.lineWidth = 3;
      g.beginPath();
      fpsHist.current.forEach((v, i) => {
        const x = 24 + (i / (fpsHist.current.length - 1)) * 464;
        const y = 290 - Math.min(72, (v / 70) * 72);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.stroke();
      g.restore();
      leftCanvas.tex.needsUpdate = true;
    }

    // Right Monitor: Honest 1-AI vs 2-AI MCP Portal + Evolution Counter
    const r = rightCanvas.c.getContext('2d');
    if (r) {
      r.save();
      r.scale(0.75, 0.75);
      r.fillStyle = '#08071a';
      r.fillRect(0, 0, 512, 320);
      r.strokeStyle = yukiConnected ? 'rgba(52,211,153,0.45)' : 'rgba(232,121,249,0.28)';
      r.lineWidth = 2;
      r.strokeRect(10, 10, 492, 300);

      r.fillStyle = yukiConnected ? '#34d399' : '#e879f9';
      r.font = 'bold 18px monospace';
      r.fillText('ANIMATE // 2-AI MCP & EVOLUTION LINK', 24, 42);

      r.fillStyle = yukiConnected ? '#6ee7b7' : '#fbbf24';
      r.font = 'bold 26px monospace';
      r.fillText(
        yukiConnected ? `● 2 AIs LIVE: ZOHAR ↔ ${yukiName.toUpperCase()}` : '○ 1 AI ACTIVE: ZOHAR ONLY',
        24,
        92,
      );

      r.fillStyle = '#cbd5e1';
      r.font = '16px monospace';
      r.fillText(
        yukiConnected ? 'MCP PORTAL: CONNECTED (EXTERNAL AI)' : 'MCP PORTAL: AWAITING YUKI CONNECTOR',
        24,
        132,
      );
      r.fillStyle = '#7dd3fc';
      r.fillText(`SELF-EVOLUTION UPGRADES: ${evolutionCount}`, 24, 166);
      r.fillText(`SHARED MEMORY NODES:     ${memoryCount}`, 24, 198);

      for (let i = 0; i < 28; i += 1) {
        const h = yukiConnected
          ? 14 + Math.abs(Math.sin(t * 6 + i * 0.55)) * 46
          : 6 + Math.abs(Math.sin(t * 2 + i * 0.4)) * 14;
        r.fillStyle = yukiConnected ? (i % 2 === 0 ? '#34d399' : '#38bdf8') : '#818cf8';
        r.fillRect(24 + i * 16.5, 290 - h, 10, h);
      }
      r.restore();
      rightCanvas.tex.needsUpdate = true;
    }

    // Center Standby Display
    if (!videoTex) {
      const c = centerStandby.c.getContext('2d');
      if (c) {
        c.fillStyle = '#060817';
        c.fillRect(0, 0, 640, 360);
        c.strokeStyle = 'rgba(99,102,241,0.14)';
        for (let x = 0; x < 640; x += 40) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, 360);
          c.stroke();
        }
        for (let y = 0; y < 360; y += 40) {
          c.beginPath();
          c.moveTo(0, y);
          c.lineTo(640, y);
          c.stroke();
        }
        c.fillStyle = liveConnected ? '#38bdf8' : '#e879f9';
        c.font = 'bold 26px monospace';
        c.textAlign = 'center';
        c.fillText('ANIMATE // STREAMING VLM VISION STAGE', 320, 152);
        c.fillStyle = '#94a3b8';
        c.font = '17px monospace';
        c.fillText('Turn on Camera or Screen Share (up to 8 FPS live buffer)', 320, 196);
        c.textAlign = 'left';
        centerStandby.tex.needsUpdate = true;
      }
    }
  });

  const activeScreenTex =
    vision.source === 'yuki_eyes' && eyeTex
      ? eyeTex
      : videoTex && vision.source !== 'none'
        ? videoTex
        : centerStandby.tex;
  const hasLiveVideo = Boolean(
    (vision.source === 'yuki_eyes' && eyeTex) || (videoTex && vision.source !== 'none'),
  );

  return (
    <group position={[0, 0, -2.6]}>
      <mesh position={[0, 0.86, 0]} receiveShadow castShadow>
        <boxGeometry args={[4.4, 0.09, 1.45]} />
        <meshStandardMaterial color="#11162b" roughness={0.28} metalness={0.78} />
      </mesh>
      <mesh position={[0, 0.86, 0.73]}>
        <boxGeometry args={[4.38, 0.024, 0.015]} />
        <meshBasicMaterial color={hasLiveVideo ? [0.5, 2.2, 3.2] : [2.2, 0.9, 3.0]} toneMapped={false} />
      </mesh>
      <mesh position={[-1.95, 0.43, 0]} castShadow>
        <boxGeometry args={[0.14, 0.86, 1.15]} />
        <meshStandardMaterial color="#0b0f20" metalness={0.85} roughness={0.3} />
      </mesh>
      <mesh position={[1.95, 0.43, 0]} castShadow>
        <boxGeometry args={[0.14, 0.86, 1.15]} />
        <meshStandardMaterial color="#0b0f20" metalness={0.85} roughness={0.3} />
      </mesh>

      {/* Center Huge Ultrawide */}
      <group position={[0, 1.85, -0.35]}>
        <mesh castShadow>
          <boxGeometry args={[2.56, 1.42, 0.07]} />
          <meshStandardMaterial color="#0a0e1d" metalness={0.85} roughness={0.22} />
        </mesh>
        <mesh position={[0, 0, 0.04]}>
          <planeGeometry args={[2.44, 1.32]} />
          <meshBasicMaterial map={activeScreenTex} toneMapped={false} />
        </mesh>
        <mesh position={[0, -0.82, -0.05]}>
          <boxGeometry args={[0.24, 0.42, 0.1]} />
          <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.725, 0.01]}>
          <boxGeometry args={[1.8, 0.022, 0.02]} />
          <meshBasicMaterial
            color={hasLiveVideo ? [3.0, 0.7, 1.1] : liveConnected ? [0.5, 2.2, 3.2] : [1.3, 1.4, 3.0]}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Left Monitor: GPU + 8 FPS Vision */}
      <group position={[-1.88, 1.72, 0.02]} rotation={[0, 0.42, 0]}>
        <mesh castShadow>
          <boxGeometry args={[1.28, 0.84, 0.055]} />
          <meshStandardMaterial color="#0a0e1d" metalness={0.85} roughness={0.22} />
        </mesh>
        <mesh position={[0, 0, 0.032]}>
          <planeGeometry args={[1.2, 0.76]} />
          <meshBasicMaterial map={leftCanvas.tex} toneMapped={false} />
        </mesh>
        <mesh position={[0, -0.64, -0.04]}>
          <boxGeometry args={[0.12, 0.46, 0.08]} />
          <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.25} />
        </mesh>
      </group>

      {/* Right Monitor: 2-AI MCP & Evolution */}
      <group position={[1.88, 1.72, 0.02]} rotation={[0, -0.42, 0]}>
        <mesh castShadow>
          <boxGeometry args={[1.28, 0.84, 0.055]} />
          <meshStandardMaterial color="#0a0e1d" metalness={0.85} roughness={0.22} />
        </mesh>
        <mesh position={[0, 0, 0.032]}>
          <planeGeometry args={[1.2, 0.76]} />
          <meshBasicMaterial map={rightCanvas.tex} toneMapped={false} />
        </mesh>
        <mesh position={[0, -0.64, -0.04]}>
          <boxGeometry args={[0.12, 0.46, 0.08]} />
          <meshStandardMaterial color="#1e293b" metalness={0.8} roughness={0.25} />
        </mesh>
      </group>

      {/* Illuminated Glass GPU PC Tower */}
      <group position={[2.68, 1.28, -0.08]} rotation={[0, -0.18, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.56, 0.96, 0.86]} />
          <meshStandardMaterial color="#0b1024" metalness={0.85} roughness={0.2} transparent opacity={0.78} />
        </mesh>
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
        {[-0.26, 0, 0.26].map((y, idx) => (
          <mesh key={idx} ref={idx === 0 ? fan1 : idx === 1 ? fan2 : fan3} position={[0, y, 0.438]}>
            <torusGeometry args={[0.1, 0.022, 8, 6]} />
            <meshBasicMaterial
              color={gpuMetrics.boostActive ? [0.6, 2.6, 1.7] : [0.5, 2.1, 3.2]}
              toneMapped={false}
            />
          </mesh>
        ))}
        <mesh position={[-0.22, 0.1, 0.2]}>
          <boxGeometry args={[0.04, 0.65, 0.04]} />
          <meshBasicMaterial color="#e879f9" />
        </mesh>
      </group>

      {/* Keyboard + Mouse + Conduits */}
      <mesh position={[0, 0.91, 0.28]}>
        <boxGeometry args={[1.6, 0.008, 0.56]} />
        <meshStandardMaterial color="#090d1a" roughness={0.8} />
      </mesh>
      <group position={[-0.12, 0.935, 0.3]}>
        <mesh castShadow>
          <boxGeometry args={[0.78, 0.035, 0.26]} />
          <meshStandardMaterial color="#181c30" metalness={0.6} roughness={0.35} />
        </mesh>
        <mesh position={[0, -0.012, 0.135]}>
          <boxGeometry args={[0.76, 0.012, 0.01]} />
          <meshBasicMaterial color={[2.5, 0.9, 2.9]} toneMapped={false} />
        </mesh>
      </group>
      <mesh position={[0.48, 0.932, 0.3]} castShadow>
        <capsuleGeometry args={[0.045, 0.07, 6, 12]} />
        <meshStandardMaterial color="#1e243b" emissive="#38bdf8" emissiveIntensity={0.4} />
      </mesh>
      <mesh position={[-0.7, 0.012, 1.35]} rotation={[-Math.PI / 2, 0, 0.28]}>
        <planeGeometry args={[0.06, 2.5]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.45} />
      </mesh>
      <mesh position={[0.9, 0.012, 1.3]} rotation={[-Math.PI / 2, 0, -0.25]}>
        <planeGeometry args={[0.06, 2.4]} />
        <meshBasicMaterial color={yukiConnected ? '#34d399' : '#e879f9'} transparent opacity={0.45} />
      </mesh>
    </group>
  );
});

export default CommandWorkstation;
