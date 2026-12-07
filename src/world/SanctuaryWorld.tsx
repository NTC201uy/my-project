import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { MeshReflectorMaterial } from '@react-three/drei';
import * as THREE from 'three';
import { spatialAudio } from '../vision/audioPipeline';
import { createHexPbrMaps, createMeadowTexture, type WeatherTheme } from './pbrAndSky';
import { physicsArtifacts, stepPhysicsArtifacts } from './physicsAndNav';

/**
 * Rolling golden-ochre twilight meadow hills + silhouetted forest tree line +
 * distant tiny warm village lights — inspired directly by the user's photo!
 * Uses InstancedMesh (3 draw calls total) for silky mobile FPS.
 */
function StormMeadowLandscape() {
  const meadowTex = useMemo(() => createMeadowTexture(), []);
  const trunksRef = useRef<THREE.InstancedMesh>(null);
  const foliageRef = useRef<THREE.InstancedMesh>(null);
  const lightsRef = useRef<THREE.InstancedMesh>(null);

  const terrainGeo = useMemo(() => {
    const geo = new THREE.PlaneGeometry(130, 130, 48, 48);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, z);
      // Keep center clearing flat below the obsidian sanctuary deck, roll gently into golden hills outside
      const hillMask = THREE.MathUtils.smoothstep(r, 11, 26);
      const h =
        (Math.sin(x * 0.09) * Math.cos(z * 0.08) * 2.1 +
          Math.sin(x * 0.04 + z * 0.05) * 2.8) *
        hillMask;
      pos.setY(i, -0.35 + h);
    }
    geo.computeVertexNormals();
    return geo;
  }, []);

  useEffect(() => {
    return () => {
      meadowTex.dispose();
      terrainGeo.dispose();
    };
  }, [meadowTex, terrainGeo]);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    const treeCount = 68;
    if (trunksRef.current && foliageRef.current) {
      for (let i = 0; i < treeCount; i += 1) {
        // Frame the left/right edges & rolling forest horizon cleanly, leaving golden valley open
        const angle = (i / treeCount) * Math.PI * 2 + (i % 5) * 0.03;
        const radius = i < 16 ? 13.5 + (i % 4) * 2.2 : 24 + (i % 7) * 4.5;
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius;
        const h = 4.2 + (i % 5) * 1.4;
        const groundY =
          -0.35 +
          (Math.sin(x * 0.09) * Math.cos(z * 0.08) * 2.1 + Math.sin(x * 0.04 + z * 0.05) * 2.8) *
            THREE.MathUtils.smoothstep(radius, 11, 26);

        dummy.position.set(x, groundY + h * 0.25, z);
        dummy.scale.set(0.28, h * 0.55, 0.28);
        dummy.rotation.set(0, angle, 0);
        dummy.updateMatrix();
        trunksRef.current.setMatrixAt(i, dummy.matrix);

        dummy.position.set(x, groundY + h * 0.68, z);
        const w = 1.8 + (i % 4) * 0.65;
        dummy.scale.set(w, h * 0.72, w);
        dummy.updateMatrix();
        foliageRef.current.setMatrixAt(i, dummy.matrix);
      }
      trunksRef.current.instanceMatrix.needsUpdate = true;
      foliageRef.current.instanceMatrix.needsUpdate = true;
    }

    // Tiny distant golden village lights nestled on the far horizon ridge
    if (lightsRef.current) {
      for (let i = 0; i < 24; i += 1) {
        const a = -Math.PI * 0.85 + (i / 24) * Math.PI * 0.7;
        const r = 42 + (i % 4) * 5;
        dummy.position.set(Math.cos(a) * r, 0.6 + (i % 3) * 0.45, Math.sin(a) * r);
        dummy.scale.setScalar(0.16 + (i % 2) * 0.08);
        dummy.updateMatrix();
        lightsRef.current.setMatrixAt(i, dummy.matrix);
      }
      lightsRef.current.instanceMatrix.needsUpdate = true;
    }
  }, []);

  return (
    <group>
      {/* Rolling Golden-Amber Twilight Fields */}
      <mesh geometry={terrainGeo} receiveShadow>
        <meshStandardMaterial map={meadowTex} roughness={0.94} metalness={0.04} />
      </mesh>
      {/* Silhouetted Dark Forest Trunks */}
      <instancedMesh ref={trunksRef} args={[undefined, undefined, 68]}>
        <cylinderGeometry args={[0.45, 0.7, 1, 6]} />
        <meshStandardMaterial color="#0b0d0b" roughness={1} />
      </instancedMesh>
      {/* Silhouetted Dark Leafy Tree Canopies */}
      <instancedMesh ref={foliageRef} args={[undefined, undefined, 68]}>
        <dodecahedronGeometry args={[0.9, 1]} />
        <meshStandardMaterial color="#09110c" roughness={0.95} />
      </instancedMesh>
      {/* Distant Warm Horizon Village Lights (soft bloom!) */}
      <instancedMesh ref={lightsRef} args={[undefined, undefined, 24]}>
        <sphereGeometry args={[1, 8, 8]} />
        <meshBasicMaterial color={[2.8, 2.0, 0.9]} toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

const SanctuaryWorld = memo(function SanctuaryWorld({
  pillarCount,
  reflectorRes,
  twoAisLive,
  weather,
  onCycleWeather,
  onTriggerTwoAiTalk,
}: {
  pillarCount: number;
  reflectorRes: number;
  twoAisLive: boolean;
  weather: WeatherTheme;
  onCycleWeather: () => void;
  onTriggerTwoAiTalk: () => void;
}) {
  const pillarsRef = useRef<THREE.InstancedMesh>(null);
  const beaconsRef = useRef<THREE.InstancedMesh>(null);
  const skylineRef = useRef<THREE.InstancedMesh>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const outerRingRef = useRef<THREE.Mesh>(null);
  const propMeshRefs = useRef<Array<THREE.Mesh | null>>([]);
  const pbr = useMemo(() => createHexPbrMaps(), []);
  const propEmissives = useMemo(
    () => physicsArtifacts.map((p) => new THREE.Color(p.color[0] * 0.45, p.color[1] * 0.45, p.color[2] * 0.45)),
    [],
  );

  useEffect(() => {
    return () => {
      pbr.albedo.dispose();
      pbr.roughness.dispose();
      pbr.bump.dispose();
    };
  }, [pbr]);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    if (pillarsRef.current) {
      for (let i = 0; i < pillarCount; i += 1) {
        const a = (i / pillarCount) * Math.PI * 2;
        const r = 12.5 + (i % 2) * 2.2;
        const h = 7.2 + (i % 3) * 3.0;
        dummy.position.set(Math.cos(a) * r, h / 2 - 0.5, Math.sin(a) * r);
        dummy.rotation.set(0, -a, 0);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        pillarsRef.current.setMatrixAt(i, dummy.matrix);
      }
      pillarsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (beaconsRef.current) {
      let idx = 0;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        for (let step = 1; step <= 5; step += 1) {
          const dist = 6.5 + step * 3.0;
          for (const side of [-1, 1]) {
            if (idx >= 40) break;
            dummy.position.set(dx * dist + dz * side * 1.45, 0.35, dz * dist + dx * side * 1.45);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            beaconsRef.current.setMatrixAt(idx++, dummy.matrix);
          }
        }
      }
      beaconsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (skylineRef.current) {
      for (let i = 0; i < 48; i += 1) {
        const a = (i / 48) * Math.PI * 2 + (i % 3) * 0.04;
        const r = 27 + (i % 5) * 4.2;
        const h = 9 + ((i * 7) % 19);
        const w = 1.5 + (i % 3) * 0.9;
        dummy.position.set(Math.cos(a) * r, h / 2 - 6, Math.sin(a) * r);
        dummy.rotation.set(0, -a, 0);
        dummy.scale.set(w, h, w);
        dummy.updateMatrix();
        skylineRef.current.setMatrixAt(i, dummy.matrix);
      }
      skylineRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [pillarCount]);

  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    if (haloRef.current) haloRef.current.rotation.z += delta * (twoAisLive ? 0.14 : 0.05);
    if (outerRingRef.current) outerRingRef.current.rotation.z -= delta * 0.02;

    stepPhysicsArtifacts(delta);
    for (let i = 0; i < physicsArtifacts.length; i += 1) {
      const m = propMeshRefs.current[i];
      const b = physicsArtifacts[i];
      if (!m) continue;
      m.position.copy(b.pos);
      m.rotation.y = t * (b.heldBy ? 2.4 : 0.8) + i;
      m.rotation.x = t * 0.45 + i;
    }
  });

  return (
    <group>
      {weather === 'storm_meadow' && <StormMeadowLandscape />}

      {/* Mirror-Reflective PBR Obsidian Command Deck */}
      <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[9.6, 72]} />
        {reflectorRes > 0 ? (
          <MeshReflectorMaterial
            resolution={reflectorRes}
            blur={[260, 90]}
            mixBlur={0.75}
            mixStrength={1.65}
            roughness={0.34}
            roughnessMap={pbr.roughness}
            map={pbr.albedo}
            depthScale={0.45}
            minDepthThreshold={0.4}
            maxDepthThreshold={1.4}
            color="#c7d2fe"
            metalness={0.76}
            mirror={0.62}
          />
        ) : (
          <meshStandardMaterial
            map={pbr.albedo}
            roughnessMap={pbr.roughness}
            bumpMap={pbr.bump}
            bumpScale={0.02}
            roughness={0.28}
            metalness={0.82}
          />
        )}
      </mesh>

      <mesh position={[0, -0.18, 0]}>
        <cylinderGeometry args={[9.6, 8.6, 0.34, 72]} />
        <meshStandardMaterial color="#0b1024" roughness={0.25} metalness={0.85} />
      </mesh>

      {/* HDR Concentric Rings */}
      <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[9.38, 9.56, 72]} />
        <meshBasicMaterial color={[1.1, 1.35, 3.0]} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[5.4, 5.47, 64]} />
        <meshBasicMaterial
          color={twoAisLive ? [0.5, 2.8, 1.8] : [0.55, 1.9, 2.9]}
          toneMapped={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Walkable Glowing Staircase + Elevated Sky Terrace (y=2.2m) */}
      <group>
        {Array.from({ length: 11 }, (_, step) => {
          const t = (step + 1) / 11;
          return (
            <group key={step} position={[-6.9, t * 2.2 - 0.08, 2.6 - t * 4.4]}>
              <mesh receiveShadow castShadow>
                <boxGeometry args={[2.2, 0.14, 0.44]} />
                <meshStandardMaterial color="#101630" metalness={0.82} roughness={0.28} />
              </mesh>
              <mesh position={[0, 0.075, 0.21]}>
                <boxGeometry args={[2.16, 0.018, 0.02]} />
                <meshBasicMaterial color={[0.55, 2.0, 3.1]} toneMapped={false} />
              </mesh>
            </group>
          );
        })}
        <mesh position={[-7.1, 2.1, -4.1]} receiveShadow castShadow>
          <boxGeometry args={[3.9, 0.2, 4.7]} />
          <meshStandardMaterial map={pbr.albedo} roughnessMap={pbr.roughness} metalness={0.8} roughness={0.28} />
        </mesh>
        <mesh position={[-5.15, 2.22, -4.1]}>
          <boxGeometry args={[0.04, 0.04, 4.7]} />
          <meshBasicMaterial color={[2.6, 0.9, 2.9]} toneMapped={false} />
        </mesh>
        <mesh position={[-5.4, 1.05, -2.1]}>
          <cylinderGeometry args={[0.14, 0.18, 2.1, 16]} />
          <meshStandardMaterial color="#131938" metalness={0.85} roughness={0.25} />
        </mesh>
        <mesh position={[-5.4, 1.05, -6.0]}>
          <cylinderGeometry args={[0.14, 0.18, 2.1, 16]} />
          <meshStandardMaterial color="#131938" metalness={0.85} roughness={0.25} />
        </mesh>
      </group>

      {/* Four Grand Walkways + Outer Sanctuary Ring */}
      {[0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2].map((rot, idx) => (
        <group key={idx} rotation={[0, rot, 0]}>
          <mesh position={[0, -0.09, 15.5]} receiveShadow>
            <boxGeometry args={[2.8, 0.16, 13.5]} />
            <meshStandardMaterial color="#0c1129" roughness={0.26} metalness={0.82} />
          </mesh>
          <mesh position={[0, 0.004, 15.5]}>
            <boxGeometry args={[0.07, 0.016, 13.4]} />
            <meshBasicMaterial color={[0.45, 1.8, 2.8]} toneMapped={false} />
          </mesh>
        </group>
      ))}
      <mesh ref={outerRingRef} position={[0, -0.14, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[19.5, 23.2, 72]} />
        <meshStandardMaterial color="#0a0e24" roughness={0.32} metalness={0.82} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={haloRef} position={[0, 8.4, -3]} rotation={[Math.PI / 2.6, 0.15, 0]}>
        <torusGeometry args={[15.5, 0.09, 12, 96]} />
        <meshBasicMaterial color={twoAisLive ? [0.5, 2.8, 1.9] : [0.55, 1.9, 3.0]} toneMapped={false} />
      </mesh>

      {/* Instanced Cyber Architecture (shown on Cyber/Neon/Dusk/Sakura themes) */}
      {weather !== 'storm_meadow' && (
        <>
          <instancedMesh ref={pillarsRef} args={[undefined, undefined, pillarCount]}>
            <boxGeometry args={[0.58, 1, 0.58]} />
            <meshStandardMaterial color="#131938" emissive="#4338ca" emissiveIntensity={0.85} metalness={0.86} roughness={0.2} />
          </instancedMesh>
          <instancedMesh ref={skylineRef} args={[undefined, undefined, 48]}>
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#090c1f" emissive="#312e81" emissiveIntensity={0.55} metalness={0.72} roughness={0.35} />
          </instancedMesh>
        </>
      )}
      <instancedMesh ref={beaconsRef} args={[undefined, undefined, 40]}>
        <cylinderGeometry args={[0.055, 0.075, 0.72, 8]} />
        <meshBasicMaterial color={weather === 'storm_meadow' ? [2.6, 1.9, 0.85] : [0.7, 2.1, 3.2]} toneMapped={false} />
      </instancedMesh>

      {/* Interactive Creator Chair & Desk Buttons */}
      <group position={[0, 0, -1.15]} rotation={[0, Math.PI, 0]}>
        <mesh position={[0, 0.06, 0]}>
          <cylinderGeometry args={[0.36, 0.42, 0.08, 20]} />
          <meshStandardMaterial color="#1e293b" metalness={0.85} roughness={0.25} />
        </mesh>
        <mesh position={[0, 0.28, 0]}>
          <cylinderGeometry args={[0.05, 0.05, 0.4, 12]} />
          <meshStandardMaterial color="#334155" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[0, 0.5, 0]} castShadow>
          <boxGeometry args={[0.64, 0.09, 0.6]} />
          <meshStandardMaterial color="#171430" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.98, -0.27]} rotation={[-0.1, 0, 0]} castShadow>
          <boxGeometry args={[0.56, 0.92, 0.08]} />
          <meshStandardMaterial color="#1a1638" roughness={0.45} />
        </mesh>
        <mesh position={[0, 1.0, -0.32]} rotation={[-0.1, 0, 0]}>
          <boxGeometry args={[0.05, 0.72, 0.02]} />
          <meshBasicMaterial color={[0.6, 2.2, 3.2]} toneMapped={false} />
        </mesh>
      </group>

      <group position={[-1.55, 0.93, -2.02]}>
        <mesh
          onClick={(e) => {
            e.stopPropagation();
            spatialAudio.playChime(640);
            onCycleWeather();
          }}
        >
          <cylinderGeometry args={[0.08, 0.09, 0.04, 16]} />
          <meshBasicMaterial color={[0.6, 2.3, 3.2]} toneMapped={false} />
        </mesh>
        <mesh
          position={[0.24, 0, 0]}
          onClick={(e) => {
            e.stopPropagation();
            spatialAudio.playChime(780);
            onTriggerTwoAiTalk();
          }}
        >
          <cylinderGeometry args={[0.08, 0.09, 0.04, 16]} />
          <meshBasicMaterial color={[2.8, 0.9, 3.0]} toneMapped={false} />
        </mesh>
      </group>

      {/* Grabbable Physics Artifacts */}
      {physicsArtifacts.map((prop, idx) => (
        <mesh
          key={prop.id}
          ref={(el) => {
            propMeshRefs.current[idx] = el;
          }}
          position={[prop.pos.x, prop.pos.y, prop.pos.z]}
          castShadow
          onClick={(e) => {
            e.stopPropagation();
            prop.heldBy = null;
            prop.vel.set((Math.random() - 0.5) * 2.4, 4.6, (Math.random() - 0.5) * 2.4);
            spatialAudio.playChime(540 + idx * 90);
          }}
        >
          {prop.shape === 'orb' ? (
            <icosahedronGeometry args={[prop.radius, 1]} />
          ) : prop.shape === 'cube' ? (
            <boxGeometry args={[prop.radius * 1.6, prop.radius * 1.6, prop.radius * 1.6]} />
          ) : (
            <octahedronGeometry args={[prop.radius * 1.15, 0]} />
          )}
          <meshStandardMaterial
            color="#0f172a"
            emissive={propEmissives[idx]}
            emissiveIntensity={2.2}
            metalness={0.75}
            roughness={0.18}
          />
        </mesh>
      ))}
    </group>
  );
});

export default SanctuaryWorld;
