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
  gpuVendor: string;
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
  dpr: 1.5,
  tier: 'balanced',
  gpuName: 'Detecting GPU…',
  gpuVendor: '',
  webgpuReady: typeof navigator !== 'undefined' && 'gpu' in navigator,
  boostActive: false,
};

export interface TierConfig {
  dpr: number;
  shadows: boolean;
  contactShadows: boolean;
  starCount: number;
  sparkleCount: number;
  pillarCount: number;
}

export function configForTier(tier: ActiveQualityTier): TierConfig {
  const maxDeviceDpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  if (tier === 'ultra') {
    return {
      dpr: maxDeviceDpr,
      shadows: true,
      contactShadows: true,
      starCount: 2400,
      sparkleCount: 64,
      pillarCount: 24,
    };
  }
  if (tier === 'balanced') {
    return {
      dpr: Math.min(maxDeviceDpr, 1.35),
      shadows: true,
      contactShadows: false,
      starCount: 1200,
      sparkleCount: 32,
      pillarCount: 16,
    };
  }
  // Max FPS Boost tier: cuts pixel fill rate + shadow passes dramatically
  return {
    dpr: 0.85,
    shadows: false,
    contactShadows: false,
    starCount: 450,
    sparkleCount: 12,
    pillarCount: 12,
  };
}

export function detectLowEndGpu(rendererName: string): boolean {
  return /swiftshader|llvmpipe|software|mali-g5|mali-t|adreno\s*[345]|intel.*hd|uhd\s*6/i.test(
    rendererName,
  );
}
