import { Component, lazy, Suspense, useState, type ReactNode } from 'react';
import {
  MessageSquare,
  RotateCcw,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import GpuHud from './components/GpuHud';
import LiveDock from './components/LiveDock';
import SettingsDrawer from './components/SettingsDrawer';
import TranscriptOverlay from './components/TranscriptOverlay';
import { useStudio } from './state/useStudio';
import { INITIAL_GPU_METRICS, type GpuMetrics } from './world/gpuTelemetry';
import type { CameraPreset } from './world/StudioStage';

const StudioStage = lazy(() => import('./world/StudioStage'));

const VIEW_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'computer', label: 'Computer' },
  { id: 'dialogue', label: 'AI Talk' },
  { id: 'world', label: 'World' },
];

class StageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-[#050611] p-6 text-center text-sm text-slate-300">
          WebGL could not initialize on this device. Live voice & transcript still work.
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const studio = useStudio();
  const [transcriptOpen, setTranscriptOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('studio');
  const [gpuMetrics, setGpuMetrics] = useState<GpuMetrics>(INITIAL_GPU_METRICS);

  const isLive = studio.liveState === 'live';

  function handleToggleAiDialogue() {
    if (!studio.aiDialogueActive) {
      setCameraPreset('dialogue');
      setTranscriptOpen(true);
    }
    void studio.startAiDialogue();
  }

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#050611] text-slate-100 select-none">
      {/* Full-Viewport Expanded 3D Spatial World & Computer Workstation */}
      <div
        aria-label="Yuki 3D Stage"
        data-testid="yuki-3d-stage"
        className="fixed inset-0 z-0"
      >
        <StageErrorBoundary>
          <Suspense
            fallback={
              <div className="flex h-full w-full items-center justify-center bg-[#050611] text-sm text-slate-400">
                Entering Animate Observatory…
              </div>
            }
          >
            <StudioStage
              speaking={studio.speaking}
              thinking={studio.thinking}
              memoryCount={studio.memory.length}
              videoElement={studio.videoElement}
              visionSource={studio.visionSource}
              liveConnected={isLive}
              aiDialogueActive={studio.aiDialogueActive}
              cameraPreset={cameraPreset}
              gpuMode={studio.settings.gpuMode}
              gpuMetrics={gpuMetrics}
              onGpuMetrics={setGpuMetrics}
              vrmUrl={studio.vrmUrl}
              getVocalAmplitude={studio.getVocalAmplitude}
            />
          </Suspense>
        </StageErrorBoundary>
      </div>

      {/* Top Floating Glass HUD */}
      <header className="pointer-events-none fixed top-0 right-0 left-0 z-20 flex flex-wrap items-start justify-between gap-2 p-3 sm:p-4">
        <div className="flex flex-col gap-2">
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-white/12 bg-[#0b0d1f]/75 px-3 py-2 shadow-xl backdrop-blur-xl">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500 via-indigo-500 to-sky-400 text-white shadow-md shadow-fuchsia-500/25">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-white">Animate</h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide ${
                    isLive
                      ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/40'
                      : studio.aiDialogueActive
                        ? 'bg-fuchsia-500/25 text-fuchsia-200 ring-1 ring-fuchsia-400/40'
                        : studio.brainMode === 'gemini' || studio.brainMode === 'external'
                          ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/30'
                          : 'bg-white/10 text-slate-300'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isLive
                        ? 'bg-rose-400 animate-pulse'
                        : studio.aiDialogueActive
                          ? 'bg-fuchsia-300 animate-pulse'
                          : studio.brainMode === 'gemini' || studio.brainMode === 'external'
                            ? 'bg-emerald-400'
                            : 'bg-amber-300'
                    }`}
                  />
                  {isLive ? 'LIVE VISION' : studio.aiDialogueActive ? 'AI ↔ AI' : 'STUDIO'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {studio.liveDetail || 'Yuki & Zohar · drag or switch view'}
              </p>
            </div>
          </div>

          {/* 1-Tap Camera Presets for exploring the bigger world & computer */}
          <div className="pointer-events-auto flex w-fit items-center gap-1 rounded-xl border border-white/10 bg-[#0b0d1f]/70 p-1 backdrop-blur-xl">
            {VIEW_PRESETS.map((view) => (
              <button
                key={view.id}
                type="button"
                onClick={() => setCameraPreset(view.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  cameraPreset === view.id
                    ? 'bg-white/18 text-white'
                    : 'text-slate-400 hover:bg-white/8 hover:text-slate-200'
                }`}
              >
                {view.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right Controls + Real-Time GPU Indicator & FPS Boost */}
        <div className="flex items-center gap-1.5">
          <GpuHud
            metrics={gpuMetrics}
            mode={studio.settings.gpuMode}
            onModeChange={(gpuMode) => studio.setSettings({ ...studio.settings, gpuMode })}
          />

          <div className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-white/12 bg-[#0b0d1f]/75 p-1.5 shadow-xl backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setTranscriptOpen((v) => !v)}
              aria-label={transcriptOpen ? 'Hide transcript' : 'Show transcript'}
              title={transcriptOpen ? 'Hide transcript' : 'Show transcript'}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                transcriptOpen
                  ? 'bg-white/15 text-white'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              <span className="hidden sm:inline">{studio.messages.length}</span>
            </button>

            <button
              type="button"
              onClick={studio.clearChat}
              aria-label="New chat"
              title="New chat (Zohar keeps your memories)"
              className="rounded-xl p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Settings (Gemini, Second AI, VRM, MCP)"
              className="rounded-xl p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Zohar Whisper Banner */}
      {studio.zoharWhisper && (
        <div className="pointer-events-none fixed top-24 right-4 left-4 z-20 flex justify-center">
          <div className="max-w-md rounded-full border border-sky-400/35 bg-sky-950/85 px-4 py-1.5 text-center text-xs text-sky-100 shadow-lg backdrop-blur-md">
            <span className="font-semibold text-sky-300">Zohar → Yuki:</span> {studio.zoharWhisper}
          </div>
        </div>
      )}

      {/* Dismissible Error Toast */}
      {studio.error && (
        <div className="pointer-events-auto fixed top-24 right-4 left-4 z-30 flex justify-center">
          <div
            role="alert"
            className="flex max-w-lg items-center gap-3 rounded-2xl border border-rose-400/35 bg-rose-950/90 px-4 py-2.5 text-xs text-rose-100 shadow-2xl backdrop-blur-md"
          >
            <span className="flex-1">{studio.error}</span>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="shrink-0 rounded-lg bg-white/15 px-2.5 py-1 font-semibold text-white hover:bg-white/25"
            >
              Settings
            </button>
            <button
              type="button"
              onClick={() => studio.setError(null)}
              aria-label="Dismiss error"
              className="text-rose-200 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Live Streaming Caption Bar */}
      {studio.liveCaption && (
        <div className="pointer-events-none fixed right-4 bottom-24 left-4 z-20 flex justify-center">
          <div className="max-w-xl rounded-2xl border border-white/15 bg-black/70 px-4 py-2 text-center text-sm text-white shadow-xl backdrop-blur-md">
            <span
              className={`mr-1.5 text-xs font-semibold ${
                studio.liveCaption.speaker === 'yuki' ? 'text-fuchsia-300' : 'text-indigo-300'
              }`}
            >
              {studio.liveCaption.speaker === 'yuki' ? 'Yuki:' : 'You:'}
            </span>
            {studio.liveCaption.text}
          </div>
        </div>
      )}

      {/* Collapsible Floating Transcript */}
      <TranscriptOverlay
        open={transcriptOpen}
        onClose={() => setTranscriptOpen(false)}
        messages={studio.messages}
        thinking={studio.thinking}
        onQuickPrompt={(text) => void studio.sendMessage(text)}
      />

      {/* Bottom Live Video, AI-to-AI & Chat Dock */}
      <LiveDock
        liveState={studio.liveState}
        visionSource={studio.visionSource}
        micOn={studio.micOn}
        aiDialogueActive={studio.aiDialogueActive}
        busy={studio.thinking !== null}
        onGoLive={() => void studio.startLive()}
        onEndLive={studio.stopLive}
        onToggleAiDialogue={handleToggleAiDialogue}
        onToggleCamera={() => void studio.toggleCamera()}
        onFlipCamera={() => void studio.flipCamera()}
        onToggleScreen={() => void studio.toggleScreen()}
        onToggleMic={() => void studio.toggleMic()}
        onSend={(text) => void studio.sendMessage(text)}
        onTyping={studio.noteActivity}
      />

      {/* Settings Drawer */}
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={studio.settings}
        onChange={studio.setSettings}
        memory={studio.memory}
        onMemoryChange={studio.setMemory}
        mcpStatus={studio.mcpStatus}
        onConnectMCP={studio.connectMCP}
        vrmName={studio.vrmName}
        onLoadVrm={studio.loadVrmFile}
        onClearVrm={studio.clearVrm}
        onNudgeTalkFirst={() => void studio.initiateConversation()}
        exportSoul={studio.exportSoul}
        importSoul={studio.importSoul}
      />
    </div>
  );
}
