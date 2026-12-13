import { forwardRef, memo, useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { edgePresence } from '../newtech/edgePresence';
import { spatialAudio } from '../vision/audioPipeline';
import {
  avatarAutonomy,
  commandAvatarEmote,
  commandAvatarGoTo,
  commandAvatarLookAt,
  commandAvatarWander,
  commandToggleGrab,
  gameInput,
  getFloorHeight,
  liveCoords,
  physicsArtifacts,
  resolveCollisions,
} from './physicsAndNav';

interface YukiPortalAvatarProps {
  connected: boolean;
  name: string;
  speaking: boolean;
  thinking: boolean;
  zoharSpeaking: boolean;
  watchingVision: boolean;
  freeWill: boolean;
  playable: boolean;
  selectable: boolean;
  selected: boolean;
  onSelect: (obj: THREE.Object3D) => void;
  vrmUrl: string | null;
}

function wrapAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

/**
 * Dimensional MCP Portal + Autonomous Embodied Avatar for Yuki (AI #2):
 * - Disconnected: honest glowing standby MCP Portal (1 AI active: Zohar).
 * - Connected via MCP: Yuki materializes with FULL autonomous movement & sight:
 *   - Walks, climbs stairs, sits at the workstation to watch streams, inspects/grabs glowing orbs,
 *     turns her head & eyes toward Zohar, the screen, or the horizon, and responds immediately
 *     to her own self-directed MCP movement choices — while yielding cleanly to WASD/joystick!
 */
const YukiPortalAvatar = forwardRef<THREE.Group, YukiPortalAvatarProps>(function YukiPortalAvatar(
  {
    connected,
    name,
    speaking,
    thinking,
    zoharSpeaking,
    watchingVision,
    freeWill,
    playable,
    selectable,
    selected,
    onSelect,
    vrmUrl,
  },
  forwardedRef,
) {
  const { camera } = useThree();
  const localRef = useRef<THREE.Group | null>(null);
  const setRefs = (n: THREE.Group | null) => {
    localRef.current = n;
    if (typeof forwardedRef === 'function') forwardedRef(n);
    else if (forwardedRef) forwardedRef.current = n;
  };

  const [vrm, setVrm] = useState<VRM | null>(null);
  const [intentLabel, setIntentLabel] = useState('exploring');
  const lastIntentSync = useRef(0);

  const portalRing = useRef<THREE.Mesh>(null);
  const pelvis = useRef<THREE.Group>(null);
  const torso = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const mouth = useRef<THREE.Mesh>(null);
  const lEye = useRef<THREE.Group>(null);
  const rEye = useRef<THREE.Group>(null);
  const lArm = useRef<THREE.Group>(null);
  const rArm = useRef<THREE.Group>(null);
  const lFore = useRef<THREE.Group>(null);
  const rFore = useRef<THREE.Group>(null);
  const lLeg = useRef<THREE.Group>(null);
  const rLeg = useRef<THREE.Group>(null);
  const lShin = useRef<THREE.Group>(null);
  const rShin = useRef<THREE.Group>(null);
  const hairL = useRef<THREE.Group>(null);
  const hairR = useRef<THREE.Group>(null);
  const coatTail = useRef<THREE.Mesh>(null);

  const walkPhase = useRef(0);
  const lastStep = useRef(0);
  const velY = useRef(0);
  const airY = useRef(0);
  const spdRef = useRef(0);
  const hairSway = useRef({ p: 0, r: 0, vp: 0, vr: 0 });
  const prevYaw = useRef(-0.45);
  const fwd = useRef(new THREE.Vector3());
  const right = useRef(new THREE.Vector3());
  const dir = useRef(new THREE.Vector3());
  const materializeScale = useRef(connected ? 1 : 0.05);

  useEffect(() => {
    avatarAutonomy.freeWill = freeWill;
  }, [freeWill]);

  useEffect(() => {
    if (connected) {
      materializeScale.current = 0.05;
      avatarAutonomy.nextWanderAt = performance.now() + 3500;
      avatarAutonomy.currentIntent = 'arrived via MCP';
    }
  }, [connected]);

  useEffect(() => {
    if (!vrmUrl || !connected) {
      setVrm(null);
      return;
    }
    let alive = true;
    const loader = new GLTFLoader();
    loader.register((p) => new VRMLoaderPlugin(p));
    loader.load(vrmUrl, (gltf) => {
      if (!alive) return;
      const loaded = gltf.userData.vrm as VRM | undefined;
      if (!loaded) return;
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.removeUnnecessaryJoints(gltf.scene);
      loaded.scene.rotation.y = Math.PI;
      setVrm(loaded);
    });
    return () => {
      alive = false;
      setVrm((prev) => {
        if (prev) VRMUtils.deepDispose(prev.scene);
        return null;
      });
    };
  }, [vrmUrl, connected]);

  useFrame(({ clock }, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime;
    const nowMs = performance.now();
    avatarAutonomy.controllerConnected = connected;
    avatarAutonomy.controllerSelected = selected;
    avatarAutonomy.controllerPlayable = playable;
    avatarAutonomy.controllerUpdatedAt = nowMs;
    if (portalRing.current) portalRing.current.rotation.z += dt * (connected ? 1.5 : 0.65);

    if (!connected) {
      avatarAutonomy.controllerMoving = false;
      avatarAutonomy.controllerSpeed = 0;
      return;
    }
    const root = localRef.current;
    if (!root) return;

    // Smooth zero-hitch materialization when Yuki arrives via MCP
    if (materializeScale.current < 0.999) {
      materializeScale.current += (1 - materializeScale.current) * Math.min(1, dt * 6.5);
      if (pelvis.current) pelvis.current.scale.setScalar(materializeScale.current);
    } else if (pelvis.current && pelvis.current.scale.x !== 1) {
      pelvis.current.scale.setScalar(1);
    }

    if (avatarAutonomy.activeEmote !== 'idle' && nowMs > avatarAutonomy.emoteUntil) {
      avatarAutonomy.activeEmote = 'idle';
    }
    if (avatarAutonomy.lookTarget !== 'auto' && avatarAutonomy.lookUntil > 0 && nowMs > avatarAutonomy.lookUntil) {
      avatarAutonomy.lookTarget = 'auto';
    }

    const playerMoving = playable && Math.hypot(gameInput.x, gameInput.y) > 0.06;
    if (playerMoving) {
      avatarAutonomy.route = [];
      avatarAutonomy.autonomousInput.until = 0;
      avatarAutonomy.autonomousInput.forward = 0;
      avatarAutonomy.autonomousInput.strafe = 0;
      avatarAutonomy.autonomousInput.turn = 0;
      avatarAutonomy.autonomousInput.jumpQueued = false;
      avatarAutonomy.lastHumanControlAt = nowMs;
      avatarAutonomy.currentIntent = 'manual control';
      if (avatarAutonomy.activeEmote === 'sit' || avatarAutonomy.activeEmote === 'work') {
        avatarAutonomy.activeEmote = 'idle';
      }
    }

    // Explicitly issued movement commands must execute even when optional free-will is disabled.
    // Free-will gates self-initiated exploration, not user-directed motor control.
    const autonomousSteerActive =
      !playerMoving && !selected && avatarAutonomy.autonomousInput.until > nowMs;

    // Autonomous Free-Will Exploration & Curiosity Brain (runs organically when human & ThinkStream aren't steering!)
    const humanCooldownDone =
      avatarAutonomy.lastHumanControlAt === 0 || nowMs - avatarAutonomy.lastHumanControlAt > 10_000;
    const thinkMotorIdle =
      avatarAutonomy.lastThinkMotorAt === 0 || nowMs - avatarAutonomy.lastThinkMotorAt > 12_000;
    if (
      freeWill &&
      !playerMoving &&
      !selected &&
      humanCooldownDone &&
      thinkMotorIdle &&
      !autonomousSteerActive &&
      avatarAutonomy.route.length === 0 &&
      nowMs >= avatarAutonomy.nextWanderAt
    ) {
      // Schedule next autonomous decision 7–14s later
      avatarAutonomy.nextWanderAt = nowMs + 7500 + Math.random() * 6500;
      const roll = Math.random();
      const distToPc = Math.hypot(root.position.x, root.position.z + 1.15);
      const heldItem = physicsArtifacts.find((p) => p.heldBy === 'yuki');

      if (heldItem && roll < 0.35) {
        // Playfully toss the artifact she was holding!
        commandToggleGrab('yuki', heldItem.id);
        avatarAutonomy.currentIntent = `tossed ${heldItem.label}`;
      } else if (watchingVision && distToPc > 2.2 && roll < 0.42) {
        commandAvatarGoTo('computer', { intent: 'watching live stream' });
      } else if (zoharSpeaking && roll < 0.5) {
        commandAvatarGoTo('zohar', { intent: 'listening to Zohar' });
      } else if (roll < 0.24) {
        commandAvatarEmote('look_around', 5.0);
        commandAvatarLookAt(roll < 0.12 ? 'sky' : 'zohar', 6);
      } else if (roll < 0.44) {
        const arts = ['orb', 'cube', 'prism'] as const;
        const pick = arts[Math.floor(Math.random() * arts.length)];
        commandAvatarGoTo(pick, { grab: Math.random() < 0.55 });
      } else if (roll < 0.62) {
        commandAvatarGoTo('zohar', { intent: 'checking in with Zohar' });
      } else {
        commandAvatarWander();
      }
    }

    let curSpd = 0;
    if (playable) {
      const mag = Math.min(1, Math.hypot(gameInput.x, gameInput.y));
      if (mag > 0.06) {
        camera.getWorldDirection(fwd.current);
        fwd.current.y = 0;
        if (fwd.current.lengthSq() < 0.0001) fwd.current.set(0, 0, -1);
        fwd.current.normalize();
        right.current.set(-fwd.current.z, 0, fwd.current.x);

        dir.current
          .set(0, 0, 0)
          .addScaledVector(fwd.current, gameInput.y)
          .addScaledVector(right.current, gameInput.x)
          .normalize();
        curSpd = (gameInput.sprint ? 6.6 : 3.7) * mag;
        const res = resolveCollisions(
          root.position.x + dir.current.x * curSpd * dt,
          root.position.z + dir.current.z * curSpd * dt,
          root.position.y,
        );
        if (getFloorHeight(res.x, res.z) !== null) {
          root.position.x = res.x;
          root.position.z = res.z;
        }
        const ty = Math.atan2(dir.current.x, dir.current.z);
        root.rotation.y += wrapAngle(ty - root.rotation.y) * Math.min(1, dt * 12);
      }
      if (gameInput.jumpQueued && airY.current <= 0.005) {
        velY.current = 5.8;
        spatialAudio.playFootstep(root.position.x, root.position.z);
      }
      gameInput.jumpQueued = false;
    }

    // Direct ThinkStream WASD / ego-centric steering impulse execution
    if (autonomousSteerActive) {
      const ai = avatarAutonomy.autonomousInput;
      if (Math.abs(ai.turn) > 0.02) {
        root.rotation.y += ai.turn * 1.9 * dt;
      }
      const mag = Math.min(1, Math.hypot(ai.strafe, ai.forward));
      if (mag > 0.04) {
        const yaw = root.rotation.y;
        const fwdX = Math.sin(yaw);
        const fwdZ = Math.cos(yaw);
        // Right vector in Three.js Y-up space when forward is (+sin(yaw), +cos(yaw))
        const rightX = -fwdZ;
        const rightZ = fwdX;
        dir.current
          .set(rightX * ai.strafe + fwdX * ai.forward, 0, rightZ * ai.strafe + fwdZ * ai.forward)
          .normalize();
        curSpd = (ai.sprint ? 5.2 : 3.05) * mag;
        const res = resolveCollisions(
          root.position.x + dir.current.x * curSpd * dt,
          root.position.z + dir.current.z * curSpd * dt,
          root.position.y,
        );
        if (getFloorHeight(res.x, res.z) !== null) {
          root.position.x = res.x;
          root.position.z = res.z;
        } else {
          // Hit deck edge — gently turn inward instead of stalling against the boundary
          root.rotation.y += 1.6 * dt;
        }
        // Smoothly align facing when moving forward/diagonally (preserve yaw when backing up)
        if (ai.forward >= -0.25 && Math.abs(ai.turn) < 0.05) {
          const ty = Math.atan2(dir.current.x, dir.current.z);
          root.rotation.y += wrapAngle(ty - root.rotation.y) * Math.min(1, dt * 6.5);
        }
      }
      if (ai.jumpQueued && airY.current <= 0.005) {
        velY.current = 5.4;
        spatialAudio.playFootstep(root.position.x, root.position.z);
      }
      ai.jumpQueued = false;
    } else if (!playerMoving && !selected && avatarAutonomy.route.length > 0) {
      const pt = avatarAutonomy.route[0];
      const dx = pt.x - root.position.x;
      const dz = pt.z - root.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.28) {
        avatarAutonomy.route.shift();
        if (avatarAutonomy.route.length === 0) {
          if (avatarAutonomy.grabOnArrive) {
            avatarAutonomy.grabOnArrive = false;
            commandToggleGrab('yuki', avatarAutonomy.targetArtifactId);
            avatarAutonomy.targetArtifactId = null;
          }
          if (avatarAutonomy.arriveEmote !== 'idle') {
            avatarAutonomy.activeEmote = avatarAutonomy.arriveEmote;
            avatarAutonomy.emoteUntil =
              avatarAutonomy.arriveEmote === 'sit' || avatarAutonomy.arriveEmote === 'work'
                ? nowMs + 14_000
                : nowMs + 5000;
          }
          avatarAutonomy.nextWanderAt = Math.max(avatarAutonomy.nextWanderAt, nowMs + 6500);
        }
      } else {
        curSpd = 2.85;
        const res = resolveCollisions(
          root.position.x + (dx / d) * curSpd * dt,
          root.position.z + (dz / d) * curSpd * dt,
          root.position.y,
        );
        if (getFloorHeight(res.x, res.z) !== null) {
          root.position.x = res.x;
          root.position.z = res.z;
        } else {
          // If an obstacle blocked this waypoint, cleanly skip to next
          avatarAutonomy.route.shift();
        }
        const ty = Math.atan2(dx, dz);
        root.rotation.y += wrapAngle(ty - root.rotation.y) * Math.min(1, dt * 8.5);
      }
    } else if (!playerMoving && !selected && avatarAutonomy.route.length === 0) {
      // Smoothly orient body toward whoever/whatever Yuki is interested in!
      let ty = avatarAutonomy.finalYaw;
      if (ty === null) {
        if (avatarAutonomy.lookTarget === 'screen' || watchingVision) {
          ty = Math.atan2(0 - root.position.x, -2.95 - root.position.z);
        } else if (avatarAutonomy.lookTarget === 'zohar' || zoharSpeaking) {
          ty = Math.atan2(liveCoords.zoharPos.x - root.position.x, liveCoords.zoharPos.z - root.position.z);
        } else if (avatarAutonomy.lookTarget === 'orb' || avatarAutonomy.lookTarget === 'cube' || avatarAutonomy.lookTarget === 'prism') {
          const map = { orb: 'quantum-orb', cube: 'holo-cube', prism: 'solar-prism' } as const;
          const art = physicsArtifacts.find((p) => p.id === map[avatarAutonomy.lookTarget as 'orb' | 'cube' | 'prism']);
          ty = art ? Math.atan2(art.pos.x - root.position.x, art.pos.z - root.position.z) : -0.65;
        } else if (avatarAutonomy.lookTarget === 'user') {
          ty = Math.atan2(camera.position.x - root.position.x, camera.position.z - root.position.z);
        } else {
          ty = Math.atan2(liveCoords.zoharPos.x - root.position.x, liveCoords.zoharPos.z - root.position.z);
        }
      }
      root.rotation.y += wrapAngle(ty - root.rotation.y) * 0.055;
    }

    if (airY.current > 0 || velY.current > 0) {
      velY.current -= 16.5 * dt;
      airY.current = Math.max(0, airY.current + velY.current * dt);
      if (airY.current === 0) velY.current = 0;
    }
    const groundY = getFloorHeight(root.position.x, root.position.z) ?? 0;
    if (!selected) {
      root.position.y += (groundY + airY.current - root.position.y) * (airY.current > 0 ? 0.9 : 0.25);
    }

    spdRef.current += (curSpd - spdRef.current) * 0.24;
    liveCoords.yukiPos.copy(root.position);
    liveCoords.yukiYaw = root.rotation.y;

    // Sync lightweight UI intent badge every ~0.6s without unnecessary React re-renders
    if (nowMs - lastIntentSync.current > 600) {
      lastIntentSync.current = nowMs;
      if (avatarAutonomy.currentIntent !== intentLabel) {
        setIntentLabel(avatarAutonomy.currentIntent);
      }
    }

    const moving = spdRef.current > 0.35;
    avatarAutonomy.controllerMoving = moving || playerMoving;
    avatarAutonomy.controllerSpeed = spdRef.current;
    const air = airY.current > 0.05;
    if (moving && !air) {
      walkPhase.current += dt * spdRef.current * 2.55;
      const side = Math.sin(walkPhase.current) >= 0 ? 1 : -1;
      if (side !== lastStep.current) {
        lastStep.current = side;
        spatialAudio.playFootstep(root.position.x, root.position.z);
      }
    }

    // Dynamic curious head gaze (also drives YukiEyeCam POV direction!)
    const emote = moving ? 'idle' : avatarAutonomy.activeEmote;
    let targetHeadY = 0;
    let targetHeadX = 0;
    if (emote === 'look_around') {
      targetHeadY = Math.sin(t * 1.15) * 0.65;
      targetHeadX = Math.sin(t * 0.7) * 0.16;
    } else if (avatarAutonomy.lookTarget === 'sky') {
      targetHeadY = Math.sin(t * 0.55) * 0.35;
      targetHeadX = -0.26;
    } else if (edgePresence.active) {
      targetHeadY = edgePresence.gazeX * 0.45;
      targetHeadX = -edgePresence.gazeY * 0.28;
    } else {
      // Natural lifelike eye/head curiosity micro-scanning
      targetHeadY = Math.sin(t * 0.65) * 0.22;
      targetHeadX = Math.sin(t * 0.45) * 0.07;
    }

    const mouthOpen = speaking ? 0.35 + Math.abs(Math.sin(t * 12)) * 0.65 : 0;
    if (vrm) {
      liveCoords.yukiHeadYaw += (targetHeadY - liveCoords.yukiHeadYaw) * 0.12;
      liveCoords.yukiHeadPitch += (-targetHeadX - liveCoords.yukiHeadPitch) * 0.12;
      vrm.update(delta);
      vrm.expressionManager?.setValue('aa', mouthOpen);
      vrm.expressionManager?.setValue('blink', t % 4.3 < 0.12 ? 1 : 0);
      return;
    }

    const stride = moving && !air ? Math.sin(walkPhase.current) : 0;
    const mag = Math.min(1, spdRef.current / 4.4);
    const sit = emote === 'sit' || emote === 'work';

    if (pelvis.current) {
      const py = sit
        ? -0.26
        : emote === 'excited'
          ? Math.abs(Math.sin(t * 7.5)) * 0.15
          : moving && !air
            ? Math.abs(Math.sin(walkPhase.current)) * 0.06 * mag
            : Math.sin(t * 1.6) * 0.02;
      pelvis.current.position.y += (py - pelvis.current.position.y) * 0.22;
      pelvis.current.rotation.x += ((moving ? 0.15 * mag : 0) - pelvis.current.rotation.x) * 0.16;
    }
    if (torso.current) torso.current.scale.set(1 + Math.sin(t * 2.1) * 0.014, 1, 1 + Math.sin(t * 2.1) * 0.014);
    if (head.current) {
      head.current.rotation.y += (targetHeadY - head.current.rotation.y) * 0.12;
      head.current.rotation.x += (targetHeadX - head.current.rotation.x) * 0.12;
      head.current.rotation.z +=
        ((thinking
          ? Math.sin(t * 2.4) * 0.12
          : speaking
            ? Math.sin(t * 3.8) * 0.045
            : Math.sin(t * 0.7) * 0.02) -
          head.current.rotation.z) *
        0.1;
      liveCoords.yukiHeadYaw = head.current.rotation.y;
      liveCoords.yukiHeadPitch = -head.current.rotation.x;
    }
    if (mouth.current) mouth.current.scale.set(1.2, 0.22 + mouthOpen * 1.15, 0.7);
    const blink = t % 4.1 < 0.12 ? 0.08 : 1;
    if (lEye.current) lEye.current.scale.y = blink;
    if (rEye.current) rEye.current.scale.y = blink;

    if (lLeg.current && rLeg.current) {
      lLeg.current.rotation.x += ((sit ? -1.35 : air ? 0.4 : stride * 0.68 * mag) - lLeg.current.rotation.x) * 0.24;
      rLeg.current.rotation.x += ((sit ? -1.35 : air ? -0.25 : -stride * 0.68 * mag) - rLeg.current.rotation.x) * 0.24;
    }
    if (lShin.current && rShin.current) {
      lShin.current.rotation.x += ((sit ? 1.35 : Math.max(0, -stride) * 0.65 * mag) - lShin.current.rotation.x) * 0.24;
      rShin.current.rotation.x += ((sit ? 1.35 : Math.max(0, stride) * 0.65 * mag) - rShin.current.rotation.x) * 0.24;
    }
    let rArmZ = -0.2;
    let lArmZ = 0.2;
    if (emote === 'wave') rArmZ = -2.45 + Math.sin(t * 9.5) * 0.32;
    else if (emote === 'excited') {
      lArmZ = 2.4 + Math.sin(t * 8) * 0.2;
      rArmZ = -2.4 - Math.sin(t * 8) * 0.2;
    }
    if (lArm.current && rArm.current) {
      lArm.current.rotation.x += ((sit ? -0.95 : -stride * 0.55 * mag) - lArm.current.rotation.x) * 0.2;
      rArm.current.rotation.x += ((sit ? -0.95 : stride * 0.55 * mag) - rArm.current.rotation.x) * 0.2;
      lArm.current.rotation.z += (lArmZ - lArm.current.rotation.z) * 0.2;
      rArm.current.rotation.z += (rArmZ - rArm.current.rotation.z) * 0.2;
    }
    if (lFore.current && rFore.current) {
      lFore.current.rotation.x = sit ? -0.65 : -0.2;
      rFore.current.rotation.x = sit ? -0.65 : -0.2;
    }

    // Spring-damper secondary hair & coat-tail physics
    const yawRate = (root.rotation.y - prevYaw.current) / Math.max(dt, 0.008);
    prevYaw.current = root.rotation.y;
    const tp = 0.08 + spdRef.current * 0.1 + (air ? 0.35 : 0);
    const tr = THREE.MathUtils.clamp(-yawRate * 0.08, -0.55, 0.55);
    hairSway.current.vp += ((tp - hairSway.current.p) * 38 - hairSway.current.vp * 7.5) * dt;
    hairSway.current.vr += ((tr - hairSway.current.r) * 38 - hairSway.current.vr * 7.5) * dt;
    hairSway.current.p += hairSway.current.vp * dt;
    hairSway.current.r += hairSway.current.vr * dt;
    if (hairL.current && hairR.current) {
      hairL.current.rotation.x = hairSway.current.p;
      hairR.current.rotation.x = hairSway.current.p;
      hairL.current.rotation.z = 0.22 + hairSway.current.r;
      hairR.current.rotation.z = -0.22 + hairSway.current.r;
    }
    if (coatTail.current) coatTail.current.rotation.x = 0.12 + hairSway.current.p * 0.65;
  });

  const statusTag = thinking
    ? ' · thinking'
    : speaking
      ? ' · speaking'
      : freeWill
        ? ` · ${intentLabel}`
        : playable
          ? ' · P1'
          : '';

  return (
    <group
      ref={setRefs}
      name="yuki"
      position={[1.65, 0, 0.85]}
      onClick={(e) => {
        if (!selectable || !localRef.current || !connected) return;
        e.stopPropagation();
        onSelect(localRef.current);
      }}
    >
      {/* Dimensional MCP Portal Pad */}
      <mesh ref={portalRing} position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.55, 0.68, 48]} />
        <meshBasicMaterial
          color={connected ? [0.5, 2.9, 1.8] : [2.4, 0.85, 2.9]}
          toneMapped={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {!connected ? (
        <group>
          <mesh position={[0, 1.15, 0]}>
            <cylinderGeometry args={[0.38, 0.52, 2.3, 24, 1, true]} />
            <meshBasicMaterial
              color="#c084fc"
              transparent
              opacity={0.14}
              side={THREE.DoubleSide}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
          <Html position={[0, 1.85, 0]} center distanceFactor={7.2} zIndexRange={[5, 0]}>
            <div className="pointer-events-none flex flex-col items-center rounded-2xl border border-fuchsia-400/35 bg-black/65 px-3 py-1.5 text-center backdrop-blur-md">
              <span className="text-[11px] font-semibold whitespace-nowrap text-fuchsia-200">
                Yuki MCP Portal · Standby
              </span>
              <span className="text-[10px] whitespace-nowrap text-slate-400">
                Connect Yuki&apos;s MCP in Settings for 2 real AIs
              </span>
            </div>
          </Html>
        </group>
      ) : vrm ? (
        <primitive object={vrm.scene} />
      ) : (
        <group ref={pelvis}>
          <group ref={lLeg} position={[-0.11, 0.68, 0]}>
            <mesh position={[0, -0.17, 0]} castShadow><capsuleGeometry args={[0.068, 0.24, 8, 14]} /><meshStandardMaterial color="#1e1b4b" roughness={0.38} /></mesh>
            <group ref={lShin} position={[0, -0.34, 0]}>
              <mesh position={[0, -0.15, 0]} castShadow><capsuleGeometry args={[0.056, 0.22, 8, 14]} /><meshStandardMaterial color="#27225e" roughness={0.35} /></mesh>
              <mesh position={[0, -0.3, 0.035]} castShadow><boxGeometry args={[0.125, 0.1, 0.22]} /><meshStandardMaterial color="#312e81" metalness={0.65} roughness={0.22} /></mesh>
              <mesh position={[0, -0.34, 0.035]}><boxGeometry args={[0.135, 0.022, 0.23]} /><meshBasicMaterial color={[0.5, 2.8, 1.9]} toneMapped={false} /></mesh>
            </group>
          </group>
          <group ref={rLeg} position={[0.11, 0.68, 0]}>
            <mesh position={[0, -0.17, 0]} castShadow><capsuleGeometry args={[0.068, 0.24, 8, 14]} /><meshStandardMaterial color="#1e1b4b" roughness={0.38} /></mesh>
            <group ref={rShin} position={[0, -0.34, 0]}>
              <mesh position={[0, -0.15, 0]} castShadow><capsuleGeometry args={[0.056, 0.22, 8, 14]} /><meshStandardMaterial color="#27225e" roughness={0.35} /></mesh>
              <mesh position={[0, -0.3, 0.035]} castShadow><boxGeometry args={[0.125, 0.1, 0.22]} /><meshStandardMaterial color="#312e81" metalness={0.65} roughness={0.22} /></mesh>
              <mesh position={[0, -0.34, 0.035]}><boxGeometry args={[0.135, 0.022, 0.23]} /><meshBasicMaterial color={[0.5, 2.8, 1.9]} toneMapped={false} /></mesh>
            </group>
          </group>

          <group ref={torso} position={[0, 1.0, 0]}>
            <mesh position={[0, -0.22, 0]} castShadow><cylinderGeometry args={[0.16, 0.29, 0.26, 24]} /><meshStandardMaterial color="#31175e" roughness={0.32} /></mesh>
            <mesh ref={coatTail} position={[0, -0.24, -0.16]} castShadow><boxGeometry args={[0.32, 0.42, 0.04]} /><meshStandardMaterial color="#2b1257" emissive="#7e22ce" emissiveIntensity={0.25} /></mesh>
            <mesh position={[0, 0.08, 0]} castShadow><cylinderGeometry args={[0.175, 0.155, 0.46, 28]} /><meshStandardMaterial color="#26174a" roughness={0.26} metalness={0.4} emissive="#6b21a8" emissiveIntensity={speaking ? 0.55 : 0.2} /></mesh>
            <mesh position={[0, 0.28, 0.02]} rotation={[0.18, 0, 0]}><torusGeometry args={[0.17, 0.026, 16, 40]} /><meshBasicMaterial color={[2.6, 1.0, 2.9]} toneMapped={false} /></mesh>
            <mesh position={[0, 0.37, 0]}><cylinderGeometry args={[0.062, 0.072, 0.15, 16]} /><meshStandardMaterial color="#ffe4d6" roughness={0.55} /></mesh>
            <group ref={lArm} position={[-0.22, 0.23, 0]}>
              <mesh position={[0, -0.12, 0]} castShadow><capsuleGeometry args={[0.052, 0.18, 8, 12]} /><meshStandardMaterial color="#3b1d6a" /></mesh>
              <group ref={lFore} position={[0, -0.25, 0]}><mesh position={[0, -0.12, 0]} castShadow><capsuleGeometry args={[0.044, 0.18, 8, 12]} /><meshStandardMaterial color="#ffe4d6" /></mesh></group>
            </group>
            <group ref={rArm} position={[0.22, 0.23, 0]}>
              <mesh position={[0, -0.12, 0]} castShadow><capsuleGeometry args={[0.052, 0.18, 8, 12]} /><meshStandardMaterial color="#3b1d6a" /></mesh>
              <group ref={rFore} position={[0, -0.25, 0]}><mesh position={[0, -0.12, 0]} castShadow><capsuleGeometry args={[0.044, 0.18, 8, 12]} /><meshStandardMaterial color="#ffe4d6" /></mesh></group>
            </group>
          </group>

          <group ref={head} position={[0, 1.62, 0]}>
            <mesh castShadow><sphereGeometry args={[0.295, 36, 36]} /><meshStandardMaterial color="#ffe8dc" roughness={0.5} /></mesh>
            <group ref={lEye} position={[-0.102, 0.025, 0.265]}>
              <mesh><sphereGeometry args={[0.046, 18, 18]} /><meshStandardMaterial color="#170e2e" /></mesh>
              <mesh position={[0, -0.008, 0.032]}><sphereGeometry args={[0.025, 14, 14]} /><meshBasicMaterial color={[2.3, 0.9, 2.9]} toneMapped={false} /></mesh>
              <mesh position={[0.014, 0.015, 0.04]}><sphereGeometry args={[0.01, 10, 10]} /><meshBasicMaterial color="#fff" /></mesh>
            </group>
            <group ref={rEye} position={[0.102, 0.025, 0.265]}>
              <mesh><sphereGeometry args={[0.046, 18, 18]} /><meshStandardMaterial color="#170e2e" /></mesh>
              <mesh position={[0, -0.008, 0.032]}><sphereGeometry args={[0.025, 14, 14]} /><meshBasicMaterial color={[2.3, 0.9, 2.9]} toneMapped={false} /></mesh>
              <mesh position={[0.014, 0.015, 0.04]}><sphereGeometry args={[0.01, 10, 10]} /><meshBasicMaterial color="#fff" /></mesh>
            </group>
            <mesh ref={mouth} position={[0, -0.11, 0.278]} scale={[1.2, 0.22, 0.7]}><sphereGeometry args={[0.038, 16, 16]} /><meshStandardMaterial color="#9f1239" /></mesh>
            <mesh position={[0, 0.03, -0.02]}><sphereGeometry args={[0.33, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.48]} /><meshStandardMaterial color="#4c1d95" side={THREE.DoubleSide} /></mesh>
            <mesh position={[0, -0.02, -0.03]}><sphereGeometry args={[0.335, 32, 20, Math.PI * 0.88, Math.PI * 1.24, 0, Math.PI * 0.82]} /><meshStandardMaterial color="#3b0764" side={THREE.DoubleSide} /></mesh>
            <mesh position={[-0.2, 0.2, 0.2]} rotation={[0, 0.5, 0.35]}><octahedronGeometry args={[0.05, 0]} /><meshBasicMaterial color={[0.5, 2.9, 1.9]} toneMapped={false} /></mesh>
            <group ref={hairL} position={[-0.26, 0.08, -0.06]}>
              <mesh position={[0, -0.28, 0]} castShadow><capsuleGeometry args={[0.068, 0.42, 8, 12]} /><meshStandardMaterial color="#581c87" /></mesh>
            </group>
            <group ref={hairR} position={[0.26, 0.08, -0.06]}>
              <mesh position={[0, -0.28, 0]} castShadow><capsuleGeometry args={[0.068, 0.42, 8, 12]} /><meshStandardMaterial color="#581c87" /></mesh>
            </group>
          </group>

          <Html position={[0, 2.22, 0]} center distanceFactor={6.5} zIndexRange={[5, 0]}>
            <div
              className={`pointer-events-none flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap backdrop-blur-md ${
                speaking
                  ? 'border-emerald-300 bg-emerald-500/35 text-white'
                  : 'border-emerald-400/35 bg-black/55 text-emerald-100'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
              {name} (AI #2 · MCP){statusTag}
            </div>
          </Html>
        </group>
      )}
    </group>
  );
});

export default memo(YukiPortalAvatar);
