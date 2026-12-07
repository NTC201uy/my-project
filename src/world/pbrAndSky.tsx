import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';

export type WeatherTheme = 'cyber_night' | 'golden_dusk' | 'neon_rain' | 'sakura_dawn';

export const WEATHER_META: Record<
  WeatherTheme,
  {
    label: string;
    fogColor: string;
    topColor: string;
    midColor: string;
    horizonColor: string;
    keyLight: string;
    rimLight: string;
  }
> = {
  cyber_night: {
    label: 'Cyber Night',
    fogColor: '#050612',
    topColor: '#040510',
    midColor: '#13103a',
    horizonColor: '#22144f',
    keyLight: '#fce7f3',
    rimLight: '#38bdf8',
  },
  golden_dusk: {
    label: 'Golden Dusk',
    fogColor: '#1a0e1d',
    topColor: '#0d0921',
    midColor: '#4c1d4b',
    horizonColor: '#ea580c',
    keyLight: '#fed7aa',
    rimLight: '#f472b6',
  },
  neon_rain: {
    label: 'Neon Rain',
    fogColor: '#040a16',
    topColor: '#020612',
    midColor: '#0b223f',
    horizonColor: '#134e6f',
    keyLight: '#bae6fd',
    rimLight: '#e879f9',
  },
  sakura_dawn: {
    label: 'Sakura Dawn',
    fogColor: '#1b1128',
    topColor: '#1e1b4b',
    midColor: '#6d285f',
    horizonColor: '#fda4af',
    keyLight: '#ffe4e6',
    rimLight: '#c084fc',
  },
};

export function createHexPbrMaps() {
  const size = 512;
  const aC = document.createElement('canvas');
  const rC = document.createElement('canvas');
  const bC = document.createElement('canvas');
  aC.width = rC.width = bC.width = size;
  aC.height = rC.height = bC.height = size;
  const a = aC.getContext('2d')!;
  const r = rC.getContext('2d')!;
  const b = bC.getContext('2d')!;

  a.fillStyle = '#090d1e';
  a.fillRect(0, 0, size, size);
  r.fillStyle = '#484848';
  r.fillRect(0, 0, size, size);
  b.fillStyle = '#c8c8c8';
  b.fillRect(0, 0, size, size);

  for (let i = 0; i < 1600; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const w = 14 + Math.random() * 36;
    const alpha = 0.03 + Math.random() * 0.04;
    a.fillStyle = `rgba(148,163,184,${alpha})`;
    a.fillRect(x, y, w, 1.5);
  }

  a.strokeStyle = '#141d3d';
  a.lineWidth = 3;
  r.strokeStyle = '#b0b0b0';
  r.lineWidth = 4;
  b.strokeStyle = '#252525';
  b.lineWidth = 4;
  for (let p = 0; p <= size; p += 64) {
    for (const ctx of [a, r, b]) {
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

  a.fillStyle = 'rgba(56,189,248,0.25)';
  for (let x = 0; x < size; x += 64) {
    for (let y = 0; y < size; y += 64) a.fillRect(x + 4, y + 4, 4, 4);
  }

  const wrap = (c: HTMLCanvasElement, color: boolean) => {
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 8);
    tex.anisotropy = 4;
    if (color) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  return { albedo: wrap(aC, true), roughness: wrap(rC, false), bump: wrap(bC, false) };
}

const SKY_VERT = `
  varying vec3 vPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = `
  uniform float uTime;
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  varying vec3 vPos;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.05; a *= 0.5; }
    return v;
  }
  void main() {
    vec3 dir = normalize(vPos);
    float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.45, 0.68, h));
    col = mix(col, uTop, smoothstep(0.65, 0.96, h));
    vec2 uv = dir.xz / (abs(dir.y) + 0.35);
    float neb = fbm(uv * 1.4 + vec2(uTime * 0.025, -uTime * 0.015));
    float ribbon = smoothstep(0.48, 0.85, neb) * smoothstep(0.48, 0.72, h);
    col += mix(uHorizon, vec3(0.35, 0.85, 1.0), 0.5) * ribbon * 0.42;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function WeatherParticles({ weather, count }: { weather: WeatherTheme; count: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const data = useMemo(
    () =>
      Array.from({ length: count }, () => ({
        x: (Math.random() - 0.5) * 30,
        y: Math.random() * 14,
        z: (Math.random() - 0.5) * 30,
        speed: weather === 'neon_rain' ? 12 + Math.random() * 6 : 0.8 + Math.random() * 0.8,
        drift: (Math.random() - 0.5) * 0.8,
        phase: Math.random() * Math.PI * 2,
      })),
    [count, weather],
  );
  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame(({ clock }, delta) => {
    const mesh = ref.current;
    if (!mesh) return;
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime;
    const isRain = weather === 'neon_rain';
    for (let i = 0; i < data.length; i += 1) {
      const p = data[i];
      p.y -= p.speed * dt;
      if (!isRain) p.x += Math.sin(t + p.phase) * p.drift * dt;
      if (p.y < 0.1) p.y = 13 + Math.random() * 2;
      dummy.position.set(p.x, p.y, p.z);
      if (isRain) {
        dummy.rotation.set(0, 0, 0.06);
        dummy.scale.set(0.014, 0.55, 0.014);
      } else {
        dummy.rotation.set(t + p.phase, t * 0.7, p.phase);
        dummy.scale.set(0.09, 0.02, 0.06);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  if (weather !== 'neon_rain' && weather !== 'sakura_dawn') return null;

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial
        color={weather === 'neon_rain' ? [0.55, 1.9, 3.0] : [2.6, 1.2, 1.8]}
        toneMapped={false}
        transparent
        opacity={weather === 'neon_rain' ? 0.55 : 0.85}
      />
    </instancedMesh>
  );
}

export function AtmosphereAndBloom({
  weather,
  enableBloom,
  particleCount,
}: {
  weather: WeatherTheme;
  enableBloom: boolean;
  particleCount: number;
}) {
  const meta = WEATHER_META[weather];
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const targets = useMemo(
    () => ({
      top: new THREE.Color(meta.topColor),
      mid: new THREE.Color(meta.midColor),
      horizon: new THREE.Color(meta.horizonColor),
    }),
    [meta.topColor, meta.midColor, meta.horizonColor],
  );
  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uTop: { value: new THREE.Color(meta.topColor) },
      uMid: { value: new THREE.Color(meta.midColor) },
      uHorizon: { value: new THREE.Color(meta.horizonColor) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useFrame((_, delta) => {
    if (!matRef.current) return;
    matRef.current.uniforms.uTime.value += delta;
    matRef.current.uniforms.uTop.value.lerp(targets.top, 0.04);
    matRef.current.uniforms.uMid.value.lerp(targets.mid, 0.04);
    matRef.current.uniforms.uHorizon.value.lerp(targets.horizon, 0.04);
  });

  return (
    <>
      <Environment resolution={256} frames={1}>
        <Lightformer form="ring" intensity={2.2} color="#38bdf8" scale={12} position={[0, 10, 0]} rotation={[Math.PI / 2, 0, 0]} />
        <Lightformer form="rect" intensity={2.5} color="#f0abfc" scale={[10, 4, 1]} position={[-9, 4.5, 4]} target={[0, 1.5, 0]} />
        <Lightformer form="rect" intensity={2.3} color="#38bdf8" scale={[10, 4, 1]} position={[9, 4.5, -3]} target={[0, 1.5, 0]} />
        <Lightformer form="circle" intensity={1.8} color="#fbbf24" scale={5} position={[0, 3, -14]} target={[0, 1.5, 0]} />
      </Environment>

      <mesh scale={[96, 96, 96]}>
        <sphereGeometry args={[1, 32, 24]} />
        <shaderMaterial
          ref={matRef}
          vertexShader={SKY_VERT}
          fragmentShader={SKY_FRAG}
          uniforms={uniforms}
          side={THREE.BackSide}
          depthWrite={false}
        />
      </mesh>

      <mesh position={[0, 7.5, -1.5]} rotation={[0.1, 0, -0.15]}>
        <cylinderGeometry args={[1.4, 5.2, 15, 24, 1, true]} />
        <meshBasicMaterial
          color={meta.rimLight}
          transparent
          opacity={0.045}
          side={THREE.DoubleSide}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      <WeatherParticles weather={weather} count={Math.min(180, Math.max(40, particleCount * 3))} />

      {enableBloom && (
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={1.0} luminanceSmoothing={0.25} intensity={0.78} radius={0.62} />
          <Vignette eskil={false} offset={0.22} darkness={0.48} />
        </EffectComposer>
      )}
    </>
  );
}
