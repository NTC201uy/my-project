import type { CharacterId } from '../../shared/types';

// Voice uses the browser's built-in speech for now.
// Future: replace with a real voice model (e.g. Gemini TTS) and send viseme
// timings to the 3D world for true lip sync.

const VOICE_STYLE: Record<CharacterId, { pitch: number; rate: number; prefer: RegExp }> = {
  yuki: {
    pitch: 1.3,
    rate: 1.05,
    prefer: /(samantha|zira|aria|jenny|female|google us english|victoria|karen)/i,
  },
  ezer: {
    pitch: 0.8,
    rate: 0.95,
    prefer: /(daniel|guy|david|male|google uk english male|alex|fred)/i,
  },
};

export function voiceSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function chooseVoice(character: CharacterId): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  const english = voices.filter((voice) => voice.lang.toLowerCase().startsWith('en'));
  const pool = english.length > 0 ? english : voices;
  return pool.find((voice) => VOICE_STYLE[character].prefer.test(voice.name)) ?? pool[0];
}

export function speak(
  text: string,
  character: CharacterId,
  callbacks: { onStart?: () => void; onEnd?: () => void },
): void {
  if (!voiceSupported()) {
    callbacks.onEnd?.();
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  const style = VOICE_STYLE[character];
  const voice = chooseVoice(character);
  if (voice) utterance.voice = voice;
  utterance.pitch = style.pitch;
  utterance.rate = style.rate;
  utterance.onstart = () => callbacks.onStart?.();
  utterance.onend = () => callbacks.onEnd?.();
  utterance.onerror = () => callbacks.onEnd?.();
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  if (voiceSupported()) window.speechSynthesis.cancel();
}
