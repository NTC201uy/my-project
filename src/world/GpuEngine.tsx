import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';

export type GpuQualityMode = 'auto' | 'ultra' | 'balanced' | 'boost';
export type ActiveQualityTier = 'ultra' | 'balanced' | 'boost';

export interface GpuMetrics {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  dpr: number;
  tier: ActiveQualityTier;
  gpuName: string;
  webgpuReady: boolean;
  boostActive: boolean;
}

export const INITIAL_GPU_METRICS: GpuMetrics = {
  fps: 60,
  frameMs: 16.7,
  drawCalls: 0,
  triangles: 0,
  geometries: 0,
  textures: 0,
  dpr: 1.35,
  tier: 'balanced',
  gpuName: 'Detecting GPU…',
  webgpuReady: typeof navigator !== 'undefined' && 'gpu' in navigator,
  boostActive: false,
};

export interface TierConfig {
  dpr: number;
  shadows: boolean;
  contactShadows: boolean;
  bloom: boolean;
  reflectorRes: number;
  starCount: number;
  sparkleCount: number;
  pillarCount: number;
}

function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;
}

export function configForTier(tier: ActiveQualityTier): TierConfig {
  const mobile = isMobileDevice();
  const maxDpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2) : 1;
  if (tier === 'ultra') {
    return {
      dpr: maxDpr,
      shadows: true,
      contactShadows: !mobile,
      bloom: true,
      reflectorRes: mobile ? 256 : 512,
      starCount: mobile ? 1400 : 2200,
      sparkleCount: mobile ? 36 : 60,
      pillarCount: 24,
    };
  }
  if (tier === 'balanced') {
    return {
      dpr: Math.min(maxDpr, mobile ? 1.15 : 1.35),
      shadows: !mobile,
      contactShadows: false,
      bloom: true,
      reflectorRes: mobile ? 128 : 256,
      starCount: mobile ? 750 : 1100,
      sparkleCount: mobile ? 18 : 30,
      pillarCount: 16,
    };
  }
  return {
    dpr: 0.85,
    shadows: false,
    contactShadows: false,
    bloom: false,
    reflectorRes: 0,
    starCount: 400,
    sparkleCount: 12,
    pillarCount: 12,
  };
}

function isLowEndGpu(name: string): boolean {
  return /swiftshader|llvmpipe|software|mali-g5|mali-t|adreno\s*[345]|intel.*hd|uhd\s*6/i.test(name);
}

export default function GpuEngine({
  mode,
  activeTier,
  onTierChange,
  onMetrics,
}: {
  mode: GpuQualityMode;
  activeTier: ActiveQualityTier;
  onTierChange: (tier: ActiveQualityTier) => void;
  onMetrics: (m: GpuMetrics) => void;
}) {
  const gl = useThree((s) => s.gl);
  const setDpr = useThree((s) => s.setDpr);
  const gpuNameRef = useRef('WebGL GPU');
  const framesRef = useRef(0);
  const accDeltaRef = useRef(0);
  const lastAtRef = useRef(performance.now());
  const lowStreakRef = useRef(0);
  const highStreakRef = useRef(0);
  const dprRef = useRef(configForTier(activeTier).dpr);

  useEffect(() => {
    try {
      const ctx = gl.getContext();
      const ext = ctx.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        const raw = String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) || 'WebGL GPU');
        gpuNameRef.current = raw.replace(/^ANGLE\s*\(([^,]+,\s*)?|\)$/g, '').trim() || raw;
        if (mode === 'auto' && isLowEndGpu(raw)) onTierChange('boost');
      }
    } catch {
      // ignore restricted debug info
    }
  }, [gl, mode, onTierChange]);

  useEffect(() => {
    const tier: ActiveQualityTier = mode === 'auto' ? activeTier : mode;
    const cfg = configForTier(tier);
    dprRef.current = cfg.dpr;
    setDpr(cfg.dpr);
    gl.shadowMap.enabled = cfg.shadows;
  }, [mode, activeTier, setDpr, gl]);

  useFrame((_, delta) => {
    framesRef.current += 1;
    accDeltaRef.current += Math.min(delta, 0.25);
    const now = performance.now();
    const elapsed = now - lastAtRef.current;
    if (elapsed < 650) return;

    const fps = Math.round((framesRef.current * 1000) / elapsed);
    const frameMs = Number(((accDeltaRef.current / Math.max(1, framesRef.current)) * 1000).toFixed(1));
    framesRef.current = 0;
    accDeltaRef.current = 0;
    lastAtRef.current = now;

    if (mode === 'auto') {
      if (fps < 44) {
        lowStreakRef.current += 1;
        highStreakRef.current = 0;
        if (lowStreakRef.current >= 2) {
          lowStreakRef.current = 0;
          if (activeTier === 'ultra') onTierChange('balanced');
          else if (activeTier === 'balanced') onTierChange('boost');
          else if (dprRef.current > 0.65) {
            dprRef.current = Number(Math.max(0.65, dprRef.current - 0.1).toFixed(2));
            setDpr(dprRef.current);
          }
        }
      } else if (fps >= 57) {
        highStreakRef.current += 1;
        lowStreakRef.current = 0;
        if (highStreakRef.current >= 5) {
          highStreakRef.current = 0;
          if (activeTier === 'boost') onTierChange('balanced');
          else if (activeTier === 'balanced' && !isLowEndGpu(gpuNameRef.current)) onTierChange('ultra');
        }
      } else {
        lowStreakRef.current = 0;
        highStreakRef.current = 0;
      }
    }

    const effectiveTier: ActiveQualityTier = mode === 'auto' ? activeTier : mode;
    onMetrics({
      fps,
      frameMs,
      drawCalls: gl.info.render.calls,
      triangles: gl.info.render.triangles,
      geometries: gl.info.memory.geometries,
      textures: gl.info.memory.textures,
      dpr: Number(gl.getPixelRatio().toFixed(2)),
      tier: effectiveTier,
      gpuName: gpuNameRef.current,
      webgpuReady: typeof navigator !== 'undefined' && 'gpu' in navigator,
      boostActive: effectiveTier === 'boost' || dprRef.current < 1,
    });
  });

  return null;
}
