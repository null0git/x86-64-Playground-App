import React, { useState } from 'react';
import { Play, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { FuzzSummary, runFuzzer } from '../engine/fuzzer';
import { CompiledProgram, MemoryProtections, VfsFile } from '../engine/types';

interface FuzzerPanelProps {
  program: CompiledProgram | null;
  vfsFiles: VfsFile[];
  protections: MemoryProtections;
  onLoadFuzzCase: (args: string, stdin: string) => void;
}

export const FuzzerPanel: React.FC<FuzzerPanelProps> = ({
  program,
  vfsFiles,
  protections,
  onLoadFuzzCase,
}) => {
  const [extraCount, setExtraCount] = useState(12);
  const [summary, setSummary] = useState<FuzzSummary | null>(null);
  const [running, setRunning] = useState(false);

  const handleRun = () => {
    if (!program?.ok) return;
    setRunning(true);
    window.setTimeout(() => {
      const res = runFuzzer(program, vfsFiles, protections, extraCount, 30000);
      setSummary(res);
      setRunning(false);
    }, 10);
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-2">
        <div className="flex items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
          <span>Edge-case + random inputs:</span>
          <select
            value={extraCount}
            onChange={(e) => setExtraCount(Number(e.target.value))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono text-[var(--text-primary)] outline-none"
          >
            <option value={8}>20 cases</option>
            <option value={12}>24 cases</option>
            <option value={28}>40 cases</option>
            <option value={52}>64 cases</option>
          </select>
        </div>
        <button
          type="button"
          onClick={handleRun}
          disabled={!program?.ok || running}
          className="inline-flex items-center gap-1.5 bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
        >
          <Play className="h-3 w-3" />
          {running ? 'Fuzzing…' : 'Run Fuzzer'}
        </button>
      </div>

      <div className="flex-1 overflow-auto p-3 space-y-3">
        {!summary ? (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/30 p-3 text-xs text-[var(--text-muted)] space-y-1">
            <p className="font-medium text-[var(--text-primary)]">
              Multi-Input Fuzzer &amp; Property Checks
            </p>
            <p>
              Runs your assembled program against empty inputs, <span className="font-mono">0</span>,{' '}
              <span className="font-mono">-1</span>, <span className="font-mono">INT64_MAX</span>,{' '}
              <span className="font-mono">INT64_MIN</span>, UTF-8, long buffers, control bytes, and seeded random inputs to detect crashes, NX/canary/RO faults, div-by-zero, and infinite loops.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-2 font-mono text-[11px]">
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2">
                <div className="text-[10px] text-[var(--text-muted)] uppercase">Passed</div>
                <div className="text-base font-semibold text-emerald-400 tabular-nums">{summary.passed}</div>
              </div>
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2">
                <div className="text-[10px] text-[var(--text-muted)] uppercase">Crashes</div>
                <div className={`text-base font-semibold tabular-nums ${summary.crashes > 0 ? 'text-rose-400' : 'text-[var(--text-primary)]'}`}>
                  {summary.crashes}
                </div>
              </div>
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2">
                <div className="text-[10px] text-[var(--text-muted)] uppercase">Timeouts</div>
                <div className={`text-base font-semibold tabular-nums ${summary.timeouts > 0 ? 'text-amber-400' : 'text-[var(--text-primary)]'}`}>
                  {summary.timeouts}
                </div>
              </div>
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2">
                <div className="text-[10px] text-[var(--text-muted)] uppercase">Warnings</div>
                <div className={`text-base font-semibold tabular-nums ${summary.warnings > 0 ? 'text-amber-400' : 'text-[var(--text-primary)]'}`}>
                  {summary.warnings}
                </div>
              </div>
            </div>

            <table className="w-full border-collapse font-mono text-[11px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-left text-[10px] text-[var(--text-muted)]">
                  <th className="py-1 pr-2 font-medium">Case</th>
                  <th className="py-1 pr-2 font-medium">Result</th>
                  <th className="py-1 pr-2 text-right font-medium">Steps</th>
                  <th className="py-1 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {summary.cases.map((c) => (
                  <tr
                    key={c.id}
                    className={`border-b border-[var(--border-hairline)]/40 hover:bg-[var(--bg-hover)] ${
                      c.crashed ? 'bg-rose-500/8' : ''
                    }`}
                  >
                    <td className="py-1 pr-2">
                      <div className="text-[var(--text-primary)]">{c.label}</div>
                      {c.fault && (
                        <div className="truncate max-w-[180px] text-[10px] text-rose-400">
                          {c.fault}
                        </div>
                      )}
                    </td>
                    <td className="py-1 pr-2 whitespace-nowrap">
                      {c.status === 'timeout' ? (
                        <span className="inline-flex items-center gap-1 text-amber-400">
                          <Clock className="h-3 w-3" /> timeout
                        </span>
                      ) : c.crashed ? (
                        <span className="inline-flex items-center gap-1 text-rose-400">
                          <AlertTriangle className="h-3 w-3" /> fault
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" /> exit {c.exitCode ?? 0}
                        </span>
                      )}
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums text-[var(--text-muted)]">
                      {c.instructions.toLocaleString()}
                    </td>
                    <td className="py-1 text-right">
                      <button
                        type="button"
                        onClick={() => onLoadFuzzCase(c.args, c.stdin)}
                        className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        Load
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
};
