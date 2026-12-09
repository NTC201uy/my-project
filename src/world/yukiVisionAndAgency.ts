// Yuki's Embodied Spatial Vision Sensor + Autonomous Motor Agency Parser
// ----------------------------------------------------------------------
// Gives Yuki (connected via MCP) TWO superpowers she asked for:
// 1. REAL SIGHT: describes what is inside her 3D first-person field of view right now
//    PLUS the live StreamingVLM observation (Camera, Screen Share, or Yuki's 3D Eyes!).
// 2. AUTONOMOUS MOVEMENT: parses BOTH explicit [MOVE: ...] / [ACTION: ...] tags AND
//    natural-language movement/look/grab intent in Yuki's replies so she moves on her own!

import type { VisionTelemetry } from '../vision/streamingVlmEngine';
import type { WeatherTheme } from './pbrAndSky';
import {
  avatarAutonomy,
  commandAvatarEmote,
  commandAvatarGoTo,
  commandAvatarLookAt,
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

  return (
    `[YUKI LIVE SIGHT & 3D BODY in Animate]\n` +
    `${sight}${recentVision}\n` +
    `You have full control of your 3D body! Whenever you want to move, look around, sit at the computer, climb the stairs, walk to Zohar, explore, wave, or grab/drop an orb, you may optionally append ONE tag at the end of your reply:\n` +
    `[MOVE: goto=computer|terrace|portal|center|orb|cube|prism|zohar|wander emote=wave|sit|work|excited|look_around look=screen|zohar|user|sky|orb grab=true|false]\n` +
    `---\n` +
    message
  );
}

export interface YukiAgencyResult {
  cleanText: string;
  actionsTaken: string[];
}

/**
 * Parses Yuki's reply for BOTH explicit [MOVE: ...] / [ACTION: ...] tags AND natural-language
 * movement cues, then immediately executes them on her 3D body!
 */
export function parseAndExecuteYukiAgency(rawReply: string): YukiAgencyResult {
  const actionsTaken: string[] = [];
  let cleanText = rawReply.trim();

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
  const wantsMove =
    /\b(i'll|i will|let me|going to|gonna|walking|heading|moving|stepping|coming|climbing|exploring|wandering|roaming|checking out|taking a look)\b/i.test(
      lower,
    );

  if (wantsMove || /\b(walk over|head over|go over|go up|climb up|sit at|pick up|grab the|toss the|throw the|look around)\b/i.test(lower)) {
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
