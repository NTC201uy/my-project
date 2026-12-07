import { forwardRef, useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { spatialAudio } from '../live/spatialAudio';
import { clearYukiAutonomy, commandYukiToggleGrab, yukiAutonomy } from './autonomousAi';
import { gameInput, liveCoords } from './gameControls';
import { getFloorHeight, resolveCollisions } from './physicsWorld';

interface YukiAvatarProps {
  speaking: boolean;
  thinking: boolean;
  watchingVision: boolean;
  talkingToZohar: boolean;
  visitorPresent: boolean;
  playable: boolean;
  selectable: boolean;
  selected: boolean;
  onSelect: (obj: THREE.Object3D) => void;
  vrmUrl: string | null;
  getVocalAmplitude: () => number;
}

const YukiAvatar = forwardRef<THREE.Group, YukiAvatarProps>(function YukiAvatar(props, forwardedRef) {
  const {
    speaking,
    thinking,
    watchingVision,
    talkingToZohar,
    visitorPresent,
    playable,
    selectable,
    selected,
    onSelect,
    vrmUrl,
    getVocalAmplitude,
  } = props;

  const { camera } = useThree();
  const localRootRef = useRef<THREE.Group | null>(null);
  const setRefs = (node: THREE.Group | null) => {
    localRootRef.current = node;
    if (typeof forwardedRef === 'function') forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const [vrm, setVrm] = useState<VRM | null>(null);

  // Hierarchical articulated joints
  const pelvisRef = useRef<THREE.Group>(null);
  const torsoRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const mouthRef = useRef<THREE.Mesh>(null);
  const leftEyeRef = useRef<THREE.Group>(null);
  const rightEyeRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftForearmRef = useRef<THREE.Group>(null);
  const rightForearmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const leftShinRef = useRef<THREE.Group>(null);
  const rightShinRef = useRef<THREE.Group>(null);
  // Secondary spring-physics bones (twin hair tails + coat hem)
  const hairLeftRef = useRef<THREE.Group>(null);
  const hairRightRef = useRef<THREE.Group>(null);
  const coatTailRef = useRef<THREE.Mesh>(null);
  const auraRef = useRef<THREE.Mesh>(null);

  // Physics & animation refs
  const smoothAmp = useRef(0);
  const walkPhase = useRef(0);
  const lastStepSide = useRef(0);
  const velocityY = useRef(0);
  const airborneOffset = useRef(0);
  const moveSpeed = useRef(0);
  const hairSway = useRef({ pitch: 0, roll: 0, vPitch: 0, vRoll: 0 });
  const prevYaw = useRef(0.22);

  const forwardVec = useRef(new THREE.Vector3());
  const rightVec = useRef(new THREE.Vector3());
  const moveDir = useRef(new THREE.Vector3());

  // Load user-uploaded VRM character if provided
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
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime;
    const root = localRootRef.current;
    if (!root) return;

    // Expire timed emotes cleanly
    if (
      yukiAutonomy.activeEmote !== 'idle' &&
      performance.now() > yukiAutonomy.emoteUntil
    ) {
      yukiAutonomy.activeEmote = 'idle';
    }

    // 1. Movement: Player input (Play mode) OR Autonomous Navigation Waypoints
    const playerMoving = playable && Math.hypot(gameInput.x, gameInput.y) > 0.06;
    if (playerMoving) {
      clearYukiAutonomy();
    }

    let currentSpeed = 0;

    if (playable) {
      const mag = Math.min(1, Math.hypot(gameInput.x, gameInput.y));
      if (mag > 0.06) {
        camera.getWorldDirection(forwardVec.current);
        forwardVec.current.y = 0;
        if (forwardVec.current.lengthSq() < 0.0001) forwardVec.current.set(0, 0, -1);
        forwardVec.current.normalize();
        rightVec.current.set(-forwardVec.current.z, 0, forwardVec.current.x);

        moveDir.current
          .set(0, 0, 0)
          .addScaledVector(forwardVec.current, gameInput.y)
          .addScaledVector(rightVec.current, gameInput.x)
          .normalize();

        const maxSpd = gameInput.sprint ? 6.6 : 3.7;
        currentSpeed = maxSpd * mag;

        const candX = root.position.x + moveDir.current.x * currentSpeed * dt;
        const candZ = root.position.z + moveDir.current.z * currentSpeed * dt;
        const resolved = resolveCollisions(candX, candZ, root.position.y);

        if (getFloorHeight(resolved.x, resolved.z) !== null) {
          root.position.x = resolved.x;
          root.position.z = resolved.z;
        } else if (getFloorHeight(resolved.x, root.position.z) !== null) {
          root.position.x = resolved.x;
        } else if (getFloorHeight(root.position.x, resolved.z) !== null) {
          root.position.z = resolved.z;
        }

        const targetYaw = Math.atan2(moveDir.current.x, moveDir.current.z);
        let diff = targetYaw - root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        root.rotation.y += diff * Math.min(1, dt * 12);
      }

      // Jump physics
      if (gameInput.jumpQueued && airborneOffset.current <= 0.005) {
        velocityY.current = 5.8;
        spatialAudio.playFootstep(root.position.x, root.position.z);
      }
      gameInput.jumpQueued = false;
    }

    // Autonomous waypoint navigation (works in Orbit/Studio mode OR when player isn't pressing keys)
    if (!playerMoving && !selected && yukiAutonomy.route.length > 0) {
      const nextPt = yukiAutonomy.route[0];
      const dx = nextPt.x - root.position.x;
      const dz = nextPt.z - root.position.z;
      const dist = Math.hypot(dx, dz);

      if (dist < 0.25) {
        yukiAutonomy.route.shift();
        if (yukiAutonomy.route.length === 0) {
          yukiAutonomy.statusLabel = '';
          if (yukiAutonomy.grabOnArrive) {
            yukiAutonomy.grabOnArrive = false;
            commandYukiToggleGrab();
          }
          if (yukiAutonomy.arriveEmote && yukiAutonomy.arriveEmote !== 'idle') {
            yukiAutonomy.activeEmote = yukiAutonomy.arriveEmote;
            yukiAutonomy.emoteUntil =
              yukiAutonomy.arriveEmote === 'sit' || yukiAutonomy.arriveEmote === 'work'
                ? Infinity
                : performance.now() + 4500;
          }
        }
      } else {
        currentSpeed = 3.1;
        const stepX = root.position.x + (dx / dist) * currentSpeed * dt;
        const stepZ = root.position.z + (dz / dist) * currentSpeed * dt;
        const resolved = resolveCollisions(stepX, stepZ, root.position.y);
        root.position.x = resolved.x;
        root.position.z = resolved.z;

        const targetYaw = Math.atan2(dx, dz);
        let diff = targetYaw - root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        root.rotation.y += diff * Math.min(1, dt * 9);
      }
    } else if (!playerMoving && !selected && yukiAutonomy.route.length === 0) {
      // Smooth idle facing toward active focus
      const targetYaw =
        yukiAutonomy.finalYaw !== null
          ? yukiAutonomy.finalYaw
          : talkingToZohar
            ? 0.95
            : visitorPresent
              ? 0.85
              : watchingVision
                ? -2.45
                : 0.22;
      let diff = targetYaw - root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      root.rotation.y += diff * 0.06;
    }

    // Smooth ground height (stair climbing!) + vertical jump arc
    if (airborneOffset.current > 0 || velocityY.current > 0) {
      velocityY.current -= 16.5 * dt;
      airborneOffset.current = Math.max(0, airborneOffset.current + velocityY.current * dt);
      if (airborneOffset.current === 0) {
        velocityY.current = 0;
        spatialAudio.playFootstep(root.position.x, root.position.z);
      }
    }
    const groundY = getFloorHeight(root.position.x, root.position.z) ?? 0;
    const targetY = groundY + airborneOffset.current;
    if (!selected) {
      root.position.y += (targetY - root.position.y) * (airborneOffset.current > 0 ? 0.9 : 0.25);
    }

    moveSpeed.current += (currentSpeed - moveSpeed.current) * 0.24;
    liveCoords.yukiPos.copy(root.position);
    liveCoords.yukiYaw = root.rotation.y;

    // Footstep sound synced to stride zero-crossings
    const moving = moveSpeed.current > 0.35;
    const airborne = airborneOffset.current > 0.05;
    if (moving && !airborne) {
      walkPhase.current += dt * (moveSpeed.current * 2.55);
      const side = Math.sin(walkPhase.current) >= 0 ? 1 : -1;
      if (side !== lastStepSide.current) {
        lastStepSide.current = side;
        spatialAudio.playFootstep(root.position.x, root.position.z);
      }
    }

    // 2. Real-Time Audio Lip Sync
    const liveAmp = getVocalAmplitude();
    const targetAmp =
      liveAmp > 0.01 ? liveAmp : speaking ? 0.25 + Math.abs(Math.sin(t * 12.5)) * 0.55 : 0;
    smoothAmp.current += (targetAmp - smoothAmp.current) * 0.38;

    // 3. Drive VRM Humanoid Rig if loaded!
    if (vrm) {
      vrm.update(delta);
      const em = vrm.expressionManager;
      if (em) {
        em.setValue('aa', Math.min(1, smoothAmp.current * 1.15));
        em.setValue('ih', Math.min(0.55, smoothAmp.current * 0.35 * Math.abs(Math.cos(t * 9))));
        em.setValue('blink', t % 4.3 < 0.12 ? 1 : 0);
        em.setValue('happy', yukiAutonomy.activeEmote === 'excited' || yukiAutonomy.activeEmote === 'wave' ? 0.8 : 0);
      }
      const hum = vrm.humanoid;
      if (hum) {
        const stride = moving && !airborne ? Math.sin(walkPhase.current) * Math.min(1, moveSpeed.current / 4.2) : 0;
        const lLeg = hum.getNormalizedBoneNode('leftUpperLeg');
        const rLeg = hum.getNormalizedBoneNode('rightUpperLeg');
        const lArm = hum.getNormalizedBoneNode('leftUpperArm');
        const rArm = hum.getNormalizedBoneNode('rightUpperArm');
        if (lLeg) lLeg.rotation.x = yukiAutonomy.activeEmote === 'sit' ? -1.3 : stride * 0.6;
        if (rLeg) rLeg.rotation.x = yukiAutonomy.activeEmote === 'sit' ? -1.3 : -stride * 0.6;
        if (lArm) lArm.rotation.z = 1.15;
        if (rArm) {
          rArm.rotation.z =
            yukiAutonomy.activeEmote === 'wave' ? -0.4 + Math.sin(t * 9) * 0.35 : -1.15;
        }
      }
      return;
    }

    // 4. Sculpted Hierarchical Yuki Rig Animation State Machine
    const emote = moving ? 'idle' : yukiAutonomy.activeEmote;
    const stride = moving && !airborne ? Math.sin(walkPhase.current) : 0;
    const strideMag = Math.min(1, moveSpeed.current / 4.4);
    const isSitting = emote === 'sit' || emote === 'work';

    if (pelvisRef.current) {
      const targetPelvisY = isSitting
        ? -0.26
        : emote === 'excited'
          ? Math.abs(Math.sin(t * 7.5)) * 0.16
          : moving && !airborne
            ? Math.abs(Math.sin(walkPhase.current)) * 0.065 * strideMag
            : Math.sin(t * 1.6) * 0.02;
      pelvisRef.current.position.y += (targetPelvisY - pelvisRef.current.position.y) * 0.22;

      const forwardLean = moving ? 0.15 * strideMag : emote === 'work' ? 0.12 : 0;
      pelvisRef.current.rotation.x += (forwardLean - pelvisRef.current.rotation.x) * 0.16;
    }

    if (torsoRef.current) {
      const breath = 1 + Math.sin(t * 2.1) * 0.014;
      torsoRef.current.scale.set(breath, 1, breath);
    }

    if (headRef.current) {
      const tiltZ = thinking
        ? Math.sin(t * 2.4) * 0.12
        : emote === 'wave' || emote === 'excited'
          ? Math.sin(t * 4.5) * 0.1
          : speaking
            ? Math.sin(t * 3.8) * 0.045
            : Math.sin(t * 0.7) * 0.02;
      headRef.current.rotation.z += (tiltZ - headRef.current.rotation.z) * 0.1;
    }

    if (mouthRef.current) {
      mouthRef.current.scale.set(1.25 - smoothAmp.current * 0.2, 0.22 + smoothAmp.current * 1.35, 0.7);
    }

    const blink = t % 4.1 < 0.12 ? 0.08 : 1;
    if (leftEyeRef.current) leftEyeRef.current.scale.y = blink;
    if (rightEyeRef.current) rightEyeRef.current.scale.y = blink;

    // Legs + Knees
    const targetLeftHip = isSitting ? -1.35 : airborne ? 0.42 : stride * 0.68 * strideMag;
    const targetRightHip = isSitting ? -1.35 : airborne ? -0.25 : -stride * 0.68 * strideMag;
    const targetLeftKnee = isSitting ? 1.35 : airborne ? 0.55 : Math.max(0, -stride) * 0.65 * strideMag;
    const targetRightKnee = isSitting ? 1.35 : airborne ? 0.45 : Math.max(0, stride) * 0.65 * strideMag;

    if (leftLegRef.current && rightLegRef.current) {
      leftLegRef.current.rotation.x += (targetLeftHip - leftLegRef.current.rotation.x) * 0.24;
      rightLegRef.current.rotation.x += (targetRightHip - rightLegRef.current.rotation.x) * 0.24;
    }
    if (leftShinRef.current && rightShinRef.current) {
      leftShinRef.current.rotation.x += (targetLeftKnee - leftShinRef.current.rotation.x) * 0.24;
      rightShinRef.current.rotation.x += (targetRightKnee - rightShinRef.current.rotation.x) * 0.24;
    }

    // Arms + Elbows (Wave, Work/Typing, Excited Cheer, Run Swing)
    const talkGesture = !moving && speaking ? Math.sin(t * 5.2) * 0.12 : 0;
    let lArmX = airborne ? -0.65 : -stride * 0.55 * strideMag;
    let rArmX = airborne ? -0.65 : stride * 0.55 * strideMag;
    let lArmZ = 0.2 + talkGesture;
    let rArmZ = -0.2 - talkGesture;
    let lElbow = moving ? -0.35 * strideMag : -0.15;
    let rElbow = moving ? -0.35 * strideMag : -0.15;

    if (emote === 'wave') {
      rArmX = -0.2;
      rArmZ = -2.45 + Math.sin(t * 9.5) * 0.32;
      rElbow = -0.45;
    } else if (emote === 'excited') {
      lArmZ = 2.4 + Math.sin(t * 8) * 0.2;
      rArmZ = -2.4 - Math.sin(t * 8) * 0.2;
    } else if (emote === 'work' || emote === 'sit') {
      lArmX = -0.95 + Math.sin(t * 11) * 0.06;
      rArmX = -0.95 + Math.cos(t * 11) * 0.06;
      lElbow = -0.65;
      rElbow = -0.65;
    }

    if (leftArmRef.current && rightArmRef.current) {
      leftArmRef.current.rotation.x += (lArmX - leftArmRef.current.rotation.x) * 0.2;
      rightArmRef.current.rotation.x += (rArmX - rightArmRef.current.rotation.x) * 0.2;
      leftArmRef.current.rotation.z += (lArmZ - leftArmRef.current.rotation.z) * 0.2;
      rightArmRef.current.rotation.z += (rArmZ - rightArmRef.current.rotation.z) * 0.2;
    }
    if (leftForearmRef.current && rightForearmRef.current) {
      leftForearmRef.current.rotation.x += (lElbow - leftForearmRef.current.rotation.x) * 0.22;
      rightForearmRef.current.rotation.x += (rElbow - rightForearmRef.current.rotation.x) * 0.22;
    }

    // 5. Real Spring-Damper Physics for Twin Hair Tails & Coat Hem!
    const yawRate = (root.rotation.y - prevYaw.current) / Math.max(dt, 0.008);
    prevYaw.current = root.rotation.y;

    const targetPitch = 0.08 + moveSpeed.current * 0.1 + (airborne ? 0.35 : 0);
    const targetRoll = THREE.MathUtils.clamp(-yawRate * 0.08, -0.55, 0.55);

    const k = 38;
    const damp = 7.5;
    hairSway.current.vPitch += ((targetPitch - hairSway.current.pitch) * k - hairSway.current.vPitch * damp) * dt;
    hairSway.current.vRoll += ((targetRoll - hairSway.current.roll) * k - hairSway.current.vRoll * damp) * dt;
    hairSway.current.pitch += hairSway.current.vPitch * dt;
    hairSway.current.roll += hairSway.current.vRoll * dt;

    if (hairLeftRef.current && hairRightRef.current) {
      hairLeftRef.current.rotation.x = hairSway.current.pitch + Math.sin(t * 2.2) * 0.03;
      hairRightRef.current.rotation.x = hairSway.current.pitch + Math.cos(t * 2.2) * 0.03;
      hairLeftRef.current.rotation.z = 0.22 + hairSway.current.roll;
      hairRightRef.current.rotation.z = -0.22 + hairSway.current.roll;
    }
    if (coatTailRef.current) {
      coatTailRef.current.rotation.x = 0.12 + hairSway.current.pitch * 0.65;
    }

    if (auraRef.current) {
      const s = (selected ? 1.35 : 1) + smoothAmp.current * 0.25 + (moving ? 0.18 : 0);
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
      {/* HDR Ground Ring */}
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
        <group ref={pelvisRef}>
          {/* Articulated Left Leg (Hip -> Thigh -> Knee -> Shin -> Cyber Boot) */}
          <group ref={leftLegRef} position={[-0.11, 0.68, 0]}>
            <mesh position={[0, -0.17, 0]} castShadow>
              <capsuleGeometry args={[0.068, 0.24, 8, 14]} />
              <meshStandardMaterial color="#1e1b4b" roughness={0.38} metalness={0.25} />
            </mesh>
            <group ref={leftShinRef} position={[0, -0.34, 0]}>
              <mesh position={[0, -0.15, 0]} castShadow>
                <capsuleGeometry args={[0.056, 0.22, 8, 14]} />
                <meshStandardMaterial color="#27225e" roughness={0.35} metalness={0.35} />
              </mesh>
              <mesh position={[0, -0.3, 0.035]} castShadow>
                <boxGeometry args={[0.125, 0.1, 0.22]} />
                <meshStandardMaterial color="#312e81" metalness={0.65} roughness={0.22} />
              </mesh>
              <mesh position={[0, -0.34, 0.035]}>
                <boxGeometry args={[0.135, 0.022, 0.23]} />
                <meshBasicMaterial color={[2.5, 0.85, 2.9]} toneMapped={false} />
              </mesh>
            </group>
          </group>

          {/* Articulated Right Leg */}
          <group ref={rightLegRef} position={[0.11, 0.68, 0]}>
            <mesh position={[0, -0.17, 0]} castShadow>
              <capsuleGeometry args={[0.068, 0.24, 8, 14]} />
              <meshStandardMaterial color="#1e1b4b" roughness={0.38} metalness={0.25} />
            </mesh>
            <group ref={rightShinRef} position={[0, -0.34, 0]}>
              <mesh position={[0, -0.15, 0]} castShadow>
                <capsuleGeometry args={[0.056, 0.22, 8, 14]} />
                <meshStandardMaterial color="#27225e" roughness={0.35} metalness={0.35} />
              </mesh>
              <mesh position={[0, -0.3, 0.035]} castShadow>
                <boxGeometry args={[0.125, 0.1, 0.22]} />
                <meshStandardMaterial color="#312e81" metalness={0.65} roughness={0.22} />
              </mesh>
              <mesh position={[0, -0.34, 0.035]}>
                <boxGeometry args={[0.135, 0.022, 0.23]} />
                <meshBasicMaterial color={[2.5, 0.85, 2.9]} toneMapped={false} />
              </mesh>
            </group>
          </group>

          {/* Sculpted Torso / Cyber-Tech Jacket + Spring-Physics Coat Tail */}
          <group ref={torsoRef} position={[0, 1.0, 0]}>
            {/* Pleated cyber skirt / waist */}
            <mesh position={[0, -0.22, 0]} castShadow>
              <cylinderGeometry args={[0.16, 0.29, 0.26, 24]} />
              <meshStandardMaterial color="#31175e" roughness={0.32} metalness={0.3} />
            </mesh>
            {/* Spring-physics flowing jacket coat-tail */}
            <mesh ref={coatTailRef} position={[0, -0.24, -0.16]} castShadow>
              <boxGeometry args={[0.32, 0.42, 0.04]} />
              <meshStandardMaterial
                color="#2b1257"
                emissive="#7e22ce"
                emissiveIntensity={0.25}
                roughness={0.35}
                metalness={0.35}
              />
            </mesh>
            {/* Upper torso / sculpted jacket */}
            <mesh position={[0, 0.08, 0]} castShadow>
              <cylinderGeometry args={[0.175, 0.155, 0.46, 28]} />
              <meshStandardMaterial
                color="#26174a"
                roughness={0.26}
                metalness={0.4}
                emissive="#6b21a8"
                emissiveIntensity={speaking ? 0.55 : 0.2}
              />
            </mesh>
            {/* Glowing cyber lapel / collar */}
            <mesh position={[0, 0.28, 0.02]} rotation={[0.18, 0, 0]}>
              <torusGeometry args={[0.17, 0.026, 16, 40]} />
              <meshBasicMaterial color={[2.6, 1.0, 2.9]} toneMapped={false} />
            </mesh>
            {/* Neck */}
            <mesh position={[0, 0.37, 0]}>
              <cylinderGeometry args={[0.062, 0.072, 0.15, 16]} />
              <meshStandardMaterial color="#ffe4d6" roughness={0.55} />
            </mesh>

            {/* Left Arm -> Elbow -> Forearm */}
            <group ref={leftArmRef} position={[-0.22, 0.23, 0]}>
              <mesh position={[0, -0.12, 0]} castShadow>
                <capsuleGeometry args={[0.052, 0.18, 8, 12]} />
                <meshStandardMaterial color="#3b1d6a" roughness={0.32} metalness={0.28} />
              </mesh>
              <group ref={leftForearmRef} position={[0, -0.25, 0]}>
                <mesh position={[0, -0.12, 0]} castShadow>
                  <capsuleGeometry args={[0.044, 0.18, 8, 12]} />
                  <meshStandardMaterial color="#ffe4d6" roughness={0.5} />
                </mesh>
                <mesh position={[0, -0.21, 0]}>
                  <torusGeometry args={[0.046, 0.01, 8, 16]} />
                  <meshBasicMaterial color={[0.6, 2.3, 3.2]} toneMapped={false} />
                </mesh>
              </group>
            </group>

            {/* Right Arm -> Elbow -> Forearm */}
            <group ref={rightArmRef} position={[0.22, 0.23, 0]}>
              <mesh position={[0, -0.12, 0]} castShadow>
                <capsuleGeometry args={[0.052, 0.18, 8, 12]} />
                <meshStandardMaterial color="#3b1d6a" roughness={0.32} metalness={0.28} />
              </mesh>
              <group ref={rightForearmRef} position={[0, -0.25, 0]}>
                <mesh position={[0, -0.12, 0]} castShadow>
                  <capsuleGeometry args={[0.044, 0.18, 8, 12]} />
                  <meshStandardMaterial color="#ffe4d6" roughness={0.5} />
                </mesh>
                <mesh position={[0, -0.21, 0]}>
                  <torusGeometry args={[0.046, 0.01, 8, 16]} />
                  <meshBasicMaterial color={[0.6, 2.3, 3.2]} toneMapped={false} />
                </mesh>
              </group>
            </group>
          </group>

          {/* Sculpted Anime-Inspired Head + Spring-Physics Twin Hair Tails */}
          <group ref={headRef} position={[0, 1.62, 0]}>
            <mesh castShadow>
              <sphereGeometry args={[0.295, 36, 36]} />
              <meshStandardMaterial color="#ffe8dc" roughness={0.5} />
            </mesh>

            {/* Expressive Eyes */}
            <group ref={leftEyeRef} position={[-0.102, 0.025, 0.265]}>
              <mesh>
                <sphereGeometry args={[0.046, 18, 18]} />
                <meshStandardMaterial color="#170e2e" roughness={0.12} />
              </mesh>
              <mesh position={[0, -0.008, 0.032]}>
                <sphereGeometry args={[0.025, 14, 14]} />
                <meshBasicMaterial color={[2.3, 0.9, 2.9]} toneMapped={false} />
              </mesh>
              <mesh position={[0.014, 0.015, 0.04]}>
                <sphereGeometry args={[0.01, 10, 10]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
            </group>

            <group ref={rightEyeRef} position={[0.102, 0.025, 0.265]}>
              <mesh>
                <sphereGeometry args={[0.046, 18, 18]} />
                <meshStandardMaterial color="#170e2e" roughness={0.12} />
              </mesh>
              <mesh position={[0, -0.008, 0.032]}>
                <sphereGeometry args={[0.025, 14, 14]} />
                <meshBasicMaterial color={[2.3, 0.9, 2.9]} toneMapped={false} />
              </mesh>
              <mesh position={[0.014, 0.015, 0.04]}>
                <sphereGeometry args={[0.01, 10, 10]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
            </group>

            {/* Blush */}
            <mesh position={[-0.17, -0.048, 0.228]}>
              <sphereGeometry args={[0.036, 12, 12]} />
              <meshBasicMaterial color="#fb7185" transparent opacity={0.35} />
            </mesh>
            <mesh position={[0.17, -0.048, 0.228]}>
              <sphereGeometry args={[0.036, 12, 12]} />
              <meshBasicMaterial color="#fb7185" transparent opacity={0.35} />
            </mesh>

            {/* Audio-driven Mouth */}
            <mesh ref={mouthRef} position={[0, -0.11, 0.278]} scale={[1.25, 0.22, 0.7]}>
              <sphereGeometry args={[0.038, 16, 16]} />
              <meshStandardMaterial color="#9f1239" roughness={0.4} />
            </mesh>

            {/* Layered Hair Crown + Bangs */}
            <mesh position={[0, 0.03, -0.02]}>
              <sphereGeometry args={[0.33, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.48]} />
              <meshStandardMaterial color="#4c1d95" roughness={0.28} metalness={0.28} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[0, -0.02, -0.03]}>
              <sphereGeometry args={[0.335, 32, 20, Math.PI * 0.88, Math.PI * 1.24, 0, Math.PI * 0.82]} />
              <meshStandardMaterial color="#3b0764" roughness={0.32} metalness={0.24} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[-0.07, 0.2, 0.225]} rotation={[0.45, 0.15, 0.2]}>
              <coneGeometry args={[0.075, 0.21, 12]} />
              <meshStandardMaterial color="#5b21b6" roughness={0.3} />
            </mesh>
            <mesh position={[0.065, 0.21, 0.235]} rotation={[0.45, -0.12, -0.18]}>
              <coneGeometry args={[0.075, 0.21, 12]} />
              <meshStandardMaterial color="#5b21b6" roughness={0.3} />
            </mesh>
            {/* Glowing Hairpin */}
            <mesh position={[-0.2, 0.2, 0.2]} rotation={[0, 0.5, 0.35]}>
              <octahedronGeometry args={[0.05, 0]} />
              <meshBasicMaterial color={[2.8, 1.1, 3.0]} toneMapped={false} />
            </mesh>

            {/* Spring-Physics Twin Flowing Hair Tails */}
            <group ref={hairLeftRef} position={[-0.26, 0.08, -0.06]}>
              <mesh position={[0, -0.28, 0]} castShadow>
                <capsuleGeometry args={[0.068, 0.42, 8, 12]} />
                <meshStandardMaterial color="#581c87" roughness={0.3} metalness={0.24} />
              </mesh>
              <mesh position={[0, -0.54, 0]}>
                <coneGeometry args={[0.065, 0.2, 10]} />
                <meshStandardMaterial color="#7e22ce" roughness={0.32} />
              </mesh>
            </group>

            <group ref={hairRightRef} position={[0.26, 0.08, -0.06]}>
              <mesh position={[0, -0.28, 0]} castShadow>
                <capsuleGeometry args={[0.068, 0.42, 8, 12]} />
                <meshStandardMaterial color="#581c87" roughness={0.3} metalness={0.24} />
              </mesh>
              <mesh position={[0, -0.54, 0]}>
                <coneGeometry args={[0.065, 0.2, 10]} />
                <meshStandardMaterial color="#7e22ce" roughness={0.32} />
              </mesh>
            </group>
          </group>
        </group>
      )}

      <Html position={[0, 2.2, 0]} center distanceFactor={6.5} zIndexRange={[5, 0]}>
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
