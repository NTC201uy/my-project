import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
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

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  varying vec3 vWorldPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.05;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldPos);
    float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.45, 0.68, h));
    col = mix(col, uTop, smoothstep(0.65, 0.96, h));

    // Swirling volumetric nebula / aurora ribbons in upper sky
    vec2 uv = dir.xz / (abs(dir.y) + 0.35);
    float neb = fbm(uv * 1.4 + vec2(uTime * 0.025, -uTime * 0.015));
    float ribbon = smoothstep(0.48, 0.85, neb) * smoothstep(0.48, 0.72, h);
    vec3 auroraCol = mix(uHorizon, vec3(0.35, 0.85, 1.0), 0.5);
    col += auroraCol * ribbon * 0.42;

    gl_FragColor = vec4(col, 1.0);
  }
`;

function FallingParticles({ weather, count }: { weather: WeatherTheme; count: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const particles = useMemo(
    () =>
      Array.from({ length: count }, () => ({
        x: (Math.random() - 0.5) * 30,
        y: Math.random() * 14,
        z: (Math.random() - 0.5) * 30,
        speed: weather === 'neon_rain' ? 12 + Math.random() * 6 : 0.8 + Math.random() * 0.9,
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

    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      p.y -= p.speed * dt;
      if (!isRain) {
        p.x += Math.sin(t + p.phase) * p.drift * dt;
      }
      if (p.y < 0.1) {
        p.y = 13 + Math.random() * 2;
      }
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

export default function AtmosphereSky({
  weather,
  particleCount,
}: {
  weather: WeatherTheme;
  particleCount: number;
}) {
  const meta = WEATHER_META[weather];
  const matRef = useRef<THREE.ShaderMaterial>(null);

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
    matRef.current.uniforms.uTop.value.lerp(new THREE.Color(meta.topColor), 0.04);
    matRef.current.uniforms.uMid.value.lerp(new THREE.Color(meta.midColor), 0.04);
    matRef.current.uniforms.uHorizon.value.lerp(new THREE.Color(meta.horizonColor), 0.04);
  });

  return (
    <>
      {/* Custom GLSL Volumetric Nebula Sky Dome */}
      <mesh scale={[95, 95, 95]}>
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

      {/* Subtle Volumetric Light Shafts descending over the center observatory */}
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

      <FallingParticles weather={weather} count={Math.min(180, Math.max(40, particleCount * 3))} />
    </>
  );
}
