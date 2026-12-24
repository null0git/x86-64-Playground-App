import React, { useRef, useState } from 'react';
import { Plug, Unplug, Send, Copy, Check } from 'lucide-react';
import {
  WebSocketGdbClient,
  buildRspPacket,
  extractRspPayload,
  parseX86_64GdbRegs,
} from '../engine/gdbRemote';

interface RemoteGdbPanelProps {
  isTauri: boolean;
  onGdbRemoteSend: (host: string, port: number, payload: string) => Promise<string>;
  onStartGdbServer: (port: number) => Promise<string>;
  onStopGdbServer: () => Promise<string>;
  gdbServerRunning: boolean;
  gdbServerClients: number;
  gdbServerLog: string[];
}

export const RemoteGdbPanel: React.FC<RemoteGdbPanelProps> = ({
  isTauri,
  onGdbRemoteSend,
  onStartGdbServer,
  onStopGdbServer,
  gdbServerRunning,
  gdbServerClients,
  gdbServerLog,
}) => {
  const [mode, setMode] = useState<'server' | 'tcp' | 'ws'>(isTauri ? 'server' : 'ws');
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('1234');
  const [wsUrl, setWsUrl] = useState('ws://127.0.0.1:8765');
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [packetInput, setPacketInput] = useState('g');
  const [logs, setLogs] = useState<string[]>([
    'Remote GDB RSP ready. Use Server mode (Tauri) to attach external gdb directly, TCP Client for gdbserver/QEMU, or WebSocket bridge in browsers.',
  ]);
  const [regs, setRegs] = useState<Record<string, string>>({});
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const wsRef = useRef<WebSocketGdbClient>(new WebSocketGdbClient());

  const appendLog = (line: string) => {
    setLogs((prev) => [...prev.slice(-120), line]);
  };

  const handleCopy = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(key);
      setTimeout(() => setCopiedCmd(null), 1500);
    } catch {
      // ignore
    }
  };

  const handleToggleServer = async () => {
    setBusy(true);
    try {
      if (gdbServerRunning) {
        const msg = await onStopGdbServer();
        appendLog(`Server: ${msg}`);
      } else {
        const p = Number(port) || 1234;
        const msg = await onStartGdbServer(p);
        appendLog(`Server: ${msg}`);
      }
    } catch (err) {
      appendLog(`! Server error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const sendPayload = async (payload: string) => {
    const clean = payload.trim();
    if (!clean) return;
    setBusy(true);
    try {
      const pkt = buildRspPacket(clean);
      appendLog(`→ ${pkt}`);
      let raw = '';
      if (mode === 'tcp') {
        raw = await onGdbRemoteSend(host.trim(), Number(port) || 1234, clean);
      } else {
        raw = await wsRef.current.send(clean);
      }
      if (!raw) {
        appendLog('← (empty / timeout)');
        return;
      }
      appendLog(`← ${raw.length > 160 ? raw.slice(0, 160) + '…' : raw}`);
      const body = extractRspPayload(raw);
      if (clean === 'g' && /^[0-9a-fA-F]{32,}/.test(body)) {
        const parsed = parseX86_64GdbRegs(body);
        setRegs(parsed);
        appendLog(`Parsed ${Object.keys(parsed).length} x86-64 register(s).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`! Error: ${msg}`);
      if (mode === 'tcp') setConnected(false);
    } finally {
      setBusy(false);
    }
  };

  const handleConnect = async () => {
    if (connected) {
      if (mode === 'ws') wsRef.current.disconnect();
      setConnected(false);
      appendLog('Disconnected.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'ws') {
        await wsRef.current.connect(wsUrl.trim(), appendLog);
        setConnected(true);
      } else {
        if (!isTauri) {
          appendLog('! Direct TCP requires the native Tauri desktop app. Switch to WebSocket mode in browser.');
          setBusy(false);
          return;
        }
        const reply = await onGdbRemoteSend(host.trim(), Number(port) || 1234, 'qSupported');
        appendLog(`Connected via TCP ${host}:${port} → ${reply.slice(0, 80) || 'OK'}`);
        setConnected(true);
      }
    } catch (err) {
      appendLog(`! Connect failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const snippets = [
    { id: 'attach', label: 'Attach GDB', cmd: `gdb -ex "target remote 127.0.0.1:${port || '1234'}"` },
    { id: 'attach64', label: 'GDB x86-64', cmd: `gdb -ex "set architecture i386:x86-64" -ex "target remote 127.0.0.1:${port || '1234'}"` },
    { id: 'gdbserver', label: 'gdbserver', cmd: 'gdbserver :1234 ./program' },
    { id: 'qemu', label: 'QEMU 16/64', cmd: 'qemu-system-x86_64 -s -S -fda boot.bin' },
    { id: 'ws', label: 'websockify', cmd: 'websockify 8765 127.0.0.1:1234' },
  ];

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Mode & Endpoint */}
      <div className="shrink-0 space-y-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMode('server')}
            className={`border px-2 py-0.5 text-[10.5px] font-medium ${
              mode === 'server'
                ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
            }`}
          >
            RSP Server{isTauri ? '' : ' *'}
          </button>
          <button
            type="button"
            onClick={() => {
              setConnected(false);
              setMode('tcp');
            }}
            className={`border px-2 py-0.5 text-[10.5px] font-medium ${
              mode === 'tcp'
                ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
            }`}
          >
            TCP Client{isTauri ? '' : ' *'}
          </button>
          <button
            type="button"
            onClick={() => {
              setConnected(false);
              setMode('ws');
            }}
            className={`border px-2 py-0.5 text-[10.5px] font-medium ${
              mode === 'ws'
                ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
            }`}
          >
            WebSocket
          </button>
          <span
            className={`ml-auto font-mono text-[10px] ${
              (mode === 'server' ? gdbServerRunning : connected)
                ? 'text-emerald-400'
                : 'text-[var(--text-muted)]'
            }`}
          >
            {mode === 'server'
              ? gdbServerRunning
                ? `LISTENING (${gdbServerClients})`
                : 'STOPPED'
              : connected
                ? 'CONNECTED'
                : 'OFFLINE'}
          </span>
        </div>

        {mode === 'server' ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[11px] text-[var(--text-muted)]">127.0.0.1:</span>
              <input
                type="text"
                value={port}
                disabled={gdbServerRunning}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
                className="w-20 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] outline-none disabled:opacity-50"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleToggleServer}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40 ${
                  gdbServerRunning
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)]'
                }`}
              >
                {gdbServerRunning ? <Unplug className="h-3 w-3" /> : <Plug className="h-3 w-3" />}
                {gdbServerRunning ? 'Stop Server' : 'Start RSP Server'}
              </button>
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">
              Exposes live emulator registers (<code>g</code>/<code>G</code>/<code>p</code>/<code>P</code>), memory (<code>m</code>/<code>M</code>), breakpoints (<code>Z0</code>/<code>z0</code>), step (<code>s</code>), and continue (<code>c</code>) over TCP to external GDB/LLDB with inline <code>target.xml</code> (<code>i386:x86-64</code>).
            </div>
            <div className="border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] leading-snug text-amber-300">
              Note for 32-bit MinGW GDB (<code>i686-pc-mingw32</code> / GDB 7.6): use <code>set architecture i386:x86-64</code> before connecting, or switch to a 64-bit GDB (<code>x86_64-w64-mingw32-gdb</code> / <code>gdb-multiarch</code>) if your build lacks x86-64 target support.
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            {mode === 'tcp' ? (
              <>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="127.0.0.1"
                  className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
                <input
                  type="text"
                  value={port}
                  onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
                  placeholder="1234"
                  className="w-16 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </>
            ) : (
              <input
                type="text"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
                placeholder="ws://127.0.0.1:8765"
                className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            )}
            <button
              type="button"
              onClick={handleConnect}
              disabled={busy}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40 ${
                connected ? 'bg-rose-600 hover:bg-rose-500' : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)]'
              }`}
            >
              {connected ? <Unplug className="h-3 w-3" /> : <Plug className="h-3 w-3" />}
              {connected ? 'Disconnect' : 'Connect'}
            </button>
          </div>
        )}

        {/* Quick RSP actions */}
        {mode !== 'server' && (
          <div className="flex flex-wrap items-center gap-1">
            {[
              { label: 'Regs (g)', payload: 'g' },
              { label: 'Reason (?)', payload: '?' },
              { label: 'Step (s)', payload: 's' },
              { label: 'Continue (c)', payload: 'c' },
            ].map((btn) => (
              <button
                key={btn.payload}
                type="button"
                disabled={!connected || busy}
                onClick={() => sendPayload(btn.payload)}
                className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                {btn.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Custom packet sender */}
      {mode !== 'server' && (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-hairline)] px-2.5 py-1.5">
          <input
            type="text"
            value={packetInput}
            onChange={(e) => setPacketInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && connected && sendPayload(packetInput)}
            placeholder="Raw RSP payload (e.g. g, m401000,10, s)"
            className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            disabled={!connected || busy}
            onClick={() => sendPayload(packetInput)}
            className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            <Send className="h-3 w-3" />
            Send
          </button>
        </div>
      )}

      {/* Parsed regs + RSP log + helper commands */}
      <div className="flex-1 overflow-auto p-2.5 space-y-3">
        {mode !== 'server' && Object.keys(regs).length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/30 p-2 font-mono text-[10.5px]">
            {Object.entries(regs).map(([name, val]) => (
              <div key={name} className="flex items-center justify-between gap-2">
                <span className="uppercase text-[var(--syn-reg)]">{name}</span>
                <span className="truncate text-[var(--text-primary)] tabular-nums">{val}</span>
              </div>
            ))}
          </div>
        )}

        <div className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-2 font-mono text-[10.5px] leading-[16px] text-[var(--text-secondary)] max-h-44 overflow-auto">
          {(mode === 'server' && gdbServerLog.length > 0 ? gdbServerLog : logs).map((l, i) => (
            <div key={i} className={l.startsWith('!') ? 'text-rose-400' : l.startsWith('→') ? 'text-sky-400' : ''}>
              {l}
            </div>
          ))}
        </div>

        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Target Launch Commands
          </div>
          {snippets.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between gap-2 border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 px-2 py-1 font-mono text-[10.5px]"
            >
              <span className="truncate text-[var(--text-secondary)]">
                <span className="mr-1.5 text-[var(--text-muted)]">{s.label}:</span>
                {s.cmd}
              </span>
              <button
                type="button"
                onClick={() => handleCopy(s.id, s.cmd)}
                className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                title="Copy command"
              >
                {copiedCmd === s.id ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
