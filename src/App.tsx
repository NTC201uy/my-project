import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CloudSun,
  Gamepad2,
  MessageSquare,
  Move3d,
  Orbit,
  RotateCcw,
  Settings,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import GameControlsHud from './components/GameControlsHud';
import GpuHud from './components/GpuHud';
import LiveDock from './components/LiveDock';
import SettingsDrawer from './components/SettingsDrawer';
import TranscriptOverlay from './components/TranscriptOverlay';
import { useStudio } from './state/useStudio';
import { WEATHER_META } from './world/AtmosphereSky';
import type {
  ControllableActor,
  GizmoMode,
  InteractionMode,
  SelectableId,
} from './world/gameControls';
import { INITIAL_GPU_METRICS, type GpuMetrics } from './world/gpuTelemetry';
import type { CustomPropItem } from './world/MovableProp';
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
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('studio');
  const [gpuMetrics, setGpuMetrics] = useState<GpuMetrics>(INITIAL_GPU_METRICS);

  const [interactionMode, setInteractionMode] = useState<InteractionMode>('play');
  const [activeActor, setActiveActor] = useState<ControllableActor>('yuki');
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('translate');
  const [selectedId, setSelectedId] = useState<SelectableId | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [customProps, setCustomProps] = useState<CustomPropItem[]>([]);

  const ue5VideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (ue5VideoRef.current) {
      ue5VideoRef.current.srcObject = studio.ue5Stream;
    }
  }, [studio.ue5Stream]);

  useEffect(() => {
    return () => {
      customProps.forEach((p) => URL.revokeObjectURL(p.url));
    };
  }, [customProps]);

  const isLive = studio.liveState === 'live';
  const ue5Active = studio.ue5State === 'streaming' && studio.ue5Stream !== null;

  function handleToggleAiDialogue() {
    if (!studio.aiDialogueActive) {
      setInteractionMode('orbit');
      setCameraPreset('dialogue');
      setTranscriptOpen(true);
    }
    void studio.startAiDialogue();
  }

  function handleAddGlbFile(file: File) {
    const id = `prop-${Date.now()}`;
    const url = URL.createObjectURL(file);
    const offset = customProps.length * 1.4;
    const item: CustomPropItem = {
      id,
      name: file.name,
      url,
      position: [offset - 0.5, 0, 2.2],
    };
    setCustomProps((prev) => [...prev, item]);
    setInteractionMode('move');
    setSelectedId(id);
  }

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#050611] text-slate-100 select-none">
      {/* Full-Viewport 3D Engine (or Cloud UE5 Pixel Streaming Video when connected!) */}
      <div
        aria-label="Yuki 3D Stage"
        data-testid="yuki-3d-stage"
        className="fixed inset-0 z-0"
      >
        {ue5Active ? (
          <video
            ref={ue5VideoRef}
            autoPlay
            playsInline
            className="h-full w-full object-cover"
          />
        ) : (
          <StageErrorBoundary>
            <Suspense
              fallback={
                <div className="flex h-full w-full items-center justify-center bg-[#050611] text-sm text-slate-400">
                  Loading Animate 3D Engine…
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
                visitorConnected={studio.visitorState.connected}
                visitorName={studio.visitorState.name}
                weather={studio.settings.weather}
                onToggleWeather={studio.cycleWeather}
                onTriggerAiTalk={handleToggleAiDialogue}
                cameraPreset={cameraPreset}
                interactionMode={interactionMode}
                activeActor={activeActor}
                gizmoMode={gizmoMode}
                selectedId={selectedId}
                onSelectId={setSelectedId}
                resetSignal={resetSignal}
                customProps={customProps}
                gpuMode={studio.settings.gpuMode}
                gpuMetrics={gpuMetrics}
                onGpuMetrics={setGpuMetrics}
                vrmUrl={studio.vrmUrl}
                getVocalAmplitude={studio.getVocalAmplitude}
              />
            </Suspense>
          </StageErrorBoundary>
        )}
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
                    ue5Active
                      ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/40'
                      : isLive
                        ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-400/40'
                        : studio.aiDialogueActive
                          ? 'bg-fuchsia-500/25 text-fuchsia-200 ring-1 ring-fuchsia-400/40'
                          : interactionMode === 'play'
                            ? 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/40'
                            : 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isLive
                        ? 'bg-rose-400 animate-pulse'
                        : studio.aiDialogueActive
                          ? 'bg-fuchsia-300 animate-pulse'
                          : 'bg-emerald-400'
                    }`}
                  />
                  {ue5Active
                    ? 'UE5 GPU'
                    : isLive
                      ? 'LIVE VISION'
                      : studio.aiDialogueActive
                        ? 'AI ↔ AI'
                        : interactionMode === 'play'
                          ? 'PLAY MODE'
                          : interactionMode === 'move'
                            ? 'MOVE 3D'
                            : 'ORBIT'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {studio.liveDetail ||
                  (studio.visitorState.connected
                    ? `Yuki, Zohar & ${studio.visitorState.name} (MCP)`
                    : interactionMode === 'play'
                      ? 'Walk, climb stairs, grab glowing orbs'
                      : interactionMode === 'move'
                        ? 'Tap any 3D model to drag, rotate, or scale'
                        : 'Yuki & Zohar · drag to orbit')}
              </p>
            </div>
          </div>

          {/* Interaction Mode Switcher (Play / Move 3D / Orbit) + Weather + Views */}
          {!ue5Active && (
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-[#0b0d1f]/75 p-1 backdrop-blur-xl">
                {(
                  [
                    { id: 'play', label: 'Play', icon: Gamepad2 },
                    { id: 'move', label: 'Move 3D', icon: Move3d },
                    { id: 'orbit', label: 'Orbit', icon: Orbit },
                  ] as Array<{ id: InteractionMode; label: string; icon: typeof Gamepad2 }>
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setInteractionMode(id);
                      if (id === 'move' && !selectedId) setSelectedId('yuki');
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      interactionMode === id
                        ? 'bg-gradient-to-r from-fuchsia-500/40 to-indigo-500/40 text-white ring-1 ring-fuchsia-400/50'
                        : 'text-slate-400 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={studio.cycleWeather}
                title="Cycle Weather & Skybox"
                className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#0b0d1f]/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 backdrop-blur-xl transition hover:border-sky-400/40 hover:text-white"
              >
                <CloudSun className="h-3.5 w-3.5 text-amber-300" />
                <span>{WEATHER_META[studio.settings.weather].label}</span>
              </button>

              {interactionMode !== 'play' && (
                <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0b0d1f]/70 p-1 backdrop-blur-xl">
                  {VIEW_PRESETS.map((view) => (
                    <button
                      key={view.id}
                      type="button"
                      onClick={() => setCameraPreset(view.id)}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        cameraPreset === view.id
                          ? 'bg-white/18 text-white'
                          : 'text-slate-400 hover:bg-white/8 hover:text-slate-200'
                      }`}
                    >
                      {view.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Controls: GPU Indicator + 3D Spatial Audio + Chat + Settings */}
        <div className="flex items-center gap-1.5">
          {!ue5Active && (
            <GpuHud
              metrics={gpuMetrics}
              mode={studio.settings.gpuMode}
              onModeChange={(gpuMode) => studio.setSettings({ ...studio.settings, gpuMode })}
            />
          )}

          <div className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-white/12 bg-[#0b0d1f]/75 p-1.5 shadow-xl backdrop-blur-xl">
            <button
              type="button"
              onClick={studio.toggleSpatialAudio}
              aria-label={studio.settings.spatialAudioOn ? 'Mute 3D audio' : 'Enable 3D spatial audio'}
              title={studio.settings.spatialAudioOn ? '3D Spatial Audio ON' : '3D Spatial Audio OFF'}
              className={`rounded-xl p-2 transition ${
                studio.settings.spatialAudioOn
                  ? 'bg-sky-500/25 text-sky-200'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {studio.settings.spatialAudioOn ? (
                <Volume2 className="h-4 w-4" />
              ) : (
                <VolumeX className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setTranscriptOpen((v) => !v)}
              aria-label={transcriptOpen ? 'Hide transcript' : 'Show transcript'}
              title={transcriptOpen ? 'Hide chat' : 'Show chat'}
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
              title="Settings (Gemini, External AI MCP Portal, UE5, VRM)"
              className="rounded-xl p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Play Mode Touch Joystick / Move 3D Gizmo Toolbar */}
      {!ue5Active && (
        <GameControlsHud
          mode={interactionMode}
          activeActor={activeActor}
          onSwitchActor={() => setActiveActor((prev) => (prev === 'yuki' ? 'zohar' : 'yuki'))}
          gizmoMode={gizmoMode}
          onGizmoModeChange={setGizmoMode}
          selectedId={selectedId}
          onSelectId={setSelectedId}
          customProps={customProps}
          onAddGlbFile={handleAddGlbFile}
          onResetLayout={() => setResetSignal((n) => n + 1)}
        />
      )}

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
        visitorName={studio.visitorState.name}
        onQuickPrompt={(text) => void studio.sendMessage(text)}
      />

      {/* Bottom Live Video, AI-to-AI, Reactive Stream & Chat Dock */}
      <LiveDock
        liveState={studio.liveState}
        visionSource={studio.visionSource}
        micOn={studio.micOn}
        aiDialogueActive={studio.aiDialogueActive}
        busy={studio.thinking !== null}
        onGoLive={() => void studio.startLive()}
        onEndLive={studio.stopLive}
        onToggleAiDialogue={handleToggleAiDialogue}
        onReactStream={() => {
          setTranscriptOpen(true);
          void studio.reactToLiveStream();
        }}
        onToggleCamera={() => void studio.toggleCamera()}
        onFlipCamera={() => void studio.flipCamera()}
        onToggleScreen={() => void studio.toggleScreen()}
        onToggleMic={() => void studio.toggleMic()}
        onSend={(text) => {
          setTranscriptOpen(true);
          void studio.sendMessage(text);
        }}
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
        visitorState={studio.visitorState}
        onConnectVisitor={studio.connectExternalVisitor}
        onDisconnectVisitor={studio.disconnectExternalVisitor}
        ue5State={studio.ue5State}
        ue5Detail={studio.ue5Detail}
        onConnectUe5={studio.connectUe5}
        onDisconnectUe5={studio.disconnectUe5}
        vrmName={studio.vrmName}
        onLoadVrm={studio.loadVrmFile}
        onClearVrm={studio.clearVrm}
        onNudgeTalkFirst={() => {
          setTranscriptOpen(true);
          void studio.initiateConversation();
        }}
        exportSoul={studio.exportSoul}
        importSoul={studio.importSoul}
      />
    </div>
  );
}
