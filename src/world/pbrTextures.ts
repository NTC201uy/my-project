import * as THREE from 'three';

export interface PbrMaterialMaps {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

/**
 * Generates procedural AAA-style hex-tech carbon / obsidian PBR maps (Albedo,
 * Roughness, Bump) on an offscreen canvas so lights catch real micro-surface grooves
 * with zero external image downloads or broken asset paths.
 */
export function createHexDeckTextures(): PbrMaterialMaps {
  const size = 512;

  const albedoCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  albedoCanvas.width = roughCanvas.width = bumpCanvas.width = size;
  albedoCanvas.height = roughCanvas.height = bumpCanvas.height = size;

  const aCtx = albedoCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;

  // Base dark obsidian metal
  aCtx.fillStyle = '#090d1e';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#484848'; // glossy tiles
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#c8c8c8'; // raised plate surface
  bCtx.fillRect(0, 0, size, size);

  // Subtle brushed metal noise
  for (let i = 0; i < 1800; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const w = 12 + Math.random() * 40;
    const alpha = 0.03 + Math.random() * 0.04;
    aCtx.fillStyle = `rgba(148, 163, 184, ${alpha})`;
    aCtx.fillRect(x, y, w, 1.5);
    rCtx.fillStyle = `rgba(110, 110, 110, ${alpha * 2})`;
    rCtx.fillRect(x, y, w, 2);
  }

  // Architectural beveled panel grid + diagonal tech seams
  const step = 64;
  aCtx.strokeStyle = '#141d3d';
  aCtx.lineWidth = 3;
  rCtx.strokeStyle = '#b0b0b0'; // rougher seams
  rCtx.lineWidth = 4;
  bCtx.strokeStyle = '#252525'; // recessed grooves
  bCtx.lineWidth = 4;

  for (let p = 0; p <= size; p += step) {
    for (const ctx of [aCtx, rCtx, bCtx]) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }
  }

  // Fine glowing corner rivets in albedo
  aCtx.fillStyle = 'rgba(56, 189, 248, 0.25)';
  for (let x = 0; x < size; x += step) {
    for (let y = 0; y < size; y += step) {
      aCtx.fillRect(x + 4, y + 4, 4, 4);
    }
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 8);
    tex.anisotropy = 4;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  return {
    albedo: configure(albedoCanvas, true),
    roughness: configure(roughCanvas, false),
    bump: configure(bumpCanvas, false),
  };
}
