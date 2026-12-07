// Hands-Free Wake Word Engine ("Hey Zohar" / "Hey Yuki")
// Uses the browser Web Speech Recognition API so you can summon or talk to
// Zohar & Yuki completely hands-free while streaming or working!

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isWakeWordSupported(): boolean {
  return getSpeechCtor() !== null;
}

export class WakeWordEngine {
  private rec: SpeechRecognitionLike | null = null;
  private running = false;

  start(onWakeCommand: (target: 'zohar' | 'yuki', spokenText: string) => void, onStatus?: (s: string) => void): boolean {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      onStatus?.('Speech Recognition not supported in this browser.');
      return false;
    }
    this.stop();
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = 'en-US';
    this.rec = rec;
    this.running = true;

    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (!res.isFinal) continue;
        const transcript = (res[0]?.transcript || '').trim();
        if (!transcript) continue;

        const match = transcript.match(/\b(?:hey|yo|ok|hi)\s+(zohar|yuki)\b[:,]?\s*(.*)/i);
        if (match) {
          const target = match[1].toLowerCase() === 'yuki' ? 'yuki' : 'zohar';
          const body = match[2]?.trim() || transcript;
          onWakeCommand(target, body);
        }
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed') {
        this.running = false;
        onStatus?.('Microphone permission denied for wake word.');
      }
    };

    rec.onend = () => {
      if (this.running) {
        try {
          rec.start();
        } catch {
          // ignore restart race
        }
      }
    };

    try {
      rec.start();
      onStatus?.('Listening hands-free for "Hey Zohar" or "Hey Yuki"…');
      return true;
    } catch {
      this.running = false;
      return false;
    }
  }

  stop(): void {
    this.running = false;
    if (this.rec) {
      this.rec.onend = null;
      try {
        this.rec.stop();
      } catch {
        // ignore
      }
      this.rec = null;
    }
  }
}
