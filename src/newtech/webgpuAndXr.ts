// Next-Gen Browser Hardware Probing: WebGPU Compute Adapter + WebXR Spatial AR/VR Capabilities

export interface HardwareCapabilities {
  webgpuSupported: boolean;
  webgpuVendor: string;
  webgpuArch: string;
  webgpuF16: boolean;
  webgpuMaxBufferMB: number;
  webxrVrSupported: boolean;
  webxrArSupported: boolean;
}

export const INITIAL_HW_CAPS: HardwareCapabilities = {
  webgpuSupported: false,
  webgpuVendor: 'Checking…',
  webgpuArch: '',
  webgpuF16: false,
  webgpuMaxBufferMB: 0,
  webxrVrSupported: false,
  webxrArSupported: false,
};

export async function probeNextGenHardware(): Promise<HardwareCapabilities> {
  const result: HardwareCapabilities = {
    webgpuSupported: false,
    webgpuVendor: 'Not exposed',
    webgpuArch: '',
    webgpuF16: false,
    webgpuMaxBufferMB: 0,
    webxrVrSupported: false,
    webxrArSupported: false,
  };

  // 1. Probe WebGPU Adapter
  try {
    const nav = navigator as unknown as {
      gpu?: {
        requestAdapter: () => Promise<{
          info?: { vendor?: string; architecture?: string; description?: string };
          features?: Set<string>;
          limits?: { maxBufferSize?: number };
        } | null>;
      };
    };
    if (nav.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        result.webgpuSupported = true;
        result.webgpuVendor = adapter.info?.description || adapter.info?.vendor || 'WebGPU GPU';
        result.webgpuArch = adapter.info?.architecture || 'modern';
        result.webgpuF16 = Boolean(adapter.features?.has('shader-f16'));
        result.webgpuMaxBufferMB = Math.round((adapter.limits?.maxBufferSize ?? 0) / (1024 * 1024));
      }
    }
  } catch {
    // WebGPU unavailable or disabled
  }

  // 2. Probe WebXR Spatial VR / AR
  try {
    const xr = (navigator as unknown as {
      xr?: { isSessionSupported: (mode: 'immersive-vr' | 'immersive-ar') => Promise<boolean> };
    }).xr;
    if (xr?.isSessionSupported) {
      result.webxrVrSupported = await xr.isSessionSupported('immersive-vr').catch(() => false);
      result.webxrArSupported = await xr.isSessionSupported('immersive-ar').catch(() => false);
    }
  } catch {
    // WebXR unavailable
  }

  return result;
}
