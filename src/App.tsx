import { Component, lazy, Suspense, useState, type ReactNode } from 'react';
import { RotateCcw, Settings as SettingsIcon, Sparkles, Volume2, VolumeX } from 'lucide-react';
import ChatPanel from './components/ChatPanel';
import SettingsSheet from './components/SettingsSheet';
import { stopSpeaking, voiceSupported } from './lib/voice';
import { useAnimate } from './useAnimate';

// The 3D world is loaded separately so the chat appears instantly.
const World3D = lazy(() => import('./components/World3D'));

class WorldErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="flex h-full items-center justify-center p-6 text-center text-sm text-indigo-100">
          This device couldn't start the 3D world (WebGL). Chat still works.
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const animate = useAnimate();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { settings, setSettings } = animate;

  function toggleVoice() {
    if (settings.voiceOn) stopSpeaking();
    setSettings({ ...settings, voiceOn: !settings.voiceOn });
  }

  return (
    <div className="flex h-dvh flex-col bg-[#f8f7f4] text-stone-900">
      <header className="shrink-0 border-b border-stone-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 text-white shadow-sm">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="leading-tight">
              <h1 className="text-base font-semibold tracking-tight">Animate</h1>
              <p className="text-[11px] text-stone-500">Yuki & Ezer</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {animate.brainMode && (
              <span
                className={`hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium sm:inline-flex ${
                  animate.brainMode === 'gemini'
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                    : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80'
                }`}
                title={animate.brainMode === 'gemini' ? 'Using Gemini' : 'No Gemini key yet: using the offline brain'}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${animate.brainMode === 'gemini' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {animate.brainMode === 'gemini' ? 'Gemini brain' : 'Offline brain'}
              </span>
            )}
            {voiceSupported() && (
              <button
                type="button"
                onClick={toggleVoice}
                className="rounded-lg border border-stone-200 bg-white p-2 text-stone-600 hover:bg-stone-50"
                aria-label={settings.voiceOn ? 'Turn voice off' : 'Turn voice on'}
                title={settings.voiceOn ? 'Voice on' : 'Voice off'}
              >
                {settings.voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={animate.clearChat}
              className="rounded-lg border border-stone-200 bg-white p-2 text-stone-600 hover:bg-stone-50"
              aria-label="New chat"
              title="New chat (memories are kept)"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="rounded-lg border border-stone-200 bg-white p-2 text-stone-600 hover:bg-stone-50"
              aria-label="Settings"
            >
              <SettingsIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col gap-3 p-3 sm:p-4 lg:flex-row">
        <div
          aria-label="Yuki 3D Stage"
          data-testid="yuki-3d-stage"
          className="relative h-[38vh] shrink-0 overflow-hidden rounded-2xl bg-indigo-950 shadow-xs lg:h-auto lg:flex-1"
        >
          <WorldErrorBoundary>
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center text-sm text-indigo-200">Loading the world…</div>
              }
            >
              <World3D speaking={animate.speaking} thinking={animate.thinking} memoryCount={animate.memory.length} />
            </Suspense>
          </WorldErrorBoundary>
          <div className="pointer-events-none absolute top-3 left-3 rounded-full bg-black/35 px-3 py-1 text-[11px] font-medium text-white/90 backdrop-blur-sm">
            Yuki 3D Stage · drag to look around
          </div>
        </div>

        <ChatPanel
          messages={animate.messages}
          thinking={animate.thinking}
          error={animate.error}
          onSend={(text) => void animate.sendMessage(text)}
          onTyping={animate.noteActivity}
        />
      </main>

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={setSettings}
        memory={animate.memory}
        onMemoryChange={animate.setMemory}
        exportSoul={animate.exportSoul}
        importSoul={animate.importSoul}
      />
    </div>
  );
}
