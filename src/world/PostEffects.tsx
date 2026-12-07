import { Environment, Lightformer } from '@react-three/drei';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';

interface PostEffectsProps {
  enableBloom: boolean;
}

/**
 * Console-grade lighting & post-processing rig:
 * - Procedural HDR Image-Based Lighting (Environment + Lightformers) for rich PBR metal & glass sheen
 * - Selective HDR mipmap Bloom on emissive neon strips, halos, eyes, and monitors
 * - Subtle cinematic Vignette
 * Automatically steps down when GPU Boost mode disables bloom.
 */
export default function PostEffects({ enableBloom }: PostEffectsProps) {
  return (
    <>
      <Environment resolution={256} frames={1}>
        {/* Overhead cyan architectural ring softbox */}
        <Lightformer
          form="ring"
          intensity={2.2}
          color="#38bdf8"
          scale={12}
          position={[0, 10, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        {/* Warm magenta-rose key panel on left */}
        <Lightformer
          form="rect"
          intensity={2.6}
          color="#f0abfc"
          scale={[10, 4, 1]}
          position={[-9, 4.5, 4]}
          target={[0, 1.5, 0]}
        />
        {/* Cool electric-blue rim panel on right */}
        <Lightformer
          form="rect"
          intensity={2.4}
          color="#38bdf8"
          scale={[10, 4, 1]}
          position={[9, 4.5, -3]}
          target={[0, 1.5, 0]}
        />
        {/* Warm gold horizon accent */}
        <Lightformer
          form="circle"
          intensity={1.8}
          color="#fbbf24"
          scale={5}
          position={[0, 3, -14]}
          target={[0, 1.5, 0]}
        />
      </Environment>

      {enableBloom && (
        <EffectComposer multisampling={0}>
          <Bloom
            mipmapBlur
            luminanceThreshold={1.0}
            luminanceSmoothing={0.25}
            intensity={0.78}
            radius={0.62}
          />
          <Vignette eskil={false} offset={0.22} darkness={0.48} />
        </EffectComposer>
      )}
    </>
  );
}
