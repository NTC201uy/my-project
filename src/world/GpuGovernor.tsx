import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  configForTier,
  detectLowEndGpu,
  type ActiveQualityTier,
  type GpuMetrics,
  type GpuQualityMode,
} from './gpuTelemetry';

interface GpuGovernorProps {
  mode: GpuQualityMode;
  activeTier: ActiveQualityTier;
  onTierChange: (tier: ActiveQualityTier) => void;
  onMetrics: (metrics: GpuMetrics) => void;
}

/**
 * Measures real WebGL GPU metrics (FPS, frame time, draw calls, triangles,
 * GPU renderer string) and actively adjusts DPR + quality tier to increase FPS.
 */
export default function GpuGovernor({
  mode,
  activeTier,
  onTierChange,
  onMetrics,
}: GpuGovernorProps) {
  const gl = useThree((s) => s.gl);
  const setDpr = useThree((s) => s.setDpr);

  const gpuInfoRef = useRef({ name: 'WebGL GPU', vendor: '' });
  const framesRef = useRef(0);
  const accDeltaRef = useRef(0);
  const lastSampleRef = useRef(performance.now());
  const lowFpsStreakRef = useRef(0);
  const highFpsStreakRef = useRef(0);
  const currentDprRef = useRef(configForTier(activeTier).dpr);

  // Detect actual GPU vendor/model once via WEBGL_debug_renderer_info.
  useEffect(() => {
    try {
      const ctx = gl.getContext();
      const debugExt = ctx.getExtension('WEBGL_debug_renderer_info');
      if (debugExt) {
        const renderer = String(ctx.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || 'WebGL GPU');
        const vendor = String(ctx.getParameter(debugExt.UNMASKED_VENDOR_WEBGL) || '');
        // Clean noisy ANGLE(...) wrappers for readable HUD display.
        const cleanName = renderer.replace(/^ANGLE\s*\(([^,]+,\s*)?|\)$/g, '').trim();
        gpuInfoRef.current = { name: cleanName || renderer, vendor };

        if (mode === 'auto' && detectLowEndGpu(renderer)) {
          onTierChange('boost');
        }
      }
    } catch {
      // Browser restricted GPU debug info
    }
  }, [gl, mode, onTierChange]);

  // Apply DPR immediately whenever quality tier or manual mode changes.
  useEffect(() => {
    const targetTier: ActiveQualityTier = mode === 'auto' ? activeTier : mode;
    const targetDpr = configForTier(targetTier).dpr;
    currentDprRef.current = targetDpr;
    setDpr(targetDpr);
    gl.shadowMap.enabled = configForTier(targetTier).shadows;
  }, [mode, activeTier, setDpr, gl]);

  useFrame((_, delta) => {
    framesRef.current += 1;
    accDeltaRef.current += Math.min(delta, 0.25);

    const now = performance.now();
    const elapsed = now - lastSampleRef.current;
    if (elapsed < 650) return;

    const fps = Math.round((framesRef.current * 1000) / elapsed);
    const frameMs = Number(((accDeltaRef.current / Math.max(1, framesRef.current)) * 1000).toFixed(1));

    framesRef.current = 0;
    accDeltaRef.current = 0;
    lastSampleRef.current = now;

    // Adaptive FPS Boost Governor
    if (mode === 'auto') {
      if (fps < 44) {
        lowFpsStreakRef.current += 1;
        highFpsStreakRef.current = 0;
        if (lowFpsStreakRef.current >= 2) {
          lowFpsStreakRef.current = 0;
          if (activeTier === 'ultra') {
            onTierChange('balanced');
          } else if (activeTier === 'balanced') {
            onTierChange('boost');
          } else if (currentDprRef.current > 0.65) {
            currentDprRef.current = Number(Math.max(0.65, currentDprRef.current - 0.1).toFixed(2));
            setDpr(currentDprRef.current);
          }
        }
      } else if (fps >= 57) {
        highFpsStreakRef.current += 1;
        lowFpsStreakRef.current = 0;
        if (highFpsStreakRef.current >= 5) {
          highFpsStreakRef.current = 0;
          if (activeTier === 'boost') {
            onTierChange('balanced');
          } else if (activeTier === 'balanced' && !detectLowEndGpu(gpuInfoRef.current.name)) {
            onTierChange('ultra');
          }
        }
      } else {
        lowFpsStreakRef.current = 0;
        highFpsStreakRef.current = 0;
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
      gpuName: gpuInfoRef.current.name,
      gpuVendor: gpuInfoRef.current.vendor,
      webgpuReady: typeof navigator !== 'undefined' && 'gpu' in navigator,
      boostActive: effectiveTier === 'boost' || currentDprRef.current < 1,
    });
  });

  return null;
}
