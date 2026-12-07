import { forwardRef, useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { gameInput, isWalkable, liveCoords } from './gameControls';

interface YukiAvatarProps {
  speaking: boolean;
  thinking: boolean;
  watchingVision: boolean;
  talkingToZohar: boolean;
  playable: boolean;
  selectable: boolean;
  selected: boolean;
  onSelect: (obj: THREE.Object3D) => void;
  vrmUrl: string | null;
  getVocalAmplitude: () => number;
}

function useYukiLocomotion(
  groupRef: React.RefObject<THREE.Group | null>,
  playable: boolean,
  watchingVision: boolean,
  talkingToZohar: boolean,
) {
  const { camera } = useThree();
  const velocityY = useRef(0);
  const posY = useRef(0);
  const moveSpeedRef = useRef(0);
  const forwardVec = useRef(new THREE.Vector3());
  const rightVec = useRef(new THREE.Vector3());
  const moveDir = useRef(new THREE.Vector3());

  const step = (delta: number) => {
    const dt = Math.min(delta, 0.05);
    const root = groupRef.current;
    if (!root) return { speed: 0, airborne: false };

    if (playable) {
      const ix = gameInput.x;
      const iy = gameInput.y;
      const mag = Math.min(1, Math.hypot(ix, iy));

      if (mag > 0.06) {
        camera.getWorldDirection(forwardVec.current);
        forwardVec.current.y = 0;
        if (forwardVec.current.lengthSq() < 0.0001) forwardVec.current.set(0, 0, -1);
        forwardVec.current.normalize();

        rightVec.current.set(-forwardVec.current.z, 0, forwardVec.current.x);

        moveDir.current
          .set(0, 0, 0)
          .addScaledVector(forwardVec.current, iy)
          .addScaledVector(rightVec.current, ix)
          .normalize();

        const maxSpeed = gameInput.sprint ? 6.4 : 3.6;
        const speed = maxSpeed * mag;
        const nextX = root.position.x + moveDir.current.x * speed * dt;
        const nextZ = root.position.z + moveDir.current.z * speed * dt;

        if (isWalkable(nextX, nextZ)) {
          root.position.x = nextX;
          root.position.z = nextZ;
        } else if (isWalkable(nextX, root.position.z)) {
          root.position.x = nextX;
        } else if (isWalkable(root.position.x, nextZ)) {
          root.position.z = nextZ;
        }

        const targetYaw = Math.atan2(moveDir.current.x, moveDir.current.z);
        let diff = targetYaw - root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        root.rotation.y += diff * Math.min(1, dt * 12);

        moveSpeedRef.current += (speed - moveSpeedRef.current) * 0.25;
      } else {
        moveSpeedRef.current *= 0.82;
      }

      // Jump / dash physics
      if (gameInput.jumpQueued && posY.current <= 0.005) {
        velocityY.current = 5.6;
        gameInput.jumpQueued = false;
      } else {
        gameInput.jumpQueued = false;
      }

      if (posY.current > 0 || velocityY.current > 0) {
        velocityY.current -= 16.5 * dt;
        posY.current = Math.max(0, posY.current + velocityY.current * dt);
        if (posY.current === 0) velocityY.current = 0;
      }

      root.position.y = posY.current;
    } else {
      moveSpeedRef.current *= 0.8;
      if (posY.current > 0) {
        posY.current = Math.max(0, posY.current - 5 * dt);
        root.position.y = posY.current;
      }
      const targetTurn = talkingToZohar ? 0.95 : watchingVision ? -2.45 : 0.22;
      let diff = targetTurn - root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      root.rotation.y += diff * 0.06;
    }

    liveCoords.yukiPos.copy(root.position);
    liveCoords.yukiYaw = root.rotation.y;

    return { speed: moveSpeedRef.current, airborne: posY.current > 0.04 };
  };

  return step;
}

const YukiAvatar = forwardRef<THREE.Group, YukiAvatarProps>(function YukiAvatar(props, forwardedRef) {
  const {
    speaking,
    thinking,
    watchingVision,
    talkingToZohar,
    playable,
    selectable,
    selected,
    onSelect,
    vrmUrl,
    getVocalAmplitude,
  } = props;

  const localRootRef = useRef<THREE.Group | null>(null);
  const setRefs = (node: THREE.Group | null) => {
    localRootRef.current = node;
    if (typeof forwardedRef === 'function') forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const [vrm, setVrm] = useState<VRM | null>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const torsoRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const mouthRef = useRef<THREE.Mesh>(null);
  const leftEyeRef = useRef<THREE.Group>(null);
  const rightEyeRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const auraRef = useRef<THREE.Mesh>(null);
  const smoothAmp = useRef(0);
  const walkPhase = useRef(0);

  const stepLocomotion = useYukiLocomotion(localRootRef, playable, watchingVision, talkingToZohar);

  // Load optional user .vrm model
  useEffect(() => {
    if (!vrmUrl) {
      setVrm(null);
      return;
    }
    let active = true;
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    loader.load(
      vrmUrl,
      (gltf) => {
        if (!active) return;
        const loaded = gltf.userData.vrm as VRM | undefined;
        if (!loaded) return;
        VRMUtils.removeUnnecessaryVertices(gltf.scene);
        VRMUtils.removeUnnecessaryJoints(gltf.scene);
        loaded.scene.rotation.y = Math.PI;
        setVrm(loaded);
      },
      undefined,
      (err) => console.error('[Animate] VRM load error:', err),
    );
    return () => {
      active = false;
      setVrm((prev) => {
        if (prev) VRMUtils.deepDispose(prev.scene);
        return null;
      });
    };
  }, [vrmUrl]);

  useFrame(({ clock }, delta) => {
    const t = clock.elapsedTime;
    const { speed, airborne } = stepLocomotion(delta);

    const liveAmp = getVocalAmplitude();
    const targetAmp =
      liveAmp > 0.01 ? liveAmp : speaking ? 0.25 + Math.abs(Math.sin(t * 12.5)) * 0.55 : 0;
    smoothAmp.current += (targetAmp - smoothAmp.current) * 0.38;

    if (vrm) {
      vrm.update(delta);
      const em = vrm.expressionManager;
      if (em) {
        em.setValue('aa', Math.min(1, smoothAmp.current * 1.15));
        em.setValue('ih', Math.min(0.55, smoothAmp.current * 0.35 * Math.abs(Math.cos(t * 9))));
        em.setValue('blink', t % 4.3 < 0.12 ? 1 : 0);
      }
      return;
    }

    // Stylized Yuki procedural walk/run/idle/jump animation
    const moving = speed > 0.25;
    if (moving) {
      walkPhase.current += delta * (speed * 2.6);
    }
    const stride = moving && !airborne ? Math.sin(walkPhase.current) : 0;
    const strideMag = Math.min(1, speed / 4.5);

    if (bodyRef.current) {
      const bob = moving && !airborne ? Math.abs(Math.sin(walkPhase.current)) * 0.06 * strideMag : Math.sin(t * 1.6) * 0.02;
      bodyRef.current.position.y = bob;
      const forwardLean = moving ? 0.14 * strideMag : 0;
      bodyRef.current.rotation.x += (forwardLean - bodyRef.current.rotation.x) * 0.15;
    }

    if (torsoRef.current) {
      const breath = 1 + Math.sin(t * 2.1) * 0.014;
      torsoRef.current.scale.set(breath, 1, breath);
    }

    if (headRef.current) {
      const tiltZ = thinking
        ? Math.sin(t * 2.4) * 0.12
        : speaking
          ? Math.sin(t * 3.8) * 0.04
          : Math.sin(t * 0.7) * 0.02;
      headRef.current.rotation.z += (tiltZ - headRef.current.rotation.z) * 0.08;
    }

    if (mouthRef.current) {
      mouthRef.current.scale.set(1.25 - smoothAmp.current * 0.2, 0.22 + smoothAmp.current * 1.35, 0.7);
    }

    const blink = t % 4.1 < 0.12 ? 0.08 : 1;
    if (leftEyeRef.current) leftEyeRef.current.scale.y = blink;
    if (rightEyeRef.current) rightEyeRef.current.scale.y = blink;

    // Articulated arms & legs swing smoothly while walking / running / jumping
    const legSwing = airborne ? 0.45 : stride * 0.65 * strideMag;
    const armSwing = airborne ? -0.65 : -stride * 0.55 * strideMag;
    const talkGesture = !moving && speaking ? Math.sin(t * 5.2) * 0.12 : 0;

    if (leftLegRef.current && rightLegRef.current) {
      leftLegRef.current.rotation.x += (legSwing - leftLegRef.current.rotation.x) * 0.28;
      rightLegRef.current.rotation.x += (-legSwing - rightLegRef.current.rotation.x) * 0.28;
    }
    if (leftArmRef.current && rightArmRef.current) {
      leftArmRef.current.rotation.x += (armSwing - leftArmRef.current.rotation.x) * 0.25;
      rightArmRef.current.rotation.x += (-armSwing - rightArmRef.current.rotation.x) * 0.25;
      leftArmRef.current.rotation.z = 0.2 + talkGesture;
      rightArmRef.current.rotation.z = -0.2 - talkGesture;
    }

    if (auraRef.current) {
      const s = (selected ? 1.35 : 1) + smoothAmp.current * 0.25 + (moving ? 0.15 : 0);
      auraRef.current.scale.set(s, s, 1);
    }
  });

  return (
    <group
      ref={setRefs}
      name="yuki"
      position={[-1.45, 0, 0.75]}
      onClick={(e) => {
        if (!selectable || !localRootRef.current) return;
        e.stopPropagation();
        onSelect(localRootRef.current);
      }}
    >
      {/* HDR Luminous Ground Ring under Yuki */}
      <mesh ref={auraRef} position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.42, 0.5, 48]} />
        <meshBasicMaterial
          color={selected ? [0.6, 2.5, 3.2] : speaking || playable ? [2.8, 0.9, 3.0] : [1.3, 0.5, 1.8]}
          toneMapped={false}
          transparent
          opacity={speaking || selected || playable ? 0.85 : 0.4}
          side={THREE.DoubleSide}
        />
      </mesh>

      {vrm ? (
        <primitive object={vrm.scene} />
      ) : (
        <group ref={bodyRef}>
          {/* Articulated Legs + Cyber Boots */}
          <group ref={leftLegRef} position={[-0.12, 0.54, 0]}>
            <mesh position={[0, -0.22, 0]} castShadow>
              <capsuleGeometry args={[0.068, 0.34, 8, 14]} />
              <meshStandardMaterial color="#1e1b4b" roughness={0.4} metalness={0.25} />
            </mesh>
            <mesh position={[0, -0.46, 0.03]} castShadow>
              <boxGeometry args={[0.13, 0.11, 0.21]} />
              <meshStandardMaterial color="#312e81" metalness={0.6} roughness={0.25} />
            </mesh>
            <mesh position={[0, -0.5, 0.03]}>
              <boxGeometry args={[0.14, 0.022, 0.22]} />
              <meshBasicMaterial color={[2.4, 0.8, 2.8]} toneMapped={false} />
            </mesh>
          </group>

          <group ref={rightLegRef} position={[0.12, 0.54, 0]}>
            <mesh position={[0, -0.22, 0]} castShadow>
              <capsuleGeometry args={[0.068, 0.34, 8, 14]} />
              <meshStandardMaterial color="#1e1b4b" roughness={0.4} metalness={0.25} />
            </mesh>
            <mesh position={[0, -0.46, 0.03]} castShadow>
              <boxGeometry args={[0.13, 0.11, 0.21]} />
              <meshStandardMaterial color="#312e81" metalness={0.6} roughness={0.25} />
            </mesh>
            <mesh position={[0, -0.5, 0.03]}>
              <boxGeometry args={[0.14, 0.022, 0.22]} />
              <meshBasicMaterial color={[2.4, 0.8, 2.8]} toneMapped={false} />
            </mesh>
          </group>

          {/* Torso / Futuristic Cyber-Jacket */}
          <group ref={torsoRef} position={[0, 0.92, 0]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.19, 0.27, 0.68, 32]} />
              <meshStandardMaterial
                color="#26174a"
                roughness={0.28}
                metalness={0.35}
                emissive="#6b21a8"
                emissiveIntensity={speaking ? 0.5 : 0.18}
              />
            </mesh>
            {/* Glowing HDR cyber collar */}
            <mesh position={[0, 0.31, 0.02]} rotation={[0.18, 0, 0]}>
              <torusGeometry args={[0.18, 0.028, 16, 40]} />
              <meshBasicMaterial color={[2.5, 1.0, 2.8]} toneMapped={false} />
            </mesh>
            {/* Neck */}
            <mesh position={[0, 0.42, 0]}>
              <cylinderGeometry args={[0.068, 0.078, 0.16, 16]} />
              <meshStandardMaterial color="#ffe4d6" roughness={0.55} />
            </mesh>

            {/* Articulated Arms */}
            <group ref={leftArmRef} position={[-0.25, 0.24, 0]}>
              <mesh position={[0, -0.2, 0]} castShadow>
                <capsuleGeometry args={[0.058, 0.34, 8, 14]} />
                <meshStandardMaterial color="#3b1d6a" roughness={0.35} metalness={0.25} />
              </mesh>
            </group>
            <group ref={rightArmRef} position={[0.25, 0.24, 0]}>
              <mesh position={[0, -0.2, 0]} castShadow>
                <capsuleGeometry args={[0.058, 0.34, 8, 14]} />
                <meshStandardMaterial color="#3b1d6a" roughness={0.35} metalness={0.25} />
              </mesh>
            </group>
          </group>

          {/* Head */}
          <group ref={headRef} position={[0, 1.58, 0]}>
            <mesh castShadow>
              <sphereGeometry args={[0.31, 36, 36]} />
              <meshStandardMaterial color="#ffe8dc" roughness={0.52} />
            </mesh>

            {/* Expressive Eyes with HDR glowing iris */}
            <group ref={leftEyeRef} position={[-0.108, 0.025, 0.278]}>
              <mesh>
                <sphereGeometry args={[0.048, 18, 18]} />
                <meshStandardMaterial color="#170e2e" roughness={0.12} />
              </mesh>
              <mesh position={[0, -0.008, 0.034]}>
                <sphereGeometry args={[0.026, 14, 14]} />
                <meshBasicMaterial color={[2.2, 0.85, 2.8]} toneMapped={false} />
              </mesh>
              <mesh position={[0.015, 0.016, 0.042]}>
                <sphereGeometry args={[0.01, 10, 10]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
            </group>

            <group ref={rightEyeRef} position={[0.108, 0.025, 0.278]}>
              <mesh>
                <sphereGeometry args={[0.048, 18, 18]} />
                <meshStandardMaterial color="#170e2e" roughness={0.12} />
              </mesh>
              <mesh position={[0, -0.008, 0.034]}>
                <sphereGeometry args={[0.026, 14, 14]} />
                <meshBasicMaterial color={[2.2, 0.85, 2.8]} toneMapped={false} />
              </mesh>
              <mesh position={[0.015, 0.016, 0.042]}>
                <sphereGeometry args={[0.01, 10, 10]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
            </group>

            {/* Soft Blush */}
            <mesh position={[-0.18, -0.052, 0.24]}>
              <sphereGeometry args={[0.038, 12, 12]} />
              <meshBasicMaterial color="#fb7185" transparent opacity={0.35} />
            </mesh>
            <mesh position={[0.18, -0.052, 0.24]}>
              <sphereGeometry args={[0.038, 12, 12]} />
              <meshBasicMaterial color="#fb7185" transparent opacity={0.35} />
            </mesh>

            {/* Real-time Audio-Driven Mouth */}
            <mesh ref={mouthRef} position={[0, -0.115, 0.29]} scale={[1.25, 0.22, 0.7]}>
              <sphereGeometry args={[0.04, 16, 16]} />
              <meshStandardMaterial color="#9f1239" roughness={0.4} />
            </mesh>

            {/* Sculpted Glossy Hair + Bangs + HDR Luminous Clip */}
            <mesh position={[0, 0.03, -0.02]}>
              <sphereGeometry args={[0.345, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.48]} />
              <meshStandardMaterial color="#4c1d95" roughness={0.28} metalness={0.25} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[0, -0.02, -0.03]}>
              <sphereGeometry args={[0.35, 32, 20, Math.PI * 0.88, Math.PI * 1.24, 0, Math.PI * 0.82]} />
              <meshStandardMaterial color="#3b0764" roughness={0.32} metalness={0.22} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[-0.075, 0.21, 0.235]} rotation={[0.45, 0.15, 0.2]}>
              <coneGeometry args={[0.08, 0.22, 12]} />
              <meshStandardMaterial color="#5b21b6" roughness={0.3} />
            </mesh>
            <mesh position={[0.068, 0.22, 0.245]} rotation={[0.45, -0.12, -0.18]}>
              <coneGeometry args={[0.08, 0.22, 12]} />
              <meshStandardMaterial color="#5b21b6" roughness={0.3} />
            </mesh>
            <mesh position={[-0.255, -0.1, 0.11]} rotation={[0.05, 0, 0.12]}>
              <capsuleGeometry args={[0.06, 0.32, 8, 12]} />
              <meshStandardMaterial color="#4c1d95" roughness={0.3} />
            </mesh>
            <mesh position={[0.255, -0.1, 0.11]} rotation={[0.05, 0, -0.12]}>
              <capsuleGeometry args={[0.06, 0.32, 8, 12]} />
              <meshStandardMaterial color="#4c1d95" roughness={0.3} />
            </mesh>
            <mesh position={[-0.21, 0.21, 0.21]} rotation={[0, 0.5, 0.35]}>
              <octahedronGeometry args={[0.052, 0]} />
              <meshBasicMaterial color={[2.8, 1.1, 3.0]} toneMapped={false} />
            </mesh>
          </group>
        </group>
      )}

      <Html position={[0, 2.15, 0]} center distanceFactor={6.5} zIndexRange={[5, 0]}>
        <div
          className={`pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap backdrop-blur-md transition ${
            selected
              ? 'border-sky-300 bg-sky-500/35 text-white'
              : speaking
                ? 'border-fuchsia-300/60 bg-fuchsia-500/30 text-white'
                : 'border-white/15 bg-black/45 text-white/85'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              speaking ? 'bg-fuchsia-300' : thinking ? 'bg-amber-300' : 'bg-emerald-400'
            }`}
          />
          Yuki{playable ? ' · P1' : selected ? ' · moving' : thinking ? ' · thinking' : speaking ? ' · speaking' : ''}
        </div>
      </Html>
    </group>
  );
});

export default YukiAvatar;
