import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { liveCoords } from './physicsAndNav';

const EYE_W = 320;
const EYE_H = 180;

/**
 * Yuki's Real 3D First-Person Eye Camera (POV):
 * Renders the 3D sanctuary straight from Yuki's eyes (~4-5 FPS into a lightweight 320x180
 * offscreen WebGLRenderTarget) so:
 * 1. Yuki's own first-person perspective streams directly into Animate's real StreamingVLM!
 * 2. The user can watch a live Picture-in-Picture "Yuki's Eyes (POV)" feed in the HUD!
 */
export default function YukiEyeCam({
  active,
  yukiConnected,
  onEyeCanvasReady,
}: {
  active: boolean;
  yukiConnected: boolean;
  onEyeCanvasReady: (canvas: HTMLCanvasElement | null) => void;
}) {
  const { gl, scene } = useThree();
  const lastCaptureAt = useRef(0);

  const resources = useMemo(() => {
    const rt = new THREE.WebGLRenderTarget(EYE_W, EYE_H, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    });
    const eyeCam = new THREE.PerspectiveCamera(74, EYE_W / EYE_H, 0.22, 140);
    const pixels = new Uint8Array(EYE_W * EYE_H * 4);
    const flipped = new Uint8ClampedArray(EYE_W * EYE_H * 4);
    const canvas = document.createElement('canvas');
    canvas.width = EYE_W;
    canvas.height = EYE_H;
    const ctx = canvas.getContext('2d');
    const imgData = ctx ? ctx.createImageData(EYE_W, EYE_H) : null;
    return { rt, eyeCam, pixels, flipped, canvas, ctx, imgData };
  }, []);

  useEffect(() => {
    if (active && yukiConnected) {
      onEyeCanvasReady(resources.canvas);
    } else {
      onEyeCanvasReady(null);
    }
    return () => {
      onEyeCanvasReady(null);
    };
  }, [active, yukiConnected, onEyeCanvasReady, resources.canvas]);

  useEffect(() => {
    return () => {
      resources.rt.dispose();
    };
  }, [resources.rt]);

  useFrame(({ clock }) => {
    if (!active || !yukiConnected || !resources.ctx || !resources.imgData) return;
    const now = clock.elapsedTime;
    if (now - lastCaptureAt.current < 0.22) return; // ~4.5 FPS smooth zero-lag capture
    lastCaptureAt.current = now;

    const { rt, eyeCam, pixels, flipped, ctx, imgData } = resources;

    // Position camera right at Yuki's eyes, looking out along her body + head yaw/pitch!
    const totalYaw = liveCoords.yukiYaw + liveCoords.yukiHeadYaw;
    const pitch = liveCoords.yukiHeadPitch;
    const eyeX = liveCoords.yukiPos.x + Math.sin(totalYaw) * 0.16;
    const eyeY = liveCoords.yukiPos.y + 1.62;
    const eyeZ = liveCoords.yukiPos.z + Math.cos(totalYaw) * 0.16;

    eyeCam.position.set(eyeX, eyeY, eyeZ);
    const lookDist = 6.0;
    const cosP = Math.cos(pitch);
    eyeCam.lookAt(
      eyeX + Math.sin(totalYaw) * cosP * lookDist,
      eyeY + Math.sin(pitch) * lookDist,
      eyeZ + Math.cos(totalYaw) * cosP * lookDist,
    );
    eyeCam.updateMatrixWorld();

    // Temporarily hide Yuki's own mesh during her eye render pass so she sees cleanly out into the world
    const yukiObj = scene.getObjectByName('yuki');
    const prevVis = yukiObj ? yukiObj.visible : true;
    if (yukiObj) yukiObj.visible = false;

    const prevTarget = gl.getRenderTarget();
    try {
      gl.setRenderTarget(rt);
      gl.render(scene, eyeCam);
      gl.readRenderTargetPixels(rt, 0, 0, EYE_W, EYE_H, pixels);
    } finally {
      gl.setRenderTarget(prevTarget);
      if (yukiObj) yukiObj.visible = prevVis;
    }

    // Flip WebGL bottom-left origin to top-left 2D canvas coordinates
    const rowBytes = EYE_W * 4;
    for (let y = 0; y < EYE_H; y += 1) {
      const srcRow = (EYE_H - 1 - y) * rowBytes;
      const dstRow = y * rowBytes;
      flipped.set(pixels.subarray(srcRow, srcRow + rowBytes), dstRow);
    }
    imgData.data.set(flipped);
    ctx.putImageData(imgData, 0, 0);
  });

  return null;
}
