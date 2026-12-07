import { useRef, useState, type ReactNode } from 'react';
import {
  Box,
  Cpu,
  Download,
  Globe,
  Plug,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DEFAULT_LIVE_MODEL, DEFAULT_TEXT_MODEL } from '../../shared/entities';
import type { MCPStatus } from '../mcp';
import type { VisitorConnection } from '../mcp/mcpVisitors';
import type { StudioSettings } from '../state/storage';
import type { AnimateSoulExport } from '../state/useStudio';
import type { Ue5StreamState } from '../streaming/ue5Bridge';

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  settings: StudioSettings;
  onChange: (next: StudioSettings) => void;
  memory: string[];
  onMemoryChange: (next: string[]) => void;
  mcpStatus: MCPStatus;
  onConnectMCP: (url?: string, token?: string) => Promise<MCPStatus>;
  visitorState: VisitorConnection;
  onConnectVisitor: (params?: { url?: string; token?: string; name?: string; tool?: string }) => Promise<VisitorConnection>;
  onDisconnectVisitor: () => void;
  ue5State: Ue5StreamState;
  ue5Detail: string;
  onConnectUe5: (url?: string) => void;
  onDisconnectUe5: () => void;
  vrmName: string | null;
  onLoadVrm: (file: File) => void;
  onClearVrm: () => void;
  onNudgeTalkFirst: () => void;
  exportSoul: () => AnimateSoulExport;
  importSoul: (data: unknown) => boolean;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="border-b border-white/10 px-5 py-4">
      <h3 className="text-sm font-semibold text-white">{title}</h3>
      {hint && <p className="mt-0.5 text-xs leading-relaxed text-slate-400">{hint}</p>}
      <div className="mt-3 space-y-2.5">{children}</div>
    </section>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${
          checked ? 'bg-fuchsia-500' : 'bg-white/15'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
            checked ? 'translate-x-5' : ''
          }`}
        />
      </button>
    </label>
  );
}

const inputCls =
  'w-full rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-fuchsia-400/50 focus:bg-white/10 focus:outline-none';

export default function SettingsDrawer(props: SettingsDrawerProps) {
  const {
    open,
    onClose,
    settings,
    onChange,
    memory,
    onMemoryChange,
    mcpStatus,
    onConnectMCP,
    visitorState,
    onConnectVisitor,
    onDisconnectVisitor,
    ue5State,
    ue5Detail,
    onConnectUe5,
    onDisconnectUe5,
    vrmName,
    onLoadVrm,
    onClearVrm,
    onNudgeTalkFirst,
    exportSoul,
    importSoul,
  } = props;

  const [connectingMcp, setConnectingMcp] = useState(false);
  const [connectingVisitor, setConnectingVisitor] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);
  const soulInputRef = useRef<HTMLInputElement | null>(null);
  const vrmInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const patch = (next: Partial<StudioSettings>) => onChange({ ...settings, ...next });

  async function handleMcpConnect() {
    setConnectingMcp(true);
    await onConnectMCP(settings.mcpUrl, settings.mcpToken);
    setConnectingMcp(false);
  }

  function handleExport() {
    const blob = new Blob([JSON.stringify(exportSoul(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `animate-yuki-zohar-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function handleImport(file: File) {
    try {
      const ok = importSoul(JSON.parse(await file.text()));
      setImportNote(ok ? 'Soul & memories restored.' : 'Not a valid Animate soul export.');
    } catch {
      setImportNote('Could not read that file.');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-white/10 bg-[#0b0d1f] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/10 bg-[#0b0d1f]/95 px-5 py-4 backdrop-blur-md">
          <h2 className="text-base font-semibold text-white">Studio Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <Section
          title="Gemini Live & Brain"
          hint="Paste your Gemini API key to unlock continuous Live Video + Native Voice + Zohar upgrades right from your browser. Stored only locally on this device."
        >
          <input
            type="password"
            className={inputCls}
            placeholder="Gemini API key (AIza...)"
            value={settings.geminiKey}
            onChange={(e) => patch({ geminiKey: e.target.value })}
            autoComplete="off"
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              className={inputCls}
              placeholder={`Live: ${DEFAULT_LIVE_MODEL}`}
              value={settings.liveModel}
              onChange={(e) => patch({ liveModel: e.target.value })}
            />
            <input
              type="text"
              className={inputCls}
              placeholder={`Text: ${DEFAULT_TEXT_MODEL}`}
              value={settings.textModel}
              onChange={(e) => patch({ textModel: e.target.value })}
            />
          </div>
          <label className="flex items-center justify-between text-xs text-slate-300">
            <span>Live video frame rate</span>
            <select
              value={settings.videoFps}
              onChange={(e) => patch({ videoFps: Number(e.target.value) })}
              className="rounded-lg border border-white/15 bg-[#121530] px-2.5 py-1 text-xs text-white"
            >
              <option value={1}>1 FPS (saver)</option>
              <option value={1.5}>1.5 FPS (balanced)</option>
              <option value={2}>2 FPS (fluid)</option>
            </select>
          </label>
        </Section>

        <Section
          title="Second AI Brain (Zohar — AI-to-AI)"
          hint="Optional: run Zohar on a different Gemini model OR any OpenAI-compatible API (OpenAI, OpenRouter, Groq, local Ollama/vLLM) so two genuinely different AIs talk to each other."
        >
          <input
            type="text"
            className={inputCls}
            placeholder="Zohar Gemini model (e.g. gemini-2.5-pro)"
            value={settings.zoharModel}
            onChange={(e) => patch({ zoharModel: e.target.value })}
          />
          <input
            type="url"
            className={inputCls}
            placeholder="Or OpenAI-compatible URL (e.g. https://openrouter.ai/api/v1/chat/completions)"
            value={settings.externalZohar?.endpointUrl ?? ''}
            onChange={(e) =>
              patch({
                externalZohar: { ...settings.externalZohar, endpointUrl: e.target.value },
              })
            }
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="password"
              className={inputCls}
              placeholder="Second AI API key"
              value={settings.externalZohar?.apiKey ?? ''}
              onChange={(e) =>
                patch({
                  externalZohar: { ...settings.externalZohar, apiKey: e.target.value },
                })
              }
              autoComplete="off"
            />
            <input
              type="text"
              className={inputCls}
              placeholder="Model (e.g. gpt-4o-mini)"
              value={settings.externalZohar?.model ?? ''}
              onChange={(e) =>
                patch({
                  externalZohar: { ...settings.externalZohar, model: e.target.value },
                })
              }
            />
          </div>
        </Section>

        <Section
          title="Yuki's 3D Avatar (.vrm)"
          hint="Load any VRoid / VRM 3D character file from your device. Yuki immediately steps into it with blinking and live audio lip sync."
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => vrmInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/15 px-3 py-2 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/25"
            >
              <Box className="h-3.5 w-3.5" />
              {vrmName ? 'Replace .vrm model' : 'Upload .vrm avatar'}
            </button>
            {vrmName && (
              <button
                type="button"
                onClick={onClearVrm}
                className="rounded-xl border border-white/12 px-3 py-2 text-xs text-slate-300 hover:bg-white/10"
              >
                Use default Yuki
              </button>
            )}
            <input
              ref={vrmInputRef}
              type="file"
              accept=".vrm"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onLoadVrm(file);
                e.target.value = '';
              }}
            />
          </div>
          {vrmName && <p className="text-xs text-emerald-300">Loaded VRM: {vrmName}</p>}
        </Section>

        <Section
          title="Autonomous Presence (Talk First)"
          hint="Yuki can initiate on her own when things go quiet, or react proactively during live video."
        >
          <Toggle
            label="Yuki can talk first"
            checked={settings.talkFirst}
            onChange={(v) => patch({ talkFirst: v })}
          />
          <Toggle
            label="Proactive live audio"
            checked={settings.proactiveAudio}
            onChange={(v) => patch({ proactiveAudio: v })}
          />
          <Toggle
            label="Reactive stream watch-party (auto-react to video)"
            checked={settings.streamAutoReact}
            onChange={(v) => patch({ streamAutoReact: v })}
          />
          <Toggle
            label="Browser voice when not Live"
            checked={settings.browserVoiceFallback}
            onChange={(v) => patch({ browserVoiceFallback: v })}
          />
          <div className="flex items-center justify-between gap-2 pt-1">
            <select
              value={settings.idleMinutes}
              onChange={(e) => patch({ idleMinutes: Number(e.target.value) })}
              className="rounded-lg border border-white/15 bg-[#121530] px-2.5 py-1.5 text-xs text-white"
            >
              {[1, 3, 5, 10, 20].map((m) => (
                <option key={m} value={m}>
                  Speak after ~{m} min quiet
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                onNudgeTalkFirst();
                onClose();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-fuchsia-400/35 bg-fuchsia-500/15 px-3 py-1.5 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/25"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Speak now
            </button>
          </div>
        </Section>

        <Section
          title="External AI MCP Portal (Cross-World AI-to-AI)"
          hint="Bring a completely separate AI born outside Animate into Yuki's 3D world through its MCP connector. Once connected, a glowing portal opens, its 3D avatar arrives, and Yuki talks with it via MCP tools/call—even reacting together to your live stream!"
        >
          <input
            type="text"
            className={inputCls}
            placeholder="Visitor AI Name (e.g. Nova / Claude Agent)"
            value={settings.visitorMcpName}
            onChange={(e) => patch({ visitorMcpName: e.target.value })}
          />
          <input
            type="url"
            className={inputCls}
            placeholder="External AI MCP URL (https://.../mcp)"
            value={settings.visitorMcpUrl}
            onChange={(e) => patch({ visitorMcpUrl: e.target.value })}
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="password"
              className={inputCls}
              placeholder="Bearer token (optional)"
              value={settings.visitorMcpToken}
              onChange={(e) => patch({ visitorMcpToken: e.target.value })}
              autoComplete="off"
            />
            <input
              type="text"
              className={inputCls}
              placeholder="Chat tool name (auto-detected)"
              value={settings.visitorMcpTool}
              onChange={(e) => patch({ visitorMcpTool: e.target.value })}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setConnectingVisitor(true);
                await onConnectVisitor({
                  url: settings.visitorMcpUrl,
                  token: settings.visitorMcpToken,
                  name: settings.visitorMcpName,
                  tool: settings.visitorMcpTool,
                });
                setConnectingVisitor(false);
              }}
              disabled={connectingVisitor}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/25 px-3.5 py-2 text-xs font-semibold text-emerald-100 ring-1 ring-emerald-400/40 hover:bg-emerald-500/35 disabled:opacity-50"
            >
              <Globe className="h-3.5 w-3.5" />
              {connectingVisitor ? 'Opening Portal…' : 'Open MCP Portal'}
            </button>
            {visitorState.connected && (
              <button
                type="button"
                onClick={onDisconnectVisitor}
                className="rounded-xl border border-white/12 px-3 py-2 text-xs text-slate-300 hover:bg-white/10"
              >
                Close Portal
              </button>
            )}
          </div>
          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              visitorState.connected
                ? 'border border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                : 'border border-white/10 bg-white/5 text-slate-400'
            }`}
          >
            {visitorState.statusMessage}
          </div>
        </Section>

        <Section
          title="UE5 Cloud GPU Pixel Streaming (PS5-Class Path)"
          hint="Connect Animate to a remote GPU server running Unreal Engine 5 Pixel Streaming (wss://...). Animate displays the WebRTC UE5 render full-screen while forwarding Yuki, Zohar & MCP events straight to UE5 Blueprints."
        >
          <input
            type="url"
            className={inputCls}
            placeholder="wss://your-ue5-gpu-server:8888"
            value={settings.ue5SignallingUrl}
            onChange={(e) => patch({ ue5SignallingUrl: e.target.value })}
          />
          <div className="flex items-center gap-2">
            {ue5State === 'streaming' || ue5State === 'connecting' ? (
              <button
                type="button"
                onClick={onDisconnectUe5}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500/25 px-3.5 py-2 text-xs font-semibold text-rose-100 ring-1 ring-rose-400/40 hover:bg-rose-500/35"
              >
                Disconnect UE5
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onConnectUe5(settings.ue5SignallingUrl)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500/25 px-3.5 py-2 text-xs font-semibold text-indigo-100 ring-1 ring-indigo-400/40 hover:bg-indigo-500/35"
              >
                <Cpu className="h-3.5 w-3.5" />
                Connect UE5 Stream
              </button>
            )}
          </div>
          {ue5Detail && (
            <p className={`text-xs ${ue5State === 'error' ? 'text-rose-300' : 'text-sky-300'}`}>
              {ue5Detail}
            </p>
          )}
        </Section>

        <Section
          title="Yuki's MCP Connector"
          hint="Paste Yuki's Streamable HTTP MCP URL. Once connected, Zohar automatically registers her MCP tools into Gemini Live so Yuki can actually execute them."
        >
          <input
            type="url"
            className={inputCls}
            placeholder="https://your-mcp-server.com/mcp"
            value={settings.mcpUrl}
            onChange={(e) => patch({ mcpUrl: e.target.value })}
          />
          <input
            type="password"
            className={inputCls}
            placeholder="Bearer token (optional)"
            value={settings.mcpToken}
            onChange={(e) => patch({ mcpToken: e.target.value })}
            autoComplete="off"
          />
          <button
            type="button"
            onClick={() => void handleMcpConnect()}
            disabled={connectingMcp}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500/25 px-3.5 py-2 text-xs font-semibold text-sky-100 ring-1 ring-sky-400/40 hover:bg-sky-500/35 disabled:opacity-50"
          >
            <Plug className="h-3.5 w-3.5" />
            {connectingMcp ? 'Connecting…' : 'Connect MCP'}
          </button>

          <div
            className={`rounded-xl px-3 py-2 text-xs ${
              mcpStatus.status === 'connected'
                ? 'border border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                : mcpStatus.status === 'error'
                  ? 'border border-rose-400/30 bg-rose-500/10 text-rose-200'
                  : 'border border-white/10 bg-white/5 text-slate-400'
            }`}
          >
            {mcpStatus.status === 'connected' ? (
              <>
                <p className="font-semibold">
                  Connected: {mcpStatus.serverName}
                  {mcpStatus.serverVersion ? ` v${mcpStatus.serverVersion}` : ''} ({mcpStatus.tools.length} tools
                  {mcpStatus.viaProxy ? ', via proxy' : ''})
                </p>
                {mcpStatus.tools.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 pl-3 text-[11px] text-emerald-100/90 list-disc">
                    {mcpStatus.tools.slice(0, 15).map((tool) => (
                      <li key={tool.name}>
                        <span className="font-mono">{tool.name}</span>
                        {tool.description ? ` — ${tool.description}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              mcpStatus.message
            )}
          </div>
        </Section>

        <Section
          title={`Zohar's Shared Memory (${memory.length})`}
          hint="Curated continuously by Zohar so Yuki keeps growing across sessions."
        >
          {memory.length === 0 ? (
            <p className="text-xs text-slate-500">No saved memories yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {memory.map((note, idx) => (
                <li
                  key={`${note}-${idx}`}
                  className="flex items-start justify-between gap-2 rounded-xl border border-sky-400/20 bg-sky-500/10 px-3 py-2 text-xs text-sky-100"
                >
                  <span>{note}</span>
                  <button
                    type="button"
                    aria-label="Forget memory"
                    onClick={() => onMemoryChange(memory.filter((_, j) => j !== idx))}
                    className="text-sky-300/60 hover:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {memory.length > 0 && (
            <button
              type="button"
              onClick={() => onMemoryChange([])}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-300 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear all memories
            </button>
          )}
        </Section>

        <Section
          title="Portable Soul File"
          hint="Export Yuki & Zohar's memories and history as JSON so they belong to you—never locked inside one app or browser."
        >
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <Download className="h-3.5 w-3.5" />
              Export Soul
            </button>
            <button
              type="button"
              onClick={() => soulInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <Upload className="h-3.5 w-3.5" />
              Import Soul
            </button>
            <input
              ref={soulInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImport(file);
                e.target.value = '';
              }}
            />
          </div>
          {importNote && <p className="text-xs text-emerald-300">{importNote}</p>}
        </Section>
      </aside>
    </div>
  );
}
