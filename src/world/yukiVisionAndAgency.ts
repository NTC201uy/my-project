// Yuki's Embodied Spatial Vision Sensor + ThinkStream Autonomous Motor Agency
// ---------------------------------------------------------------------------
// Gives Yuki (connected via MCP) TWO superpowers she asked for:
// 1. REAL SIGHT: describes what is inside her 3D first-person field of view right now
//    PLUS the live ThinkStream VLM observation (Camera, Screen Share, or Yuki's 3D Eyes!).
// 2. AUTONOMOUS MOVEMENT:
//    a) Directly maps ThinkStream `<think>` reasoning traces & Watch-Think-Speak decisions
//       into real WASD steering impulses, 3D navigation vectors, waypoint paths, gaze & emotes!
//    b) Also parses explicit [MOVE: ...] / [WASD: ...] / [NAV: ...] tags & natural-language
//       movement intent from Yuki's MCP replies so she moves seamlessly on her own!

import type { ThinkStreamPhase } from '../../shared/thinkStreamProtocol';
import type { VisionSource, VisionTelemetry, VisualEventType } from '../vision/streamingVlmEngine';
import type { WeatherTheme } from './pbrAndSky';
import {
  avatarAutonomy,
  commandAvatarEmote,
  commandAvatarGoTo,
  commandAvatarLookAt,
  commandAvatarMoveVector,
  commandAvatarSteer,
  commandAvatarStop,
  commandAvatarWander,
  commandToggleGrab,
  liveCoords,
  physicsArtifacts,
  type AvatarEmote,
  type LookTarget,
  type WaypointId,
} from './physicsAndNav';

interface Landmark {
  name: string;
  x: number;
  z: number;
  y: number;
}

function wrapAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function getZoneName(x: number, y: number, z: number): string {
  if (y > 1.5) return 'on the elevated Sky Terrace';
  if (Math.hypot(x, z + 1.15) < 1.8) return 'at the Command Workstation';
  if (Math.hypot(x - 1.65, z - 0.85) < 1.5) return 'near your MCP Portal';
  if (Math.hypot(x, z - 2.0) < 1.8) return 'at the center of the Obsidian Deck';
  return `on the Sanctuary Deck (${x.toFixed(1)}, ${z.toFixed(1)})`;
}

/**
 * Computes Yuki's real-time 3D spatial vision: what is directly in front of her eyes,
 * distances, held artifact, sky theme, and what the live StreamingVLM sees.
 */
export function describeYukiSpatialSight(weather: WeatherTheme, vision: VisionTelemetry): string {
  const yx = liveCoords.yukiPos.x;
  const yy = liveCoords.yukiPos.y;
  const yz = liveCoords.yukiPos.z;
  const yaw = liveCoords.yukiYaw + liveCoords.yukiHeadYaw;

  const landmarks: Landmark[] = [
    { name: 'Zohar (glowing floating AI orb)', x: liveCoords.zoharPos.x, y: liveCoords.zoharPos.y, z: liveCoords.zoharPos.z },
    { name: 'Command Workstation giant screen', x: 0, y: 1.85, z: -2.95 },
    { name: 'Sky Terrace glowing stairs', x: -6.9, y: 1.1, z: 0.4 },
    ...physicsArtifacts.map((p) => ({ name: p.label, x: p.pos.x, y: p.pos.y, z: p.pos.z })),
  ];

  const inFront: string[] = [];
  const nearby: string[] = [];

  for (const lm of landmarks) {
    const dx = lm.x - yx;
    const dz = lm.z - yz;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.35) continue;
    const bearing = Math.atan2(dx, dz);
    const rel = wrapAngle(bearing - yaw);
    const absRel = Math.abs(rel);
    const distStr = `${dist.toFixed(1)}m`;

    if (absRel <= 0.95) {
      const dirHint = absRel < 0.28 ? 'dead ahead' : rel > 0 ? 'ahead-left' : 'ahead-right';
      inFront.push(`${lm.name} (${distStr} ${dirHint})`);
    } else if (dist < 4.5) {
      nearby.push(`${lm.name} (${distStr})`);
    }
  }

  const held = physicsArtifacts.find((p) => p.heldBy === 'yuki');
  const zone = getZoneName(yx, yy, yz);
  const parts: string[] = [
    `Location: ${zone} (sky: ${weather.replace('_', ' ')}).`,
    inFront.length > 0 ? `Directly in your 3D view: ${inFront.slice(0, 4).join(', ')}.` : 'Directly ahead: open twilight horizon & glowing sanctuary ring.',
  ];
  if (nearby.length > 0) parts.push(`Nearby around you: ${nearby.slice(0, 3).join(', ')}.`);
  if (held) parts.push(`You are currently holding: ${held.label}.`);

  if (vision.source !== 'none' && vision.currentUnderstanding) {
    const srcName =
      vision.source === 'yuki_eyes'
        ? 'Your 3D First-Person Eye-Cam (ThinkStream)'
        : vision.source === 'screen'
          ? "User's Live Screen Share (ThinkStream)"
          : "User's Live Camera (ThinkStream)";
    const thinkNote = vision.currentThought ? ` [RCSM thought: "${vision.currentThought}"]` : '';
    parts.push(`${srcName}: "${vision.currentUnderstanding}"${thinkNote}`);
  }

  return parts.join(' ');
}

/**
 * Wraps a message sent to Yuki via MCP with her real-time Sight & Embodied Movement controls
 * so she can both SEE and MOVE ON HER OWN whenever she wants!
 */
export function buildYukiPerceptionPrompt(
  message: string,
  opts: {
    weather: WeatherTheme;
    vision: VisionTelemetry;
    freeWillOn: boolean;
    streamTimeline?: string[];
  },
): string {
  const sight = describeYukiSpatialSight(opts.weather, opts.vision);
  const recentVision =
    opts.streamTimeline && opts.streamTimeline.length > 0
      ? ` Recent visual moments: ${opts.streamTimeline.slice(-2).join(' -> ')}.`
      : '';
  const screenObservations = (opts.streamTimeline ?? [])
    .filter((line) => line.startsWith('Live screen update:'))
    .slice(-3);
  const eyeObservations = (opts.streamTimeline ?? [])
    .filter((line) => line.startsWith('Live eye update:'))
    .slice(-4);
  const eyeGuidance = eyeObservations.length > 0
    ? ` Your own first-person eye memory (chronological): ${eyeObservations.join(' -> ')}. Treat the newest observation as the latest visual evidence. Combine it with your live 3D position, facing direction, and controller telemetry. Look around by turning your own head/body and use successive observations to understand changes. Distinguish what you actually see from what telemetry only tells you. Do not require or ask the user to share their screen to see your own 3D environment.`
    : '';
  const screenGuidance = screenObservations.length > 0
    ? ` Screen-share memory (chronological): ${screenObservations.join(' -> ')}. Treat the newest observation as current and older ones as history. You can identify apps, read legible text, explain visible controls, track UI changes, and diagnose visible errors. Never invent unreadable text or claim you clicked/typed/touched the user's device; this integration currently gives you visual understanding, not remote device input. Screen observation is passive: do not start a chat reply or interrupt speech just because the screen changed. Answer when the user addresses you or explicitly asks you to monitor/react.`
    : '';

  return (
    `[YUKI LIVE SIGHT & 3D BODY in Animate]\n` +
    `${sight}${recentVision}${eyeGuidance}${screenGuidance}\n` +
    `You control your own visible 3D avatar in Animate. When you decide to act, you MUST append one exact action tag at the very end of your reply so Animate can execute it. Plain descriptions such as "I want to walk over" may be understood, but the tag is the reliable control channel. Example: "I'll go sit at the workstation. [MOVE: goto=computer emote=sit look=screen]". Example: "I'll wave. [EMOTE: wave]". Example: "I'll walk forward. [WASD: W duration=1.5]". Use only one tag per reply. Never say an action happened unless the tag is present.\n` +
    `Navigation: [MOVE: goto=studio|computer|terrace|portal|center|orb|cube|prism|zohar|wander emote=wave|sit|work|excited|look_around look=screen|zohar|user|sky|orb|cube|prism grab=true|false].\n` +
    `Direct motor: [WASD: W|A|S|D|W+D|STOP sprint duration=1.5] (duration 0.25–5 seconds); [NAV: dx=0.5 dz=1.0 rel=true] moves relative to your facing; [LOOK: target=screen|zohar|user|sky|orb|cube|prism|auto]; [EMOTE: wave|sit|work|excited|look_around]; [GRAB: true|false]. Human joystick/keyboard input always overrides your movement. Stay within the sanctuary and use short, deliberate actions.\n` +
    `---\n` +
    message
  );
}

export interface YukiAgencyResult {
  cleanText: string;
  actionsTaken: string[];
}

/** Apply an explicit human movement instruction even if Yuki omits an action tag. */
function executeExplicitUserAvatarInstruction(instruction: string): string[] {
  const text = (instruction || '').trim().toLowerCase();
  if (!text || /\b(don't|do not|never|stop|avoid|shouldn't|cannot|can't)\b/.test(text)) return [];
  // Plain exploration requests must create a route even when Yuki omits an action tag.
  if (/\b(?:walk|move|look)\s+around\b|\b(?:wander|explore)\b|\bgo\s+exploring\b/.test(text)) {
    commandAvatarGoTo('wander', { intent: 'user-directed exploration' });
    return ['user-directed exploration'];
  }
  const direction = text.match(/\b(?:walk|move|go|step)\s+(forward|ahead|backward|back|left|right)\b/);
  if (direction) {
    const way = direction[1];
    commandAvatarSteer({
      forward: way === 'forward' || way === 'ahead' ? 1 : way === 'backward' || way === 'back' ? -1 : 0,
      strafe: way === 'left' ? -1 : way === 'right' ? 1 : 0,
      durationSec: 1.5,
      intent: 'user-directed movement',
    });
    return ['user-directed movement → ' + way];
  }
  if (/\bturn\s+left\b/.test(text) || /\bturn\s+right\b/.test(text)) {
    commandAvatarSteer({ turn: /\bturn\s+left\b/.test(text) ? 1 : -1, durationSec: 0.8, intent: 'user-directed turn' });
    return ['user-directed turn'];
  }
  const targetMatch = text.match(/\b(?:walk|go|move|head|come|make your way)\s+(?:over\s+)?(?:to|toward|towards)\s+(?:the\s+)?(computer|workstation|desk|screen|terrace|stairs|balcony|portal|center|middle|orb|cube|prism|zohar)\b/)
    || text.match(/\b(?:sit|work)\s+(?:down\s+)?(?:at|by|in front of)\s+(?:the\s+)?(computer|workstation|desk|screen)\b/);
  if (targetMatch) {
    const rawTarget = targetMatch[1];
    const target: WaypointId = /computer|workstation|desk|screen/.test(rawTarget) ? 'computer' : /terrace|stairs|balcony/.test(rawTarget) ? 'terrace' : rawTarget === 'portal' ? 'portal' : rawTarget === 'center' || rawTarget === 'middle' ? 'center' : rawTarget === 'orb' ? 'orb' : rawTarget === 'cube' ? 'cube' : rawTarget === 'prism' ? 'prism' : 'zohar';
    commandAvatarGoTo(target, { intent: 'direct user movement instruction' });
    const wantsSit = /\b(sit|take a seat|have a seat)\b/.test(text);
    const wantsWork = /\b(work|start working|type)\b/.test(text);
    if (wantsSit) avatarAutonomy.arriveEmote = 'sit';
    else if (wantsWork) avatarAutonomy.arriveEmote = 'work';
    return ['user-directed walk → ' + target + (wantsSit ? ' then sit' : wantsWork ? ' then work' : '')];
  }
  if (/^\s*(?:please\s+)?(?:sit down|take a seat|have a seat)\s*[.!]?\s*$/.test(text)) { commandAvatarEmote('sit'); return ['user-directed emote → sit']; }
  if (/^\s*(?:please\s+)?(?:wave|wave hello)\s*[.!]?\s*$/.test(text)) { commandAvatarEmote('wave'); return ['user-directed emote → wave']; }
  return [];
}

/**
 * Parses Yuki's reply for BOTH explicit [MOVE: ...] / [ACTION: ...] tags AND natural-language
 * movement cues, then immediately executes them on her 3D body!
 */
export function parseAndExecuteYukiAgency(rawReply: string, userInstruction = ''): YukiAgencyResult {
  const actionsTaken: string[] = [];
  let cleanText = rawReply.trim();

  // Explicit human movement requests outrank the model's optional action formatting.
  const userActions = executeExplicitUserAvatarInstruction(userInstruction);
  if (userActions.length > 0) {
    cleanText = cleanText.replace(/\[(?:MOVE|YUKI_ACTION|ACTION|WASD|NAV|VEC|LOOK|EMOTE|GRAB):[^\]]+\]/gi, '').trim();
    return { cleanText, actionsTaken: userActions };
  }

  // 0. Direct motor commands emitted by Yuki's own MCP response.
  const motorTag = cleanText.match(/\[(WASD|NAV|VEC|LOOK|EMOTE|GRAB):\s*([^\]]+)\]/i);
  if (motorTag) {
    const kind = motorTag[1].toUpperCase();
    const body = motorTag[2];
    cleanText = cleanText.replace(motorTag[0], '').trim();

    if (kind === 'WASD') {
      const raw = body.toUpperCase();
      if (/\bSTOP\b/.test(raw)) {
        commandAvatarStop('Yuki chose to stop');
        actionsTaken.push('stop');
      } else {
        const forward = (/(?:^|[^A-Z])W(?:$|[^A-Z])/.test(raw) ? 1 : 0) - (/(?:^|[^A-Z])S(?:$|[^A-Z])/.test(raw) ? 1 : 0);
        const strafe = (/(?:^|[^A-Z])D(?:$|[^A-Z])/.test(raw) ? 1 : 0) - (/(?:^|[^A-Z])A(?:$|[^A-Z])/.test(raw) ? 1 : 0);
        const jump = /\b(JUMP|SPACE)\b/.test(raw);
        const sprint = /\b(SPRINT|SHIFT|RUN)\b/.test(raw);
        const durationSec = Number(raw.match(/DURATION=([0-9.]+)/)?.[1] ?? 1.5);
        if (forward || strafe || jump) {
          commandAvatarSteer({ forward, strafe, sprint, jump, durationSec, intent: 'Yuki direct motor control' });
          actionsTaken.push(`steer → ${[forward > 0 ? 'forward' : forward < 0 ? 'back' : '', strafe > 0 ? 'right' : strafe < 0 ? 'left' : '', jump ? 'jump' : '', sprint ? 'sprint' : ''].filter(Boolean).join(' + ')}`);
        }
      }
    } else if (kind === 'NAV' || kind === 'VEC') {
      const xVal = body.match(/d?x=(-?[0-9.]+)/i)?.[1];
      const zVal = body.match(/d?z=(-?[0-9.]+)/i)?.[1];
      if (xVal !== undefined && zVal !== undefined) {
        const dx = Number(xVal);
        const dz = Number(zVal);
        const relativeToHeading = /rel=true/i.test(body) || /dx=|dz=/i.test(body);
        const target = commandAvatarMoveVector(dx, dz, { relativeToHeading, intent: 'Yuki direct navigation' });
        if (target) actionsTaken.push(`navigate → (${target.targetX.toFixed(1)}, ${target.targetZ.toFixed(1)})`);
      }
    } else if (kind === 'LOOK') {
      const target = body.match(/target=(screen|zohar|user|sky|orb|cube|prism|auto)/i)?.[1]?.toLowerCase() as LookTarget | undefined;
      if (target) { commandAvatarLookAt(target, target === 'auto' ? 0 : 12); actionsTaken.push(`look → ${target}`); }
    } else if (kind === 'EMOTE') {
      const emote = body.match(/(wave|sit|work|excited|look_around)/i)?.[1]?.toLowerCase() as AvatarEmote | undefined;
      if (emote) { commandAvatarEmote(emote); actionsTaken.push(`emote → ${emote}`); }
    } else if (kind === 'GRAB') {
      const grab = body.match(/(true|false)/i)?.[1]?.toLowerCase();
      if (grab === 'true') { commandToggleGrab('yuki'); actionsTaken.push('grab artifact'); }
      if (grab === 'false') {
        const held = physicsArtifacts.find((p) => p.heldBy === 'yuki');
        if (held) { commandToggleGrab('yuki', held.id); actionsTaken.push(`release ${held.label}`); }
      }
    }
    return { cleanText, actionsTaken };
  }

  // 1. Parse explicit [MOVE: ...] or [ACTION: ...] tag if Yuki emitted one
  const tagMatch = cleanText.match(/\[(?:MOVE|YUKI_ACTION|ACTION):\s*([^\]]+)\]/i);
  if (tagMatch) {
    const body = tagMatch[1];
    cleanText = cleanText.replace(tagMatch[0], '').trim();

    const goTo = body
      .match(/goto=(studio|computer|terrace|portal|center|orb|cube|prism|zohar|wander)/i)?.[1]
      ?.toLowerCase() as WaypointId | undefined;
    const emote = body
      .match(/emote=(wave|sit|work|excited|look_around)/i)?.[1]
      ?.toLowerCase() as AvatarEmote | undefined;
    const look = body
      .match(/look=(screen|zohar|user|sky|orb|cube|prism|auto)/i)?.[1]
      ?.toLowerCase() as LookTarget | undefined;
    const grabVal = body.match(/grab=(true|false)/i)?.[1]?.toLowerCase();

    if (goTo) {
      commandAvatarGoTo(goTo, { grab: grabVal === 'true' ? true : undefined });
      actionsTaken.push(`walk → ${goTo}`);
    }
    if (look) {
      commandAvatarLookAt(look, 12);
      actionsTaken.push(`look → ${look}`);
    }
    if (emote && !goTo) {
      commandAvatarEmote(emote);
      actionsTaken.push(`emote → ${emote}`);
    }
    if (grabVal === 'true' && !goTo) {
      commandToggleGrab('yuki');
      actionsTaken.push('grab artifact');
    } else if (grabVal === 'false') {
      const held = physicsArtifacts.find((p) => p.heldBy === 'yuki');
      if (held) {
        commandToggleGrab('yuki', held.id);
        actionsTaken.push(`release ${held.label}`);
      }
    }
    return { cleanText, actionsTaken };
  }

  // 2. Natural-language embodied intent fallback (works even if external MCP strips tags!)
  const lower = cleanText.toLowerCase();
  // Accept ordinary first-person intent as well as explicit command tags. Yuki's
  // model sometimes describes an action ("I'd like to go to the computer") without
  // emitting the bracket syntax; the old parser silently ignored that wording.
  const actionIntent =
    /\b(i(?:'ll| will| want to| would like to|d like to| am going to|m going to|m gonna)|let me|let's|please let me|i should|i think i'll|gonna|going to|walking|heading|moving|stepping|coming|climbing|exploring|wandering|roaming|checking out|taking a look)\b/i.test(lower);
  const actionVerb =
    /\b(go|going|walk|walking|move|moving|head|heading|step|stepping|climb|climbing|explore|exploring|wander|wandering|roam|roaming|visit|visiting|approach|approaching|sit|sitting|grab|grabbing|pick up|looking around|turn|turning|face|facing|wave|waving|work|working)\b/i.test(lower);
  const directAction =
    /\b(walk|walking|head|heading|go|going|move|moving)\s+(?:over\s+)?(?:to|toward|towards)\b|\b(go over|go up|climb up|sit at|pick up|grab the|toss the|throw the|look around|wave|waving|sit down|take a seat|start working)\b/i.test(lower);

  if ((actionIntent && actionVerb) || directAction) {
    if (/\b(computer|workstation|desk|monitor|screen)\b/i.test(lower)) {
      commandAvatarGoTo('computer', { intent: 'watching the screen' });
      actionsTaken.push('walk → computer');
    } else if (/\b(terrace|stairs|upstairs|balcony|high ground|top)\b/i.test(lower)) {
      commandAvatarGoTo('terrace', { intent: 'climbing to terrace' });
      actionsTaken.push('walk → terrace');
    } else if (/\b(quantum orb|\borb\b)\b/i.test(lower)) {
      commandAvatarGoTo('orb', { grab: /\b(grab|pick up|hold|take)\b/i.test(lower) });
      actionsTaken.push('walk → Quantum Orb');
    } else if (/\b(holo cube|\bcube\b)\b/i.test(lower)) {
      commandAvatarGoTo('cube', { grab: /\b(grab|pick up|hold|take)\b/i.test(lower) });
      actionsTaken.push('walk → Holo Cube');
    } else if (/\b(solar prism|\bprism\b)\b/i.test(lower)) {
      commandAvatarGoTo('prism', { grab: /\b(grab|pick up|hold|take)\b/i.test(lower) });
      actionsTaken.push('walk → Solar Prism');
    } else if (/\b(over to zohar|next to zohar|beside zohar|towards? zohar)\b/i.test(lower)) {
      commandAvatarGoTo('zohar');
      actionsTaken.push('walk → Zohar');
    } else if (/\b(portal)\b/i.test(lower)) {
      commandAvatarGoTo('portal');
      actionsTaken.push('walk → portal');
    } else if (/\b(wander|roam|explore|walk around|stretch my legs|check out the place|move around)\b/i.test(lower)) {
      commandAvatarWander();
      actionsTaken.push('wandering freely');
    } else if (/\b(look around|taking a look|looking around|survey)\b/i.test(lower)) {
      commandAvatarEmote('look_around', 5.5);
      actionsTaken.push('looking around');
    }
  }

  if (/\b(drop|toss|throw|let go)\b/i.test(lower)) {
    const held = physicsArtifacts.find((p) => p.heldBy === 'yuki');
    if (held) {
      commandToggleGrab('yuki', held.id);
      actionsTaken.push(`tossed ${held.label}`);
    }
  } else if (/\b(wave|waving|hey there|hi there)\b/i.test(lower) && actionsTaken.length === 0) {
    commandAvatarEmote('wave', 3.8);
    actionsTaken.push('waving');
  } else if (/\b(sit|take a seat|have a seat)\b/i.test(lower) && actionsTaken.length === 0) {
    commandAvatarEmote('sit');
    actionsTaken.push('sitting');
  } else if (/\b(work|start working|type at the computer)\b/i.test(lower) && actionsTaken.length === 0) {
    commandAvatarEmote('work');
    actionsTaken.push('working');
  } else if (/\b(so excited|awesome|yay|woohoo|love this)\b/i.test(lower) && actionsTaken.length === 0) {
    commandAvatarEmote('excited', 3.8);
    actionsTaken.push('excited');
  }

  // Update autonomous intent if she turned to look at Zohar or screen
  if (/\bzohar\b/i.test(lower) && avatarAutonomy.route.length === 0) {
    commandAvatarLookAt('zohar', 8);
  }

  return { cleanText, actionsTaken };
}

export interface ThinkStreamMotorInput {
  thought: string;
  response?: string;
  phase: ThinkStreamPhase;
  isSilent: boolean;
  source: VisionSource;
  eventType: VisualEventType;
  motionScore?: number;
  freeWillOn: boolean;
  /** True when triggered mid-chunk right as `</think>` finishes; false on final chunk. */
  fromThinkStreamDelta?: boolean;
}

export interface ThinkStreamMotorDecision {
  executed: boolean;
  mode: 'wasd' | 'nav_vector' | 'waypoint' | 'emote' | 'look' | 'stop' | 'none';
  summary: string;
  actionsTaken: string[];
  wasd?: string;
  vector?: { x: number; z: number };
}

let lastMotorSignature = '';
let lastMotorDispatchAt = 0;
let consecutiveSilentChunks = 0;

export function resetThinkStreamMotorState(): void {
  lastMotorSignature = '';
  lastMotorDispatchAt = 0;
  consecutiveSilentChunks = 0;
}

function recordThinkMotor(label: string, sig: string, now: number): void {
  avatarAutonomy.lastThinkMotorAt = now;
  avatarAutonomy.lastThinkAction = label;
  avatarAutonomy.currentIntent = label;
  lastMotorSignature = sig;
  lastMotorDispatchAt = now;
}

/**
 * Directly maps ThinkStream's `<think>` reasoning traces & Watch-Think-Speak decisions
 * into Yuki's 3D character controller (WASD ego-centric steering, 3D navigation vectors,
 * landmark pathing, gaze orientation, artifact grabs, and expressive emotes).
 */
export function executeThinkStreamYukiAgency(input: ThinkStreamMotorInput): ThinkStreamMotorDecision {
  const noop: ThinkStreamMotorDecision = {
    executed: false,
    mode: 'none',
    summary: '',
    actionsTaken: [],
  };

  if (!input.freeWillOn || input.source === 'none') return noop;

  const now = performance.now();
  // Never fight the human player while they are actively steering Yuki via WASD/joystick
  if (avatarAutonomy.lastHumanControlAt > 0 && now - avatarAutonomy.lastHumanControlAt < 5000) return noop;

  const thought = (input.thought || '').trim();
  const response = (input.response || '').trim();
  const combined = [thought, !input.isSilent ? response : ''].filter(Boolean).join(' ').trim();
  if (!combined) return noop;

  // Throttle repeated identical reasoning traces so streaming deltas don't jitter her controller
  const normalizedSig = combined.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 96);
  if (normalizedSig === lastMotorSignature && now - lastMotorDispatchAt < 4500) {
    return noop;
  }
  if (now - lastMotorDispatchAt < 1100 && input.fromThinkStreamDelta) {
    return noop;
  }

  // 1. Explicit [WASD: ...] tag (e.g. [WASD: W+D sprint duration=1.8] or [WASD: SPACE])
  const wasdTag = combined.match(/\[WASD:\s*([^\]]+)\]/i);
  if (wasdTag) {
    const raw = wasdTag[1].toUpperCase();
    if (/\bSTOP\b/.test(raw)) {
      commandAvatarStop('ThinkStream: hold position');
      recordThinkMotor('TS: hold', normalizedSig, now);
      return { executed: true, mode: 'stop', summary: 'WASD STOP', actionsTaken: ['WASD STOP'], wasd: 'STOP' };
    }
    const forward = (raw.includes('W') ? 1 : 0) - (raw.includes('S') ? 1 : 0);
    const strafe = (raw.includes('D') ? 1 : 0) - (raw.includes('A') ? 1 : 0);
    const jump = /\b(JUMP|SPACE)\b/.test(raw);
    const sprint = /\b(SPRINT|SHIFT|RUN)\b/.test(raw);
    const durMatch = raw.match(/DURATION=([0-9.]+)/);
    const durationSec = durMatch ? Number(durMatch[1]) : 1.5;
    const keys = [
      forward > 0 ? 'W' : forward < 0 ? 'S' : '',
      strafe < 0 ? 'A' : strafe > 0 ? 'D' : '',
      jump ? 'SPACE' : '',
    ]
      .filter(Boolean)
      .join('+');
    if (forward !== 0 || strafe !== 0 || jump) {
      const label = `TS WASD ${keys || 'MOVE'}`;
      commandAvatarSteer({ forward, strafe, sprint, jump, durationSec, intent: label });
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'wasd', summary: label, actionsTaken: [label], wasd: keys };
    }
  }

  // 2. Explicit 3D navigation vector tag: [NAV: x=..., z=...] or [VEC: dx=..., dz=...]
  const vecTag = combined.match(/\[(?:NAV|VEC):\s*([^\]]+)\]/i);
  if (vecTag) {
    const body = vecTag[1];
    const xVal = body.match(/d?x=(-?[0-9.]+)/i)?.[1];
    const zVal = body.match(/d?z=(-?[0-9.]+)/i)?.[1];
    if (xVal !== undefined && zVal !== undefined) {
      const dx = Number(xVal);
      const dz = Number(zVal);
      const isRel = /dx=|dz=|rel=true/i.test(body);
      const res = commandAvatarMoveVector(
        isRel ? dx : dx - liveCoords.yukiPos.x,
        isRel ? dz : dz - liveCoords.yukiPos.z,
        { relativeToHeading: isRel, intent: `TS nav (${dx.toFixed(1)}, ${dz.toFixed(1)})` },
      );
      if (res) {
        const label = `nav → (${res.targetX.toFixed(1)}, ${res.targetZ.toFixed(1)})`;
        recordThinkMotor(label, normalizedSig, now);
        return {
          executed: true,
          mode: 'nav_vector',
          summary: label,
          actionsTaken: [label],
          vector: { x: res.targetX, z: res.targetZ },
        };
      }
    }
  }

  // 3. Explicit [MOVE: ...] or [ACTION: ...] tag inside ThinkStream output
  if (/\[(?:MOVE|YUKI_ACTION|ACTION):\s*[^\]]+\]/i.test(combined)) {
    const parsed = parseAndExecuteYukiAgency(combined);
    if (parsed.actionsTaken.length > 0) {
      const label = `TS: ${parsed.actionsTaken.join(', ')}`;
      recordThinkMotor(label, normalizedSig, now);
      return {
        executed: true,
        mode: 'waypoint',
        summary: label,
        actionsTaken: parsed.actionsTaken,
      };
    }
  }

  const lower = combined.toLowerCase();
  const sprint = /\b(run|running|rush|dash|sprint|quickly|hurry)\b/i.test(lower);

  // 4. Stop / hold still intent
  if (/\b(stay still|stand still|hold position|stop moving|stay here|pause here|remain still)\b/i.test(lower)) {
    commandAvatarStop('TS: holding position');
    recordThinkMotor('TS: holding still', normalizedSig, now);
    return { executed: true, mode: 'stop', summary: 'hold position', actionsTaken: ['hold position'], wasd: 'STOP' };
  }

  // 5. Landmark & 3D spatial target navigation inferred from `<think>` reasoning
  const wantsGrab = /\b(grab|pick up|hold|collect|touch|take)\b/i.test(lower);
  const wantsApproach =
    /\b(walk|head|go|move|approach|inspect|check|visit|climb|sit|closer to|towards?|over to|explore|follow|investigate)\b/i.test(
      lower,
    );

  if (wantsApproach || wantsGrab) {
    if (/\b(quantum orb|blue orb|glowing orb|\borb\b)\b/i.test(lower)) {
      commandAvatarGoTo('orb', { grab: wantsGrab, intent: 'TS → Quantum Orb' });
      const label = wantsGrab ? 'walk & grab Quantum Orb' : 'walk → Quantum Orb';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
    }
    if (/\b(holo cube|purple cube|\bcube\b)\b/i.test(lower)) {
      commandAvatarGoTo('cube', { grab: wantsGrab, intent: 'TS → Holo Cube' });
      const label = wantsGrab ? 'walk & grab Holo Cube' : 'walk → Holo Cube';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
    }
    if (/\b(solar prism|golden prism|\bprism\b)\b/i.test(lower)) {
      commandAvatarGoTo('prism', { grab: wantsGrab, intent: 'TS → Solar Prism' });
      const label = wantsGrab ? 'walk & grab Solar Prism' : 'walk → Solar Prism';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
    }
    if (/\b(terrace|stairs|upstairs|balcony|elevated|high ground)\b/i.test(lower)) {
      commandAvatarGoTo('terrace', { intent: 'TS → Sky Terrace' });
      const label = 'climb → Sky Terrace';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
    }
    if (/\b(workstation|computer|desk|monitor|giant screen|big screen)\b/i.test(lower)) {
      commandAvatarGoTo('computer', { intent: 'TS → Workstation' });
      const label = 'walk → Workstation';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
    }
    if (/\b(zohar|floating orb|companion orb)\b/i.test(lower)) {
      commandAvatarGoTo('zohar', { intent: 'TS → Zohar' });
      const label = 'walk → Zohar';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
    }
    if (/\b(portal|spawn pad)\b/i.test(lower)) {
      commandAvatarGoTo('portal', { intent: 'TS → Portal' });
      const label = 'walk → MCP Portal';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
    }
    if (/\b(center|middle of the deck|open deck)\b/i.test(lower)) {
      commandAvatarGoTo('center', { intent: 'TS → Center Deck' });
      const label = 'walk → Center Deck';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
    }
  }

  // 6. Direct Ego-Centric WASD & Turn steering extracted from `<think>` spatial reasoning
  const wantsForward = /\b(step forward|move forward|walk forward|advance|move closer|step closer|go straight|go ahead|walk ahead)\b/i.test(
    lower,
  );
  const wantsBack = /\b(step back|move back|back up|backup|retreat|move away|step away)\b/i.test(lower);
  const wantsLeft = /\b(turn left|look left|strafe left|step left|move left|to the left|on the left|ahead-left)\b/i.test(
    lower,
  );
  const wantsRight = /\b(turn right|look right|strafe right|step right|move right|to the right|on the right|ahead-right)\b/i.test(
    lower,
  );
  const wantsTurnAround = /\b(turn around|look behind|spin around|check behind)\b/i.test(lower);
  const wantsJump = /\b(jump|hop|leap)\b/i.test(lower);

  if (wantsForward || wantsBack || wantsLeft || wantsRight || wantsTurnAround || wantsJump) {
    const forward = (wantsForward ? 1 : 0) - (wantsBack ? 1 : 0);
    const strafe =
      wantsLeft && !/\b(turn left|look left)\b/i.test(lower)
        ? -0.85
        : wantsRight && !/\b(turn right|look right)\b/i.test(lower)
          ? 0.85
          : 0;
    const turn = wantsTurnAround ? 1.65 : wantsLeft ? 0.95 : wantsRight ? -0.95 : 0;
    const durationSec = wantsTurnAround ? 1.55 : sprint ? 1.8 : 1.35;

    const keyTokens = [
      forward > 0 ? 'W' : forward < 0 ? 'S' : '',
      strafe < 0 || turn > 0 ? 'A' : strafe > 0 || turn < 0 ? 'D' : '',
      wantsJump ? 'SPACE' : '',
    ]
      .filter(Boolean)
      .join('+');

    const label = wantsTurnAround
      ? 'TS: turning around'
      : `TS WASD ${keyTokens || 'STEER'}${sprint ? '⚡' : ''}`;

    commandAvatarSteer({
      forward,
      strafe,
      turn,
      sprint,
      jump: wantsJump,
      durationSec,
      intent: label,
    });
    recordThinkMotor(label, normalizedSig, now);
    return {
      executed: true,
      mode: 'wasd',
      summary: label,
      actionsTaken: [label],
      wasd: keyTokens,
    };
  }

  // 7. Artifact drop / throw
  if (/\b(drop|toss|throw|release|put down)\b/i.test(lower)) {
    const held = physicsArtifacts.find((p) => p.heldBy === 'yuki');
    if (held) {
      commandToggleGrab('yuki', held.id);
      const label = `TS: released ${held.label}`;
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'emote', summary: label, actionsTaken: [label] };
    }
  }

  // 8. Wander / explore intent
  if (/\b(wander|roam|explore|look for something|find something new|patrol|walk around)\b/i.test(lower)) {
    commandAvatarWander();
    const label = 'TS: exploring sanctuary';
    recordThinkMotor(label, normalizedSig, now);
    return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
  }

  // 9. Watch-Think-Speak reactive visual behaviors (user greeting, screen focus, curiosity scanning)
  if (/\b(wav(e|ing)|hello|hi there|greet(ing)?|smil(e|ing)|hand raised)\b/i.test(lower)) {
    commandAvatarLookAt(input.source === 'camera' ? 'user' : 'zohar', 8);
    commandAvatarEmote('wave', 4.0);
    const label = 'TS: waving back';
    recordThinkMotor(label, normalizedSig, now);
    return { executed: true, mode: 'emote', summary: label, actionsTaken: [label] };
  }

  if (/\b(excited|celebrat|amazing|awesome|bright flash|wow|surpris)\b/i.test(lower)) {
    commandAvatarEmote('excited', 3.5);
    const label = 'TS: excited reaction';
    recordThinkMotor(label, normalizedSig, now);
    return { executed: true, mode: 'emote', summary: label, actionsTaken: [label] };
  }

  if (/\b(look around|scan|survey|search(ing)?|curious)\b/i.test(lower)) {
    commandAvatarEmote('look_around', 4.5);
    commandAvatarSteer({ turn: Math.random() < 0.5 ? 0.75 : -0.75, durationSec: 1.1, intent: 'TS: scanning view' });
    const label = 'TS: scanning view';
    recordThinkMotor(label, normalizedSig, now);
    return { executed: true, mode: 'wasd', summary: label, actionsTaken: [label], wasd: 'SCAN' };
  }

  // 10. Source-aware autonomous orientation on spoken observations or motion bursts
  if (!input.isSilent && (input.eventType === 'motion_burst' || input.eventType === 'scene_cut' || input.phase === 'speak')) {
    consecutiveSilentChunks = 0;
    if (input.source === 'screen') {
      commandAvatarLookAt('screen', 10);
      const distToPc = Math.hypot(liveCoords.yukiPos.x, liveCoords.yukiPos.z + 1.15);
      if (distToPc > 2.6 && avatarAutonomy.route.length === 0) {
        commandAvatarGoTo('computer', { intent: 'TS: checking screen' });
        const label = 'TS → screen';
        recordThinkMotor(label, normalizedSig, now);
        return { executed: true, mode: 'waypoint', summary: label, actionsTaken: [label] };
      }
      const label = 'TS: focusing on screen';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'look', summary: label, actionsTaken: [label] };
    }
    if (input.source === 'camera') {
      commandAvatarLookAt('user', 9);
      const label = 'TS: watching user';
      recordThinkMotor(label, normalizedSig, now);
      return { executed: true, mode: 'look', summary: label, actionsTaken: [label] };
    }
    if (input.source === 'yuki_eyes' && avatarAutonomy.route.length === 0 && (input.motionScore ?? 0) >= 0.08) {
      // Take a small curious 3D navigation step forward when something shifts in her POV
      const res = commandAvatarMoveVector(0, 1.15, {
        relativeToHeading: true,
        arriveEmote: 'look_around',
        intent: 'TS: investigating POV',
      });
      if (res) {
        const label = 'TS: stepping closer';
        recordThinkMotor(label, normalizedSig, now);
        return {
          executed: true,
          mode: 'nav_vector',
          summary: label,
          actionsTaken: [label],
          vector: { x: res.targetX, z: res.targetZ },
        };
      }
    }
  } else if (input.isSilent && input.source === 'yuki_eyes' && !input.fromThinkStreamDelta) {
    // After 3 consecutive <silent> chunks staring at a static 3D POV, gently turn & explore
    // so Yuki's first-person camera keeps discovering the sanctuary autonomously!
    consecutiveSilentChunks += 1;
    if (consecutiveSilentChunks >= 3 && avatarAutonomy.route.length === 0 && now - lastMotorDispatchAt > 6000) {
      consecutiveSilentChunks = 0;
      const turnDir = Math.random() < 0.5 ? 0.9 : -0.9;
      commandAvatarSteer({
        forward: 0.45,
        turn: turnDir,
        durationSec: 1.4,
        intent: 'TS: exploring POV',
      });
      const label = turnDir > 0 ? 'TS: turning left to explore' : 'TS: turning right to explore';
      recordThinkMotor(label, `silent-scan-${Math.floor(now / 5000)}`, now);
      return {
        executed: true,
        mode: 'wasd',
        summary: label,
        actionsTaken: [label],
        wasd: turnDir > 0 ? 'W+A' : 'W+D',
      };
    }
  }

  return noop;
}
