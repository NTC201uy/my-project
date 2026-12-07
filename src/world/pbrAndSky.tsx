import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';

export type WeatherTheme =
  | 'storm_meadow'
  | 'cyber_night'
  | 'golden_dusk'
  | 'neon_rain'
  | 'sakura_dawn';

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
    isMeadow?: boolean;
  }
> = {
  storm_meadow: {
    label: 'Storm Meadow',
    fogColor: '#091120',
    topColor: '#050a14',
    midColor: '#122038',
    horizonColor: '#24354e',
    keyLight: '#e9c89b',
    rimLight: '#60a5fa',
    isMeadow: true,
  },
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

/** Procedural golden-ochre twilight meadow wheat/grass texture inspired by user's photo. */
export function createMeadowTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#5a411f');
  grad.addColorStop(0.5, '#735429');
  grad.addColorStop(1, '#433017');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Wind-swept golden grass & darker shadowed meadow patches
  for (let i = 0; i < 4200; i += 1) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const len = 8 + Math.random() * 22;
    ctx.strokeStyle =
      i % 3 === 0
        ? 'rgba(176, 134, 68, 0.22)'
        : i % 3 === 1
          ? 'rgba(42, 31, 14, 0.28)'
          : 'rgba(128, 94, 44, 0.24)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (Math.random() - 0.5) * 4);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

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
  uniform float uStorm;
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
    for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.02; a *= 0.5; }
    return v;
  }
  void main() {
    vec3 dir = normalize(vPos);
    float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.46, 0.68, h));
    col = mix(col, uTop, smoothstep(0.66, 0.96, h));

    vec2 uv = dir.xz / (abs(dir.y) + 0.34);
    float c1 = fbm(uv * 1.35 + vec2(uTime * 0.018, -uTime * 0.012));
    float c2 = fbm(uv * 2.6 - vec2(uTime * 0.01, uTime * 0.015));

    if (uStorm > 0.5) {
      // Brooding twilight storm cloud banks inspired by user's photo
      float bank = smoothstep(0.32, 0.78, c1 * 0.7 + c2 * 0.3) * smoothstep(0.47, 0.66, h);
      vec3 cloudLight = vec3(0.18, 0.28, 0.44);
      vec3 cloudShadow = vec3(0.02, 0.04, 0.09);
      col = mix(col, mix(cloudShadow, cloudLight, c2), bank * 0.85);
      // Warm distant twilight horizon rim glow
      float rim = smoothstep(0.56, 0.48, h) * smoothstep(0.42, 0.5, h);
      col += vec3(0.24, 0.17, 0.1) * rim * 0.55;
      // Subtle occasional distant cloud-top lightning shimmer
      float flash = pow(max(0.0, sin(uTime * 0.43) * sin(uTime * 1.9 + 1.1)), 18.0);
      col += vec3(0.35, 0.5, 0.8) * flash * smoothstep(0.55, 0.85, c1) * smoothstep(0.55, 0.85, h) * 0.5;
    } else {
      float ribbon = smoothstep(0.48, 0.85, c1) * smoothstep(0.48, 0.72, h);
      col += mix(uHorizon, vec3(0.35, 0.85, 1.0), 0.5) * ribbon * 0.42;
    }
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
      uStorm: { value: meta.isMeadow ? 1 : 0 },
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
    matRef.current.uniforms.uStorm.value = meta.isMeadow ? 1 : 0;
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
