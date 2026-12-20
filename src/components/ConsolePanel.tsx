import React, { useState } from 'react';
import { Trash2, Send } from 'lucide-react';
import { CPUSnapshot, Diagnostic } from '../engine/types';

export type ConsoleTab = 'output' | 'gdb' | 'problems';

interface ConsolePanelProps {
  activeTab: ConsoleTab;
  onTabChange: (tab: ConsoleTab) => void;
  snapshot: CPUSnapshot;
  diagnostics: Diagnostic[];
  stdinQueue: string;
  onSendStdin: (text: string) => void;
  onSendEof?: () => void;
  onClearOutput: () => void;
  gdbLog: string[];
  onRunGdbCommand: (cmd: string) => void;
  onJumpToLine?: (line: number) => void;
}

export const ConsolePanel: React.FC<ConsolePanelProps> = ({
  activeTab,
  onTabChange,
  snapshot,
  diagnostics,
  stdinQueue,
  onSendStdin,
  onSendEof,
  onClearOutput,
  gdbLog,
  onRunGdbCommand,
  onJumpToLine,
}) => {
  const [stdinDraft, setStdinDraft] = useState(stdinQueue);
  const [gdbDraft, setGdbDraft] = useState('');

  React.useEffect(() => {
    setStdinDraft(stdinQueue);
  }, [stdinQueue]);

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length + (snapshot.lastFault ? 1 : 0);
  const warnCount = diagnostics.filter((d) => d.severity === 'warning').length + snapshot.warnings.length;

  const submitStdin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stdinDraft) return;
    onSendStdin(stdinDraft.endsWith('\n') ? stdinDraft : stdinDraft + '\n');
    setStdinDraft('');
  };

  const submitGdb = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = gdbDraft.trim();
    if (!cmd) return;
    onRunGdbCommand(cmd);
    setGdbDraft('');
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-surface)]">
      {/* Header */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2">
        <div className="flex items-center gap-0.5">
          {([
            { id: 'output', label: 'Terminal' },
            { id: 'gdb', label: 'GDB' },
            {
              id: 'problems',
              label:
                errorCount + warnCount > 0 ? `Errors (${errorCount + warnCount})` : 'Errors',
            },
          ] as { id: ConsoleTab; label: string }[]).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`border-b-2 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide transition-colors whitespace-nowrap ${
                activeTab === t.id
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              } ${t.id === 'problems' && errorCount > 0 ? '!text-[var(--state-err)]' : ''}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 pr-1 text-[11px] text-[var(--text-muted)]">
          {snapshot.lastFault && (
            <span
              className="border border-red-500/50 bg-red-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-400 whitespace-nowrap"
              title={snapshot.lastFault}
            >
              {snapshot.lastFault.split(':')[0]}
            </span>
          )}
          {snapshot.status === 'exited' && snapshot.exitCode !== null && (
            <span className="font-mono text-[var(--state-ok)] tabular-nums whitespace-nowrap">
              exit({snapshot.exitCode})
            </span>
          )}
          {snapshot.status === 'waiting_input' && (
            <span className="font-mono text-[var(--state-warn)] whitespace-nowrap">
              waiting stdin
            </span>
          )}
          {snapshot.lastBreakpointNote && snapshot.status === 'paused' && (
            <span
              className="hidden sm:inline max-w-[260px] truncate font-mono text-[var(--state-warn)]"
              title={snapshot.lastBreakpointNote}
            >
              {snapshot.lastBreakpointNote}
            </span>
          )}
          {activeTab === 'output' && (
            <button
              type="button"
              onClick={onClearOutput}
              title="Clear console output"
              className="p-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      {activeTab === 'output' ? (
        <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-terminal)]">
          <pre className="flex-1 overflow-auto p-2.5 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
            {snapshot.stdout || <span className="text-[var(--text-muted)]">$ stdout</span>}
            {snapshot.lastFault && (
              <span className="mt-2 block border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11.5px] font-semibold text-red-400">
                FAULT · {snapshot.lastFault}
              </span>
            )}
            {snapshot.lastError && snapshot.lastError !== snapshot.lastFault && (
              <span className="mt-2 block text-[var(--state-err)]">{snapshot.lastError}</span>
            )}
            {snapshot.warnings.length > 0 && (
              <span className="mt-2 block text-[11px] text-[var(--state-warn)]">
                {snapshot.warnings.slice(-4).map((w, idx) => (
                  <span key={idx} className="block">⚠ {w}</span>
                ))}
              </span>
            )}
          </pre>

          <form
            onSubmit={submitStdin}
            className="flex shrink-0 items-center gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5"
          >
            <span className="font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
              stdin
              {snapshot.stdinQueuedBytes > 0 && (
                <span className="ml-1 text-[10px] text-emerald-400">({snapshot.stdinQueuedBytes}B)</span>
              )}
              {snapshot.stdinEof && (
                <span className="ml-1 text-[10px] text-amber-400">(EOF)</span>
              )}
            </span>
            <input
              type="text"
              value={stdinDraft}
              onChange={(e) => setStdinDraft(e.target.value)}
              placeholder={
                snapshot.status === 'waiting_input'
                  ? 'Program waiting for input — type & press Enter...'
                  : 'Queue input for sys_read (fd 0) / int 0x80...'
              }
              className="flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            {onSendEof && (
              <button
                type="button"
                onClick={onSendEof}
                title="Send EOF (0 bytes) to terminate sys_read loops"
                className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                EOF
              </button>
            )}
            <button
              type="submit"
              className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] whitespace-nowrap"
            >
              <Send className="h-3 w-3" />
              Send
            </button>
          </form>
        </div>
      ) : activeTab === 'gdb' ? (
        <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-terminal)]">
          <pre className="flex-1 overflow-auto p-2.5 font-mono text-[11.5px] leading-[18px] text-[var(--text-secondary)] whitespace-pre-wrap">
            {gdbLog.join('\n')}
          </pre>
          <form
            onSubmit={submitGdb}
            className="flex shrink-0 items-center gap-1.5 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/70 px-2.5 py-1.5 font-mono text-xs"
          >
            <span className="shrink-0 font-semibold text-[var(--syn-label)]">(gdb)</span>
            <input
              type="text"
              value={gdbDraft}
              onChange={(e) => setGdbDraft(e.target.value)}
              placeholder="help · info reg · x/16bx 0x402000 · b 16 if rdi == 3 · si · sb · sf"
              aria-label="GDB command prompt"
              className="flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
          </form>
        </div>
      ) : (
        <div className="flex-1 overflow-auto p-2 font-mono text-xs">
          {diagnostics.length === 0 && !snapshot.lastFault && snapshot.warnings.length === 0 ? (
            <div className="p-2 text-[var(--text-muted)]">No errors or warnings.</div>
          ) : (
            <div className="space-y-1">
              {snapshot.lastFault && (
                <div className="flex w-full items-start gap-2 border border-red-500/40 bg-red-500/15 px-2 py-1.5 text-left text-red-400">
                  <span className="shrink-0 font-semibold uppercase text-[10px] mt-[1px]">fault</span>
                  <span className="flex-1">{snapshot.lastFault}</span>
                </div>
              )}
              {diagnostics.map((d, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onJumpToLine?.(d.line)}
                  title="Click to jump to this line"
                  className={`flex w-full items-start gap-2 px-2 py-1.5 text-left transition-colors ${
                    d.severity === 'error'
                      ? 'bg-red-500/12 text-[var(--state-err)] hover:bg-red-500/20'
                      : 'bg-amber-500/10 text-[var(--state-warn)] hover:bg-amber-500/18'
                  }`}
                >
                  <span className="shrink-0 font-semibold uppercase text-[10px] mt-[1px]">
                    {d.severity}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">Line {d.line}:</span>
                  <span className="flex-1">{d.message}</span>
                </button>
              ))}
              {snapshot.warnings.map((w, i) => (
                <div
                  key={`rw-${i}`}
                  className="flex w-full items-start gap-2 bg-amber-500/10 px-2 py-1.5 text-left text-[var(--state-warn)]"
                >
                  <span className="shrink-0 font-semibold uppercase text-[10px] mt-[1px]">runtime</span>
                  <span className="flex-1">{w}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
