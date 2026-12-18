import { useEffect, useRef, useState } from 'react';
import { Activity, Box, Check, Copy, Cpu, ExternalLink, Globe, KeyRound, LogOut, Plug, Trash2, X } from 'lucide-react';
import { DEFAULT_LIVE_MODEL, DEFAULT_TEXT_MODEL } from '../../shared/zoharPersona';
import type { YukiMcpStatus } from '../mcp';
import {
  ANIMATES_COMPANIONS,
  buildVercelEnvSnippet,
  DEFAULT_VERCEL_BACKEND_URL,
  normalizeBackendUrl,
  type OAuthTokenBundle,
} from '../mcp/mcpOAuth';
import type { AnimateSettings } from '../state/useAnimateCore';
import type { Ue5StreamState } from '../streaming/ue5Bridge';
import { VLM_PRESETS, type VisionTelemetry, type VlmBackendMode } from '../vision/streamingVlmEngine';

type TabId = 'mcp' | 'vision' | 'brain' | 'avatar';

const inputCls =
  'w-full rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-sky-400/50 focus:bg-white/10 focus:outline-none';

export default function SettingsModal({
  open,
  initialTab = 'mcp',
  onClose,
  settings,
  onChange,
  yukiStatus,
  backendOnline,
  backendDetail,
  yukiServerAuth,
  autoConnectingYuki,
  oauthBundle,
  oauthFeedback,
  oauthFeedbackTone = 'info',
  oauthAuthUrl,
  onRecheckBackend,
  onConnectYuki,
  onStartYukiOAuth,
  onDisconnectYuki,
  onSignOutYuki,
  vision,
  onConnectGpuVlm,
  onDisconnectGpuVlm,
  onResetThinkStream,
  ue5State,
  ue5Detail,
  onConnectUe5,
  onDisconnectUe5,
  vrmName,
  onLoadVrm,
  onClearVrm,
  memory,
  onClearMemory,
}: {
  open: boolean;
  initialTab?: TabId;
  onClose: () => void;
  settings: AnimateSettings;
  onChange: (next: AnimateSettings) => void;
  yukiStatus: YukiMcpStatus;
  backendOnline: boolean | null;
  backendDetail?: string | null;
  yukiServerAuth: boolean;
  autoConnectingYuki: boolean;
  oauthBundle: OAuthTokenBundle | null;
  oauthFeedback: string | null;
  oauthFeedbackTone?: 'info' | 'error';
  oauthAuthUrl: string | null;
  onRecheckBackend?: () => Promise<boolean>;
  onConnectYuki: () => Promise<YukiMcpStatus>;
  onStartYukiOAuth: () => Promise<void>;
  onDisconnectYuki: () => void;
  onSignOutYuki: () => void;
  vision: VisionTelemetry;
  onConnectGpuVlm: (url?: string) => void;
  onDisconnectGpuVlm: () => void;
  onResetThinkStream?: () => void;
  ue5State: Ue5StreamState;
  ue5Detail: string;
  onConnectUe5: (url?: string) => void;
  onDisconnectUe5: () => void;
  vrmName: string | null;
  onLoadVrm: (f: File) => void;
  onClearVrm: () => void;
  memory: string[];
  onClearMemory: () => void;
}) {
  const [tab, setTab] = useState<TabId>(initialTab);
  const [connecting, setConnecting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [checkingBackend, setCheckingBackend] = useState(false);
  const [copiedVercelEnv, setCopiedVercelEnv] = useState(false);
  const vrmRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

  const patch = (next: Partial<AnimateSettings>) => onChange({ ...settings, ...next });

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#090b1c] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <h2 className="text-base font-semibold text-white">Animate Control Center</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Clean 4-Tab Bar */}
        <div className="grid grid-cols-4 gap-1 border-b border-white/10 p-2 text-xs">
          {(
            [
              { id: 'mcp', label: 'Yuki MCP', icon: Globe },
              { id: 'vision', label: '8 FPS VLM', icon: Activity },
              { id: 'brain', label: 'AI & UE5', icon: Cpu },
              { id: 'avatar', label: 'Avatar', icon: Box },
            ] as Array<{ id: TabId; label: string; icon: typeof Globe }>
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex flex-col items-center gap-1 rounded-xl py-2 font-medium transition ${
                tab === id
                  ? 'bg-sky-500/25 text-white ring-1 ring-sky-400/50'
                  : 'text-slate-400 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {tab === 'mcp' && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-white">Yuki&apos;s External MCP Connector (AI #2)</h3>
              <p className="leading-relaxed text-slate-400">
                Pre-wired to <code className="text-emerald-300">https://mcp.animates.ai/mcp/yuki</code> (OAuth 2.1 + PKCE · scopes: <code className="text-slate-300">mcp:connect:yuki mcp:ask mcp:say mcp:events</code>). Sign in with Animates.ai to summon Yuki into Zohar&apos;s world as a real second AI!
              </p>

              {/* Quick Animates.ai MCP Companion Presets */}
              <div className="flex flex-wrap gap-1.5">
                {ANIMATES_COMPANIONS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => patch({ yukiMcpName: c.name, yukiMcpUrl: c.url })}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      settings.yukiMcpUrl === c.url
                        ? 'bg-emerald-500/30 text-emerald-100 ring-1 ring-emerald-400/60'
                        : 'bg-white/6 text-slate-300 hover:bg-white/12'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>

              {/* Backend Bridge & Persistent Auto-Login Status */}
              <div
                className={`rounded-xl border p-3 text-[11px] ${
                  backendOnline
                    ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                    : backendOnline === null
                      ? 'border-sky-400/30 bg-sky-500/10 text-sky-100'
                      : 'border-amber-400/35 bg-amber-500/10 text-amber-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span>
                    {backendOnline
                      ? yukiServerAuth
                        ? '● Vercel Auto-Login Active — Zero Sign-In Needed'
                        : '● Backend Bridge Online — Sign-In Ready'
                      : backendOnline === null
                        ? '◌ Checking Backend Bridge…'
                        : '○ Static Preview Mode — Link Your Vercel Backend Once'}
                  </span>
                </div>
                {backendOnline && (
                  <p className="mt-1 text-emerald-100/85">
                    {yukiServerAuth
                      ? 'Your Vercel server holds Yuki credentials — every device and browser auto-connects automatically!'
                      : oauthBundle?.refreshToken
                        ? 'Saved OAuth session + refresh token active — Animate silently refreshes and auto-connects Yuki on every visit.'
                        : oauthBundle?.accessToken
                          ? 'Saved OAuth session active — Animate auto-connects Yuki on startup.'
                          : `Connected to ${normalizeBackendUrl(settings.backendUrl) || (typeof window !== 'undefined' ? window.location.origin : DEFAULT_VERCEL_BACKEND_URL)}.`}
                  </p>
                )}
                {backendOnline === false && (
                  <div className="mt-1.5 space-y-2 text-amber-100/90">
                    {backendDetail && (
                      <p className="rounded-lg border border-amber-300/25 bg-black/25 px-2.5 py-1.5 font-mono text-[10px] text-amber-100">
                        {backendDetail}
                      </p>
                    )}
                    <p>
                      <code className="text-white">mcp.animates.ai</code> blocks direct browser CORS, so Sign-In needs our included <code className="text-white">/api/mcp-oauth</code> backend (free 30-sec Vercel deploy or local <code className="text-white">npm run dev</code>). Paste your Vercel URL below once and it stays saved permanently.
                    </p>
                    <a
                      href="https://vercel.com/new/import?s=https://github.com/NTC201uy/my-project"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 font-semibold text-slate-950 hover:bg-slate-200"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Connect Repo on Vercel (Free)
                    </a>
                  </div>
                )}
              </div>

              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-slate-200">
                <div>
                  <span className="font-medium text-white">Auto-connect Yuki on startup</span>
                  <p className="text-[10px] text-slate-400">
                    Automatically restores &amp; silently refreshes your session on load and phone wake
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoConnectYuki}
                  onChange={(e) => patch({ autoConnectYuki: e.target.checked })}
                  className="h-4 w-4 accent-emerald-400"
                />
              </label>

              <button
                type="button"
                disabled={signingIn}
                onClick={async () => {
                  setSigningIn(true);
                  await onStartYukiOAuth();
                  setSigningIn(false);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2.5 text-xs font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 hover:from-emerald-400 hover:to-teal-400 disabled:opacity-60"
              >
                <KeyRound className="h-4 w-4" />
                {signingIn
                  ? 'Opening Animates.ai Sign-In…'
                  : oauthBundle?.accessToken
                    ? 'Re-authenticate with Animates.ai (Switch Account)'
                    : 'Sign in Once with Animates.ai (Stays Signed In)'}
              </button>

              {oauthFeedback && (
                <div
                  className={`space-y-2 rounded-xl border p-3 text-[11px] ${
                    oauthFeedbackTone === 'error'
                      ? 'border-rose-400/35 bg-rose-950/70 text-rose-100'
                      : 'border-emerald-400/35 bg-emerald-950/50 text-emerald-100'
                  }`}
                >
                  <p>{oauthFeedback}</p>
                  {oauthAuthUrl && (
                    <a
                      href={oauthAuthUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-400 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-300"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Continue to Animates.ai Login
                    </a>
                  )}
                </div>
              )}

              {/* Live Yuki MCP Connection Status (visible immediately without scrolling on mobile) */}
              <div
                className={`rounded-xl p-3 ${
                  yukiStatus.connected
                    ? 'border border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                    : 'border border-white/10 bg-white/5 text-slate-300'
                }`}
              >
                <p className="font-semibold">{yukiStatus.message}</p>
                {yukiStatus.tools.length > 0 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px]">
                    {yukiStatus.tools.slice(0, 15).map((t) => (
                      <li key={t.name}>
                        <span className="font-mono">{t.name}</span>
                        {t.description ? ` — ${t.description}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {oauthBundle?.accessToken && (
                <div className="space-y-2 rounded-xl border border-sky-400/25 bg-sky-500/10 p-3 text-[11px] text-sky-100">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">Vercel Permanent Auto-Login (All Devices)</span>
                    <button
                      type="button"
                      onClick={() => {
                        const snippet = buildVercelEnvSnippet(
                          oauthBundle,
                          settings.yukiMcpUrl,
                          settings.yukiMcpName,
                        );
                        void navigator.clipboard?.writeText(snippet).then(() => {
                          setCopiedVercelEnv(true);
                          window.setTimeout(() => setCopiedVercelEnv(false), 3000);
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-400 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-sky-300"
                    >
                      {copiedVercelEnv ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedVercelEnv ? 'Copied!' : 'Copy Vercel Env Vars'}
                    </button>
                  </div>
                  <p className="text-sky-100/80">
                    Optional: Paste these into Vercel → Project Settings → Environment Variables once so even brand-new phones/browsers auto-connect to Yuki with zero sign-ins.
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    className={inputCls}
                    placeholder="Your Vercel Backend URL (e.g. https://my-project.vercel.app)"
                    value={settings.backendUrl}
                    onChange={(e) => patch({ backendUrl: e.target.value })}
                    onBlur={() => {
                      const clean = normalizeBackendUrl(settings.backendUrl);
                      if (clean && clean !== settings.backendUrl) patch({ backendUrl: clean });
                    }}
                  />
                  {onRecheckBackend && (
                    <button
                      type="button"
                      disabled={checkingBackend}
                      onClick={async () => {
                        setCheckingBackend(true);
                        const clean = normalizeBackendUrl(settings.backendUrl);
                        if (clean && clean !== settings.backendUrl) patch({ backendUrl: clean });
                        await onRecheckBackend();
                        setCheckingBackend(false);
                      }}
                      className="shrink-0 rounded-xl border border-white/15 bg-white/8 px-3 py-2 text-[11px] font-semibold text-white hover:bg-white/15 disabled:opacity-50"
                    >
                      {checkingBackend ? 'Testing…' : 'Test'}
                    </button>
                  )}
                </div>
                {(settings.backendUrl.trim() || DEFAULT_VERCEL_BACKEND_URL) && (
                  <a
                    href={normalizeBackendUrl(settings.backendUrl) || DEFAULT_VERCEL_BACKEND_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200"
                  >
                    <ExternalLink className="h-3 w-3" />
                    {settings.backendUrl.trim()
                      ? 'Open My Vercel App Directly (Saved Permanently)'
                      : `Open Live Vercel Backend (${DEFAULT_VERCEL_BACKEND_URL})`}
                  </a>
                )}
              </div>

              <input
                type="url"
                className={inputCls}
                placeholder="https://mcp.animates.ai/mcp/yuki"
                value={settings.yukiMcpUrl}
                onChange={(e) => patch({ yukiMcpUrl: e.target.value })}
              />
              <input
                type="password"
                className={inputCls}
                placeholder="Optional: manual Bearer token override"
                value={settings.yukiMcpToken}
                onChange={(e) => patch({ yukiMcpToken: e.target.value })}
                autoComplete="off"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  className={inputCls}
                  placeholder="Name (Yuki)"
                  value={settings.yukiMcpName}
                  onChange={(e) => patch({ yukiMcpName: e.target.value })}
                />
                <input
                  type="text"
                  className={inputCls}
                  placeholder="Tool (auto-detect)"
                  value={settings.yukiMcpTool}
                  onChange={(e) => patch({ yukiMcpTool: e.target.value })}
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={connecting || autoConnectingYuki}
                  onClick={async () => {
                    setConnecting(true);
                    await onConnectYuki();
                    setConnecting(false);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white/12 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-50"
                >
                  <Plug className="h-3.5 w-3.5" />
                  {connecting || autoConnectingYuki ? 'Connecting…' : 'Connect MCP'}
                </button>
                {yukiStatus.connected && (
                  <button
                    type="button"
                    onClick={onDisconnectYuki}
                    className="rounded-xl border border-white/15 px-3 py-2 text-slate-300 hover:bg-white/10"
                  >
                    Disconnect
                  </button>
                )}
                {(oauthBundle?.accessToken || settings.yukiMcpToken.trim()) && (
                  <button
                    type="button"
                    onClick={onSignOutYuki}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-400/30 px-3 py-2 text-rose-200 hover:bg-rose-500/15"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign Out
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'vision' && (
            <div className="space-y-4">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">ThinkStream + 8 FPS Streaming VLM</h3>
                  <span className="rounded-full bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-semibold text-fuchsia-200 ring-1 ring-fuchsia-400/40">
                    ECCV2026 Repo Integrated
                  </span>
                </div>
                <p className="leading-relaxed text-slate-400">
                  Powered by the bundled <code className="text-fuchsia-300">ThinkStream</code> repo (<strong className="text-slate-200">Watch-Think-Speak</strong> + <strong className="text-slate-200">RCSM</strong> compressed thought memory &amp; sliding KV eviction). Streams live Camera, Screen Share, or Yuki&apos;s 3D First-Person Eyes!
                </p>

                <div className="flex flex-wrap gap-1.5">
                  {VLM_PRESETS.map((p) => {
                    const selected =
                      (p.id === 'thinkstream_gpu' && settings.vlmBackendMode === 'gpu_ws') ||
                      (p.mode === 'gemini_stream' && settings.vlmBackendMode !== 'openai_stream' && settings.vlmBackendMode !== 'gpu_ws' && !settings.vlmEndpointUrl) ||
                      (p.id !== 'thinkstream_gpu' && Boolean(p.endpoint) && settings.vlmEndpointUrl === p.endpoint);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          patch({
                            vlmBackendMode: p.mode,
                            vlmEndpointUrl: p.endpoint,
                            vlmModel: p.model,
                            ...(p.wsUrl ? { gpuVlmUrl: p.wsUrl } : {}),
                            ...(p.id === 'thinkstream_gpu' ? { thinkStreamMode: true } : {}),
                          })
                        }
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                          selected
                            ? p.id === 'thinkstream_gpu'
                              ? 'bg-fuchsia-500/30 text-fuchsia-100 ring-1 ring-fuchsia-400/60'
                              : 'bg-sky-500/30 text-sky-100 ring-1 ring-sky-400/60'
                            : 'bg-white/6 text-slate-300 hover:bg-white/12'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>

                <label className="flex items-center justify-between text-slate-200">
                  <span>ThinkStream Watch-Think-Speak + RCSM</span>
                  <input
                    type="checkbox"
                    checked={settings.thinkStreamMode}
                    onChange={(e) => patch({ thinkStreamMode: e.target.checked })}
                    className="h-4 w-4 accent-fuchsia-400"
                  />
                </label>

                {settings.thinkStreamMode && (
                  <label className="flex items-center justify-between text-slate-200">
                    <span>Think Token Budget (per chunk)</span>
                    <select
                      value={settings.thinkStreamMaxTokens}
                      onChange={(e) => patch({ thinkStreamMaxTokens: Number(e.target.value) })}
                      className="rounded-lg border border-white/15 bg-[#121633] px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value={16}>16 tokens (Ultra-Low Latency)</option>
                      <option value={24}>24 tokens (ThinkStream Default)</option>
                      <option value={48}>48 tokens (Deep Reasoning)</option>
                    </select>
                  </label>
                )}

                <label className="flex items-center justify-between text-slate-200">
                  <span>Streaming VLM Backend</span>
                  <select
                    value={settings.vlmBackendMode}
                    onChange={(e) => patch({ vlmBackendMode: e.target.value as VlmBackendMode })}
                    className="rounded-lg border border-white/15 bg-[#121633] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="auto">Auto (OpenAI VLM if URL set, else Gemini)</option>
                    <option value="gemini_stream">Gemini Multimodal Token Stream</option>
                    <option value="openai_stream">OpenAI-Compat VLM SSE (ThinkStream / vLLM / Groq / OpenRouter / Ollama)</option>
                    <option value="gpu_ws">Native ThinkStream GPU WebSocket Server</option>
                  </select>
                </label>

                <label className="flex items-center justify-between text-slate-200">
                  <span>Capture Rate (Rolling Buffer)</span>
                  <select
                    value={settings.visionFps}
                    onChange={(e) => patch({ visionFps: Number(e.target.value) })}
                    className="rounded-lg border border-white/15 bg-[#121633] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value={2}>2 FPS (Light)</option>
                    <option value={4}>4 FPS (Balanced)</option>
                    <option value={8}>8 FPS (Max StreamingVLM)</option>
                  </select>
                </label>

                <label className="flex items-center justify-between text-slate-200">
                  <span>Stream Inference Cadence</span>
                  <select
                    value={settings.vlmStreamIntervalMs}
                    onChange={(e) => patch({ vlmStreamIntervalMs: Number(e.target.value) })}
                    className="rounded-lg border border-white/15 bg-[#121633] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value={2000}>Fast (2.0s sliding window)</option>
                    <option value={3200}>Balanced (3.2s sliding window)</option>
                    <option value={5000}>Light (5.0s sliding window)</option>
                  </select>
                </label>

                <label className="flex items-center justify-between text-slate-200">
                  <span>Continuous Real-Time Token Streaming</span>
                  <input
                    type="checkbox"
                    checked={settings.vlmContinuousStream}
                    onChange={(e) => patch({ vlmContinuousStream: e.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                </label>

                <label className="flex items-center justify-between text-slate-200">
                  <span>Yuki Autonomous Free Will (moves on her own)</span>
                  <input
                    type="checkbox"
                    checked={settings.yukiFreeWill}
                    onChange={(e) => patch({ yukiFreeWill: e.target.checked })}
                    className="h-4 w-4 accent-emerald-400"
                  />
                </label>

                <label className="flex items-center justify-between text-slate-200">
                  <span>Auto-feed live Streaming VLM sight to Yuki (MCP)</span>
                  <input
                    type="checkbox"
                    checked={settings.yukiSightLoop}
                    onChange={(e) => patch({ yukiSightLoop: e.target.checked })}
                    className="h-4 w-4 accent-emerald-400"
                  />
                </label>
              </div>

              <div className="space-y-2 border-t border-white/10 pt-4">
                <h3 className="text-sm font-semibold text-white">OpenAI-Compatible Streaming VLM (SSE)</h3>
                <p className="leading-relaxed text-slate-400">
                  Connect directly (or CORS-free via <code className="text-slate-200">/api/vlm-stream</code>) to MIT StreamingVLM, vLLM Qwen2.5-VL / Qwen3-VL, Groq Llama 4 Scout, OpenRouter, or local Ollama.
                </p>
                <input
                  type="url"
                  className={inputCls}
                  placeholder="https://api.groq.com/openai/v1/chat/completions"
                  value={settings.vlmEndpointUrl}
                  onChange={(e) => patch({ vlmEndpointUrl: e.target.value })}
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    className={inputCls}
                    placeholder="Qwen/Qwen2.5-VL-7B-Instruct"
                    value={settings.vlmModel}
                    onChange={(e) => patch({ vlmModel: e.target.value })}
                  />
                  <input
                    type="password"
                    className={inputCls}
                    placeholder="VLM API key (or EMPTY)"
                    value={settings.vlmApiKey}
                    onChange={(e) => patch({ vlmApiKey: e.target.value })}
                    autoComplete="off"
                  />
                </div>
              </div>

              <div className="space-y-2.5 border-t border-white/10 pt-4">
                <h3 className="text-sm font-semibold text-white">Native ThinkStream GPU WebSocket (Repo Engine)</h3>
                <p className="leading-relaxed text-slate-400">
                  Runs the bundled <code className="text-fuchsia-300">ThinkStream/</code> repo via <code className="text-slate-200">gpu-vision-server/server.py</code> using CUDA Graphs, FlashAttention 2, and RCSM KV-cache eviction:
                </p>
                <pre className="overflow-x-auto rounded-lg border border-white/10 bg-black/40 p-2 font-mono text-[10px] text-emerald-200">
                  VISION_BACKEND=thinkstream THINKSTREAM_MODEL_ID=CASIA-IVA-Lab/ThinkStream-3B uvicorn server:app --port 8008
                </pre>
                <input
                  type="url"
                  className={inputCls}
                  placeholder="ws://127.0.0.1:8008/ws/stream"
                  value={settings.gpuVlmUrl}
                  onChange={(e) => patch({ gpuVlmUrl: e.target.value })}
                />
                <div className="flex flex-wrap gap-2">
                  {vision.gpuVlmState === 'streaming' || vision.gpuVlmState === 'connecting' ? (
                    <button
                      type="button"
                      onClick={onDisconnectGpuVlm}
                      className="rounded-xl bg-rose-500/25 px-3.5 py-2 font-semibold text-rose-100 ring-1 ring-rose-400/40"
                    >
                      Disconnect ThinkStream GPU
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onConnectGpuVlm(settings.gpuVlmUrl || 'ws://127.0.0.1:8008/ws/stream')}
                      className="rounded-xl bg-fuchsia-500/25 px-3.5 py-2 font-semibold text-fuchsia-100 ring-1 ring-fuchsia-400/40 hover:bg-fuchsia-500/35"
                    >
                      Connect ThinkStream GPU
                    </button>
                  )}
                  {onResetThinkStream && (
                    <button
                      type="button"
                      onClick={onResetThinkStream}
                      className="rounded-xl border border-white/15 px-3 py-2 text-slate-300 hover:bg-white/10"
                    >
                      Reset RCSM Memory ({vision.rcsmCount})
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-sky-300">
                  Active: <strong className="text-white">{vision.activeBackend}</strong> — {vision.gpuVlmDetail}
                </p>
                {vision.thinkStreamActive && (
                  <p className="font-mono text-[10px] text-fuchsia-300">
                    Phase: {vision.thinkPhase.toUpperCase()} · Chunk #{vision.chunkIdx} · RCSM {vision.rcsmCount}
                    {vision.kvCacheTokens > 0 ? ` · KV ${vision.kvCacheTokens}t (${vision.windowUsed}/${vision.windowMax}w)` : ''}
                  </p>
                )}
              </div>
            </div>
          )}

          {tab === 'brain' && (
            <div className="space-y-4">
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-white">Zohar Gemini Brain &amp; Live Voice</h3>
                <input
                  type="password"
                  className={inputCls}
                  placeholder="Gemini API key (AIza...)"
                  value={settings.geminiKey}
                  onChange={(e) => patch({ geminiKey: e.target.value })}
                  autoComplete="off"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    className={inputCls}
                    placeholder={DEFAULT_TEXT_MODEL}
                    value={settings.textModel}
                    onChange={(e) => patch({ textModel: e.target.value })}
                  />
                  <input
                    type="text"
                    className={inputCls}
                    placeholder={DEFAULT_LIVE_MODEL}
                    value={settings.liveModel}
                    onChange={(e) => patch({ liveModel: e.target.value })}
                  />
                </div>
                <label className="flex items-center justify-between text-slate-200">
                  <span>Speak replies with browser voice when not Live</span>
                  <input
                    type="checkbox"
                    checked={settings.browserVoice}
                    onChange={(e) => patch({ browserVoice: e.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                </label>
              </div>

              <div className="space-y-2.5 border-t border-white/10 pt-4">
                <h3 className="text-sm font-semibold text-white">Unreal Engine 5 Cloud GPU Stream</h3>
                <p className="text-slate-400">
                  Stream a PS5-class Unreal Engine 5 scene over WebRTC while keeping Zohar, Yuki MCP, and 8 FPS vision running.
                </p>
                <input
                  type="url"
                  className={inputCls}
                  placeholder="wss://your-ue5-server:8888"
                  value={settings.ue5SignallingUrl}
                  onChange={(e) => patch({ ue5SignallingUrl: e.target.value })}
                />
                <div className="flex gap-2">
                  {ue5State === 'streaming' || ue5State === 'connecting' ? (
                    <button
                      type="button"
                      onClick={onDisconnectUe5}
                      className="rounded-xl bg-rose-500/25 px-3.5 py-2 font-semibold text-rose-100"
                    >
                      Disconnect UE5
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onConnectUe5(settings.ue5SignallingUrl)}
                      className="rounded-xl bg-indigo-500/25 px-3.5 py-2 font-semibold text-indigo-100 ring-1 ring-indigo-400/40"
                    >
                      Connect UE5 Stream
                    </button>
                  )}
                </div>
                {ue5Detail && <p className="text-[11px] text-sky-300">{ue5Detail}</p>}
              </div>
            </div>
          )}

          {tab === 'avatar' && (
            <div className="space-y-4">
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-white">Custom .vrm Character for Yuki</h3>
                <p className="text-slate-400">
                  When Yuki enters via her MCP portal, she can wear any VRoid / `.vrm` 3D character file you load here.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => vrmRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-500/20 px-3.5 py-2 font-semibold text-fuchsia-200 ring-1 ring-fuchsia-400/40"
                  >
                    <Box className="h-3.5 w-3.5" />
                    {vrmName ? 'Replace .vrm' : 'Upload .vrm'}
                  </button>
                  {vrmName && (
                    <button
                      type="button"
                      onClick={onClearVrm}
                      className="rounded-xl border border-white/15 px-3 py-2 text-slate-300"
                    >
                      Default Yuki
                    </button>
                  )}
                  <input
                    ref={vrmRef}
                    type="file"
                    accept=".vrm"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onLoadVrm(f);
                      e.target.value = '';
                    }}
                  />
                </div>
                {vrmName && <p className="text-emerald-300">Loaded: {vrmName}</p>}
              </div>

              <div className="space-y-2 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">Shared Memory ({memory.length})</h3>
                  {memory.length > 0 && (
                    <button type="button" onClick={onClearMemory} className="inline-flex items-center gap-1 text-rose-300">
                      <Trash2 className="h-3.5 w-3.5" /> Clear
                    </button>
                  )}
                </div>
                {memory.length === 0 ? (
                  <p className="text-slate-500">No saved memories yet.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {memory.map((m, i) => (
                      <li key={i} className="rounded-lg border border-sky-400/20 bg-sky-500/10 px-3 py-1.5 text-sky-100">
                        {m}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
