import { useRef, useState, type ReactNode } from 'react';
import { Download, Plug, Trash2, Upload, X } from 'lucide-react';
import { connectMCP, type MCPConnection } from '../mcp';
import type { Settings } from '../lib/storage';
import { voiceSupported } from '../lib/voice';
import type { SoulFile } from '../useAnimate';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  onChange: (next: Settings) => void;
  memory: string[];
  onMemoryChange: (next: string[]) => void;
  exportSoul: () => SoulFile;
  importSoul: (data: unknown) => boolean;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="border-b border-stone-100 px-5 py-4">
      <h3 className="text-sm font-semibold text-stone-900">{title}</h3>
      {hint && <p className="mt-0.5 text-xs leading-relaxed text-stone-500">{hint}</p>}
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex items-center justify-between gap-3 text-sm text-stone-700 ${disabled ? 'opacity-50' : ''}`}>
      {label}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-indigo-600' : 'bg-stone-300'}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition ${checked ? 'translate-x-5' : ''}`}
        />
      </button>
    </label>
  );
}

const inputClass =
  'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 focus:outline-none';

export default function SettingsSheet(props: SettingsSheetProps) {
  const { open, onClose, settings, onChange, memory, onMemoryChange, exportSoul, importSoul } = props;
  const [mcp, setMcp] = useState<MCPConnection | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const update = (patch: Partial<Settings>) => onChange({ ...settings, ...patch });

  async function handleConnect() {
    setConnecting(true);
    setMcp(await connectMCP(settings.mcpUrl, settings.mcpToken));
    setConnecting(false);
  }

  function handleExport() {
    const blob = new Blob([JSON.stringify(exportSoul(), null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `yuki-and-ezer-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  async function handleImport(file: File) {
    try {
      const ok = importSoul(JSON.parse(await file.text()));
      setImportMessage(ok ? 'Memories restored.' : "That file isn't an Animate save.");
    } catch {
      setImportMessage("Couldn't read that file.");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-xs" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-stone-100 bg-white px-5 py-4">
          <h2 className="text-base font-semibold text-stone-900">Settings</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100" aria-label="Close settings">
            <X className="h-5 w-5" />
          </button>
        </div>

        <Section
          title="Brain (Gemini)"
          hint="Paste your Gemini API key to give Yuki and Ezer their full brain. It's saved only in this browser. Leave it empty to use the server's GEMINI_API_KEY, or the offline brain if there isn't one."
        >
          <input
            type="password"
            className={inputClass}
            placeholder="Gemini API key"
            value={settings.geminiKey}
            onChange={(e) => update({ geminiKey: e.target.value })}
            autoComplete="off"
          />
          <input
            type="text"
            className={inputClass}
            placeholder="Model (default: gemini-2.5-flash)"
            value={settings.model}
            onChange={(e) => update({ model: e.target.value })}
          />
        </Section>

        <Section title="Talking first" hint="Yuki can start a conversation by herself when things go quiet. She won't send more than two in a row without hearing from you.">
          <Toggle label="Yuki can talk first" checked={settings.talkFirst} onChange={(v) => update({ talkFirst: v })} />
          <label className="flex items-center justify-between gap-3 text-sm text-stone-700">
            Wait this long first
            <select
              className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-sm"
              value={settings.idleMinutes}
              onChange={(e) => update({ idleMinutes: Number(e.target.value) })}
            >
              {[1, 3, 5, 10, 30].map((m) => (
                <option key={m} value={m}>
                  about {m} min
                </option>
              ))}
            </select>
          </label>
        </Section>

        <Section title="Voice" hint="Uses your device's built-in voices for now. Real voice and lip sync come later.">
          <Toggle
            label="Read replies out loud"
            checked={settings.voiceOn}
            disabled={!voiceSupported()}
            onChange={(v) => update({ voiceOn: v })}
          />
        </Section>

        <Section title={`Shared memory (${memory.length})`} hint="Ezer keeps these notes so Yuki remembers you across visits.">
          {memory.length === 0 ? (
            <p className="text-xs text-stone-400">Nothing yet. Chat a bit and Ezer will start remembering.</p>
          ) : (
            <ul className="space-y-1.5">
              {memory.map((note, i) => (
                <li key={`${note}-${i}`} className="flex items-start justify-between gap-2 rounded-lg bg-cyan-50 px-3 py-2 text-xs text-cyan-950">
                  <span>{note}</span>
                  <button
                    type="button"
                    aria-label="Forget this"
                    onClick={() => onMemoryChange(memory.filter((_, j) => j !== i))}
                    className="text-cyan-700/60 hover:text-rose-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {memory.length > 0 && (
            <button type="button" onClick={() => onMemoryChange([])} className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 hover:text-rose-700">
              <Trash2 className="h-3.5 w-3.5" /> Forget everything
            </button>
          )}
        </Section>

        <Section title="Yuki's MCP connector" hint="Paste the connector's Streamable HTTP URL (often ends in /mcp). Animate will say hello to it and list its tools. Using those tools in chat comes next.">
          <input
            type="url"
            className={inputClass}
            placeholder="https://example.com/mcp"
            value={settings.mcpUrl}
            onChange={(e) => update({ mcpUrl: e.target.value })}
          />
          <input
            type="password"
            className={inputClass}
            placeholder="Access token (optional)"
            value={settings.mcpToken}
            onChange={(e) => update({ mcpToken: e.target.value })}
            autoComplete="off"
          />
          <button
            type="button"
            onClick={() => void handleConnect()}
            disabled={connecting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-stone-700 disabled:opacity-50"
          >
            <Plug className="h-3.5 w-3.5" />
            {connecting ? 'Connecting…' : 'Connect'}
          </button>
          {mcp && (
            <div
              className={`rounded-lg px-3 py-2 text-xs ${
                mcp.status === 'connected' ? 'bg-emerald-50 text-emerald-900' : mcp.status === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-stone-100 text-stone-700'
              }`}
            >
              {mcp.status === 'connected' ? (
                <>
                  <p className="font-semibold">
                    Connected to {mcp.serverName}
                    {mcp.serverVersion ? ` v${mcp.serverVersion}` : ''} · {mcp.tools.length} tools
                  </p>
                  <ul className="mt-1 list-disc pl-4">
                    {mcp.tools.slice(0, 20).map((tool) => (
                      <li key={tool.name}>
                        <span className="font-mono">{tool.name}</span>
                        {tool.description ? `: ${tool.description}` : ''}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                mcp.message
              )}
            </div>
          )}
        </Section>

        <Section title="Take them with you" hint="Download Yuki and Ezer's memories and chat as a file, so they aren't locked inside this browser. Load the file on any device.">
          <div className="flex gap-2">
            <button type="button" onClick={handleExport} className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50">
              <Download className="h-3.5 w-3.5" /> Download
            </button>
            <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50">
              <Upload className="h-3.5 w-3.5" /> Load file
            </button>
            <input
              ref={fileRef}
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
          {importMessage && <p className="text-xs text-stone-600">{importMessage}</p>}
        </Section>
      </aside>
    </div>
  );
}
