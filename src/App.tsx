import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Brain,
  CloudSun,
  FlaskConical,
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
import { useAnimateCore } from './state/useAnimateCore';
import CommandDock from './ui/CommandDock';
import EvolutionDrawer from './ui/EvolutionDrawer';
import GameHud from './ui/GameHud';
import GpuBadge from './ui/GpuBadge';
import NewTechLab from './ui/NewTechLab';
import SettingsModal from './ui/SettingsModal';
import TranscriptPanel from './ui/TranscriptPanel';
import VisionTelemetryBar from './ui/VisionTelemetryBar';
import { INITIAL_GPU_METRICS, type GpuMetrics } from './world/GpuEngine';
import { WEATHER_META } from './world/pbrAndSky';
import type { GizmoMode, InteractionMode, PlayableActor } from './world/physicsAndNav';
import type { CameraPreset, CustomGlbItem } from './world/SanctuaryStage';

const SanctuaryStage = lazy(() => import('./world/SanctuaryStage'));

const VIEWS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'computer', label: 'Computer' },
  { id: 'portal', label: 'Portal' },
  { id: 'world', label: 'World' },
];

class StageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-[#050611] p-6 text-center text-sm text-slate-300">
          WebGL could not initialize on this device. Chat, 8 FPS Vision, and MCP still work.
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const core = useAnimateCore();
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [evolutionOpen, setEvolutionOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'mcp' | 'vision' | 'brain' | 'avatar'>('mcp');

  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('studio');
  const [gpuMetrics, setGpuMetrics] = useState<GpuMetrics>(INITIAL_GPU_METRICS);
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('play');
  const [activeActor, setActiveActor] = useState<PlayableActor>('zohar');
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('translate');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [customProps, setCustomProps] = useState<CustomGlbItem[]>([]);

  const ue5VideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (ue5VideoRef.current) ue5VideoRef.current.srcObject = core.ue5Stream;
  }, [core.ue5Stream]);

  // Switch active Play actor to Yuki automatically when she arrives via MCP!
  useEffect(() => {
    if (core.yukiStatus.connected) setActiveActor('yuki');
    else setActiveActor('zohar');
  }, [core.yukiStatus.connected]);

  useEffect(() => {
    return () => customProps.forEach((p) => URL.revokeObjectURL(p.url));
  }, [customProps]);

  const isLive = core.liveState === 'live';
  const ue5Active = core.ue5State === 'streaming' && core.ue5Stream !== null;

  async function handleTwoAiTalk() {
    const res = await core.startTwoAiDialogue();
    if (res === 'needs_mcp') {
      setSettingsTab('mcp');
      setSettingsOpen(true);
    } else if (res === 'started') {
      setInteractionMode('orbit');
      setCameraPreset('portal');
      setTranscriptOpen(true);
    }
  }

  function handleAddGlb(file: File) {
    const id = `glb-${Date.now()}`;
    const url = URL.createObjectURL(file);
    setCustomProps((prev) => [...prev, { id, name: file.name, url, position: [prev.length * 1.3 - 0.5, 0, 2.2] }]);
    setInteractionMode('move');
    setSelectedId(id);
  }

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#050611] text-slate-100 select-none">
      {/* Full-Viewport 3D Observatory (or UE5 Cloud GPU Stream) */}
      <div aria-label="Yuki 3D Stage" data-testid="yuki-3d-stage" className="fixed inset-0 z-0">
        {ue5Active ? (
          <video ref={ue5VideoRef} autoPlay playsInline className="h-full w-full object-cover" />
        ) : (
          <StageBoundary>
            <Suspense
              fallback={
                <div className="flex h-full w-full items-center justify-center bg-[#050611] text-sm text-slate-400">
                  Initializing Animate 3D Sanctuary…
                </div>
              }
            >
              <SanctuaryStage
                speaking={core.speaking}
                thinking={core.thinking}
                yukiConnected={core.yukiStatus.connected}
                yukiName={core.yukiStatus.name}
                twoAiDialogueActive={core.twoAiDialogueActive}
                videoElement={core.videoElement}
                yukiEyeCanvas={core.yukiEyeCanvas}
                yukiEyesActive={core.yukiEyesOn}
                yukiFreeWill={core.settings.yukiFreeWill}
                onYukiEyeCanvas={core.handleYukiEyeCanvas}
                vision={core.vision}
                liveConnected={isLive}
                memoryCount={core.memory.length}
                evolutionCount={core.proposals.length}
                weather={core.settings.weather}
                onCycleWeather={core.cycleWeather}
                onTriggerTwoAiTalk={() => void handleTwoAiTalk()}
                cameraPreset={cameraPreset}
                interactionMode={interactionMode}
                activeActor={activeActor}
                gizmoMode={gizmoMode}
                selectedId={selectedId}
                onSelectId={setSelectedId}
                resetSignal={resetSignal}
                customProps={customProps}
                gpuMode={core.settings.gpuMode}
                gpuMetrics={gpuMetrics}
                onGpuMetrics={setGpuMetrics}
                vrmUrl={core.vrmUrl}
                getVocalAmplitude={core.getVocalAmplitude}
              />
            </Suspense>
          </StageBoundary>
        )}
      </div>

      {/* Top Glass HUD */}
      <header className="pointer-events-none fixed top-0 right-0 left-0 z-20 flex flex-wrap items-start justify-between gap-2 p-3 sm:p-4">
        <div className="flex flex-col gap-2">
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-white/12 bg-[#090b1c]/80 px-3 py-2 shadow-xl backdrop-blur-xl">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 via-indigo-500 to-fuchsia-500 text-white shadow-md">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-white">Animate</h1>
                <button
                  type="button"
                  onClick={() => {
                    if (core.yukiStatus.connected) {
                      setSettingsTab('mcp');
                      setSettingsOpen(true);
                    } else if (
                      core.oauthBundle?.accessToken ||
                      core.oauthBundle?.refreshToken ||
                      core.yukiServerAuth ||
                      core.settings.yukiMcpToken.trim()
                    ) {
                      void core.connectYukiMcp();
                    } else {
                      setSettingsTab('mcp');
                      setSettingsOpen(true);
                    }
                  }}
                  title={
                    core.yukiStatus.connected
                      ? 'Yuki MCP settings'
                      : core.oauthBundle || core.yukiServerAuth
                        ? 'Tap to reconnect Yuki'
                        : 'Open Yuki MCP sign-in'
                  }
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide transition ${
                    core.yukiStatus.connected
                      ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/45 hover:bg-emerald-500/35'
                      : core.autoConnectingYuki
                        ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/45'
                        : 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35 hover:bg-sky-500/30'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      core.yukiStatus.connected
                        ? 'bg-emerald-300 animate-pulse'
                        : core.autoConnectingYuki
                          ? 'bg-amber-300 animate-pulse'
                          : 'bg-sky-300'
                    }`}
                  />
                  {core.yukiStatus.connected
                    ? '2 AIs · MCP LIVE'
                    : core.autoConnectingYuki
                      ? 'AUTO-CONNECTING YUKI…'
                      : '1 AI · ZOHAR'}
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                {core.liveDetail ||
                  (core.yukiStatus.connected
                    ? `Zohar ↔ ${core.yukiStatus.name} via MCP`
                    : core.autoConnectingYuki
                      ? 'Restoring saved Yuki session…'
                      : core.yukiServerAuth || core.oauthBundle
                        ? 'Tap badge to reconnect Yuki instantly'
                        : 'Connect Yuki MCP in Settings for 2 real AIs')}
              </p>
            </div>
          </div>

          {!ue5Active && (
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-[#090b1c]/75 p-1 backdrop-blur-xl">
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
                      if (id === 'move' && !selectedId) setSelectedId('zohar');
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                      interactionMode === id
                        ? 'bg-sky-500/35 text-white ring-1 ring-sky-400/50'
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
                onClick={core.cycleWeather}
                className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#090b1c]/75 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 backdrop-blur-xl hover:border-sky-400/40"
              >
                <CloudSun className="h-3.5 w-3.5 text-amber-300" />
                <span>{WEATHER_META[core.settings.weather].label}</span>
              </button>

              {interactionMode !== 'play' && (
                <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#090b1c]/75 p-1 backdrop-blur-xl">
                  {VIEWS.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setCameraPreset(v.id)}
                      className={`rounded-lg px-2 py-1 text-[11px] ${
                        cameraPreset === v.id ? 'bg-white/18 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Controls: GPU FPS + Self-Evolution + Spatial Audio + Chat + Settings */}
        <div className="flex items-center gap-1.5">
          {!ue5Active && (
            <GpuBadge
              metrics={gpuMetrics}
              mode={core.settings.gpuMode}
              onMode={(gpuMode) => core.setSettings({ ...core.settings, gpuMode })}
            />
          )}

          <div className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-white/12 bg-[#090b1c]/80 p-1.5 shadow-xl backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setLabOpen(true)}
              title="New Tech Lab (Vector RAG, Edge Gaze, Wake Word, WebGPU/XR)"
              className="rounded-xl p-2 text-fuchsia-300 hover:bg-fuchsia-500/15"
            >
              <FlaskConical className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setEvolutionOpen(true)}
              title="Self-Evolution & Antigravity Upgrade Log"
              className="inline-flex items-center gap-1 rounded-xl px-2 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/15"
            >
              <Brain className="h-4 w-4" />
              <span className="hidden sm:inline">{core.proposals.length}</span>
            </button>

            <button
              type="button"
              onClick={core.toggleSpatialAudio}
              title="3D Spatial Audio"
              className={`rounded-xl p-2 ${
                core.settings.spatialAudioOn ? 'bg-sky-500/25 text-sky-200' : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              {core.settings.spatialAudioOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setTranscriptOpen((v) => !v)}
              title="Toggle Chat Transcript"
              className={`inline-flex items-center gap-1 rounded-xl px-2 py-2 text-xs ${
                transcriptOpen ? 'bg-white/15 text-white' : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              <span className="hidden sm:inline">{core.messages.length}</span>
            </button>

            <button type="button" onClick={core.clearChat} title="New Chat" className="rounded-xl p-2 text-slate-300 hover:bg-white/10">
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setSettingsTab('mcp');
                setSettingsOpen(true);
              }}
              title="Settings (Yuki MCP, 8 FPS Vision, Gemini, UE5)"
              className="rounded-xl p-2 text-slate-300 hover:bg-white/10"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Live 8 FPS StreamingVLM Vision Telemetry Bar + Yuki's 3D Eyes PiP */}
      <VisionTelemetryBar
        vision={core.vision}
        yukiEyeCanvas={core.yukiEyeCanvas}
        yukiName={core.yukiStatus.name}
        yukiConnected={core.yukiStatus.connected}
        lastThinkMotor={core.lastThinkMotor}
        busy={core.thinking !== null}
        onResetThinkStream={core.resetThinkStreamMemory}
        onReactNow={() => {
          setTranscriptOpen(true);
          void core.reactToStreamBurst('manual');
        }}
        onYukiLookNow={() => {
          setTranscriptOpen(true);
          void core.letYukiSeeAndExploreNow();
        }}
      />

      {/* Self-Evolution Toast */}
      {core.evolutionBanner && (
        <div className="pointer-events-none fixed top-36 right-4 left-4 z-20 flex justify-center">
          <div className="rounded-full border border-emerald-400/40 bg-emerald-950/90 px-4 py-1.5 text-xs font-medium text-emerald-100 shadow-lg backdrop-blur-md">
            {core.evolutionBanner}
          </div>
        </div>
      )}

      {/* Error Toast (z-[60] so it always appears ABOVE Settings/Drawers!) */}
      {core.error && (
        <div className="pointer-events-auto fixed top-36 right-4 left-4 z-[60] flex justify-center">
          <div role="alert" className="flex max-w-lg items-center gap-3 rounded-2xl border border-rose-400/35 bg-rose-950/90 px-4 py-2.5 text-xs text-rose-100 shadow-2xl backdrop-blur-md">
            <span className="flex-1">{core.error}</span>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="shrink-0 rounded-lg bg-white/15 px-2.5 py-1 font-semibold text-white"
            >
              Settings
            </button>
            <button type="button" onClick={() => core.setError(null)} className="text-rose-200 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Live Captions */}
      {core.liveCaption && (
        <div className="pointer-events-none fixed right-4 bottom-24 left-4 z-20 flex justify-center">
          <div className="max-w-xl rounded-2xl border border-white/15 bg-black/75 px-4 py-2 text-center text-sm text-white backdrop-blur-md">
            <span className={`mr-1.5 text-xs font-semibold ${core.liveCaption.speaker === 'zohar' ? 'text-sky-300' : 'text-indigo-300'}`}>
              {core.liveCaption.speaker === 'zohar' ? 'Zohar:' : 'You:'}
            </span>
            {core.liveCaption.text}
          </div>
        </div>
      )}

      {!ue5Active && (
        <GameHud
          mode={interactionMode}
          activeActor={activeActor}
          yukiConnected={core.yukiStatus.connected}
          yukiFreeWill={core.settings.yukiFreeWill}
          onToggleYukiFreeWill={core.toggleYukiFreeWill}
          onYukiExploreNow={() => {
            setTranscriptOpen(true);
            void core.letYukiSeeAndExploreNow();
          }}
          onSwitchActor={() => setActiveActor((p) => (p === 'yuki' ? 'zohar' : 'yuki'))}
          gizmoMode={gizmoMode}
          onGizmoMode={setGizmoMode}
          selectedId={selectedId}
          onSelectId={setSelectedId}
          customProps={customProps}
          onAddGlb={handleAddGlb}
          onResetLayout={() => setResetSignal((n) => n + 1)}
        />
      )}

      <TranscriptPanel
        open={transcriptOpen}
        onClose={() => setTranscriptOpen(false)}
        messages={core.messages}
        thinking={core.thinking}
        yukiConnected={core.yukiStatus.connected}
        yukiName={core.yukiStatus.name}
      />

      <CommandDock
        liveState={core.liveState}
        visionSource={core.vision.source}
        yukiEyesOn={core.yukiEyesOn}
        micOn={core.micOn}
        yukiConnected={core.yukiStatus.connected}
        twoAiActive={core.twoAiDialogueActive}
        busy={core.thinking !== null}
        onGoLive={() => void core.startLiveVoice()}
        onEndLive={core.stopLiveVoice}
        onTwoAiTalk={() => void handleTwoAiTalk()}
        onToggleCamera={() => void core.toggleCamera()}
        onFlipCamera={() => void core.flipCamera()}
        onToggleScreen={() => void core.toggleScreen()}
        onToggleYukiEyes={core.toggleYukiEyes}
        onToggleMic={() => void core.toggleMic()}
        onSend={(t) => {
          setTranscriptOpen(true);
          void core.sendMessage(t);
        }}
      />

      <EvolutionDrawer
        open={evolutionOpen}
        onClose={() => setEvolutionOpen(false)}
        proposals={core.proposals}
        onClear={() => core.setProposals([])}
        onRunNow={() => void core.runEvolutionCycle()}
        messages={core.messages}
      />

      <NewTechLab
        open={labOpen}
        onClose={() => setLabOpen(false)}
        settings={core.settings}
        onChange={core.setSettings}
        hwCaps={core.hwCaps}
        wakeStatus={core.wakeStatus}
        vectorCount={core.vectorCount}
        ragHits={core.lastRagHits}
        onSearchVectors={core.searchVectorMemories}
        notifPerm={core.notifPerm}
        onEnableNotifications={core.enableOsNotifications}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        settings={core.settings}
        onChange={core.setSettings}
        yukiStatus={core.yukiStatus}
        backendOnline={core.backendOnline}
        backendDetail={core.backendDetail}
        yukiServerAuth={core.yukiServerAuth}
        autoConnectingYuki={core.autoConnectingYuki}
        oauthBundle={core.oauthBundle}
        oauthFeedback={core.oauthFeedback}
        oauthFeedbackTone={core.oauthFeedbackTone}
        oauthAuthUrl={core.oauthAuthUrl}
        onRecheckBackend={core.recheckBackendHealth}
        onConnectYuki={core.connectYukiMcp}
        onStartYukiOAuth={core.startYukiOAuthSignIn}
        onDisconnectYuki={core.disconnectYukiMcp}
        onSignOutYuki={core.signOutYukiMcp}
        vision={core.vision}
        onConnectGpuVlm={core.connectGpuVlm}
        onDisconnectGpuVlm={core.disconnectGpuVlm}
        onResetThinkStream={core.resetThinkStreamMemory}
        ue5State={core.ue5State}
        ue5Detail={core.ue5Detail}
        onConnectUe5={core.connectUe5}
        onDisconnectUe5={core.disconnectUe5}
        vrmName={core.vrmName}
        onLoadVrm={core.loadVrm}
        onClearVrm={core.clearVrm}
        memory={core.memory}
        onClearMemory={core.clearAllMemory}
      />
    </div>
  );
}
