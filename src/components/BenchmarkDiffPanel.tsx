import React, { useMemo } from 'react';
import { Download, Gauge, GitCompare } from 'lucide-react';
import { BenchmarkResult, TraceEntry } from '../engine/types';
import { traceToCsv } from '../engine/bundle';

interface BenchmarkDiffPanelProps {
  benchmarks: BenchmarkResult[];
  onCaptureBenchmark: (slotLabel: string) => void;
  onClearBenchmarks: () => void;
  liveTrace: TraceEntry[];
  baselineTrace: TraceEntry[];
  onPinBaselineTrace: () => void;
  onClearBaselineTrace: () => void;
}

function triggerDownload(name: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export const BenchmarkDiffPanel: React.FC<BenchmarkDiffPanelProps> = ({
  benchmarks,
  onCaptureBenchmark,
  onClearBenchmarks,
  liveTrace,
  baselineTrace,
  onPinBaselineTrace,
  onClearBaselineTrace,
}) => {
  const a = benchmarks[0];
  const b = benchmarks[1];

  const firstDiff = useMemo(() => {
    if (baselineTrace.length === 0 || liveTrace.length === 0) return null;
    const len = Math.max(baselineTrace.length, liveTrace.length);
    for (let i = 0; i < len; i++) {
      const t1 = baselineTrace[i];
      const t2 = liveTrace[i];
      if (!t1 || !t2) return { idx: i, reason: 'Trace length diverged', t1, t2 };
      if (t1.address !== t2.address || t1.flags !== t2.flags) {
        return { idx: i, reason: `Control/flags diverged at step #${i + 1}`, t1, t2 };
      }
      const r1 = JSON.stringify(t1.changedRegs);
      const r2 = JSON.stringify(t2.changedRegs);
      if (r1 !== r2) {
        return { idx: i, reason: `Register values diverged at step #${i + 1}`, t1, t2 };
      }
    }
    return { idx: -1, reason: 'Traces match identically!', t1: undefined, t2: undefined };
  }, [baselineTrace, liveTrace]);

  const metrics: { label: string; key: keyof BenchmarkResult; lowerBetter: boolean }[] = [
    { label: 'Instructions', key: 'instructions', lowerBetter: true },
    { label: 'Est. Cycles', key: 'estCycles', lowerBetter: true },
    { label: 'Mem Read (B)', key: 'memReadBytes', lowerBetter: true },
    { label: 'Mem Write (B)', key: 'memWriteBytes', lowerBetter: true },
    { label: 'Branches Taken', key: 'branchesTaken', lowerBetter: true },
    { label: 'Code Size (B)', key: 'codeBytes', lowerBetter: true },
  ];

  return (
    <div className="flex h-full flex-col overflow-auto bg-[var(--bg-surface)] p-2.5 text-xs space-y-3">
      {/* Routine Benchmark & Cycle Estimator */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 p-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-primary)]">
            <Gauge className="h-3.5 w-3.5 text-[var(--accent)]" />
            Routine Benchmark &amp; Cycle Estimator
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onCaptureBenchmark(benchmarks.length === 0 ? 'Run A' : 'Run B')}
              className="border border-[var(--accent)] bg-[var(--accent)]/15 px-2 py-0.5 text-[10.5px] text-[var(--text-primary)] hover:bg-[var(--accent)]/25"
            >
              Capture {benchmarks.length === 0 ? 'A' : 'B'}
            </button>
            {benchmarks.length > 0 && (
              <button
                type="button"
                onClick={onClearBenchmarks}
                className="border border-[var(--border-hairline)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {benchmarks.length === 0 ? (
          <div className="text-[11px] text-[var(--text-muted)]">
            Run a routine and click <strong>Capture A</strong>, then optimize (e.g. unroll or use SIMD) and click <strong>Capture B</strong> to compare side by side.
          </div>
        ) : (
          <table className="w-full border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
                <th className="py-1 text-left font-normal">Metric</th>
                <th className="py-1 text-right font-normal">{a?.name ?? 'A'}</th>
                {b && <th className="py-1 text-right font-normal">{b.name}</th>}
                {b && <th className="py-1 text-right font-normal">Delta</th>}
              </tr>
            </thead>
            <tbody>
              {metrics.map((m) => {
                const va = Number(a?.[m.key] ?? 0);
                const vb = b ? Number(b[m.key] ?? 0) : null;
                const diff = vb !== null ? vb - va : null;
                const better = diff !== null && (m.lowerBetter ? diff < 0 : diff > 0);
                const worse = diff !== null && (m.lowerBetter ? diff > 0 : diff < 0);
                return (
                  <tr key={m.label} className="border-b border-[var(--border-hairline)]/40">
                    <td className="py-1 text-[var(--text-secondary)]">{m.label}</td>
                    <td className="py-1 text-right tabular-nums">{va % 1 === 0 ? va : va.toFixed(1)}</td>
                    {vb !== null && (
                      <td className="py-1 text-right tabular-nums">{vb % 1 === 0 ? vb : vb.toFixed(1)}</td>
                    )}
                    {diff !== null && (
                      <td
                        className={`py-1 text-right tabular-nums font-semibold ${
                          better ? 'text-emerald-400' : worse ? 'text-rose-400' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {diff > 0 ? `+${diff % 1 === 0 ? diff : diff.toFixed(1)}` : diff % 1 === 0 ? diff : diff.toFixed(1)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Interactive Trace Diff & Export */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 p-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-primary)]">
            <GitCompare className="h-3.5 w-3.5 text-emerald-400" />
            Trace Diff &amp; Export ({liveTrace.length} steps)
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={onPinBaselineTrace}
              disabled={liveTrace.length === 0}
              className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              Pin Baseline ({baselineTrace.length})
            </button>
            {baselineTrace.length > 0 && (
              <button
                type="button"
                onClick={onClearBaselineTrace}
                className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={() => triggerDownload('trace.json', JSON.stringify(liveTrace, null, 2), 'application/json')}
              disabled={liveTrace.length === 0}
              className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <Download className="h-2.5 w-2.5" /> JSON
            </button>
            <button
              type="button"
              onClick={() => triggerDownload('trace.csv', traceToCsv(liveTrace), 'text/csv')}
              disabled={liveTrace.length === 0}
              className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              <Download className="h-2.5 w-2.5" /> CSV
            </button>
          </div>
        </div>

        {firstDiff && (
          <div
            className={`border px-2 py-1.5 font-mono text-[10.5px] ${
              firstDiff.idx === -1
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/50 bg-amber-500/10 text-amber-200'
            }`}
          >
            <div className="font-semibold">{firstDiff.reason}</div>
            {firstDiff.idx >= 0 && (
              <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2 text-[10px]">
                <div className="bg-black/25 p-1">
                  <div className="text-[var(--text-muted)]">Baseline #{firstDiff.idx + 1}</div>
                  <div>{firstDiff.t1 ? `${firstDiff.t1.address} ${firstDiff.t1.mnemonic} ${firstDiff.t1.operandsRaw} [${firstDiff.t1.flags}]` : '(ended)'}</div>
                  <div className="text-sky-300">{firstDiff.t1 ? Object.entries(firstDiff.t1.changedRegs).map(([k, v]) => `${k}=${v}`).join(' ') : ''}</div>
                </div>
                <div className="bg-black/25 p-1">
                  <div className="text-[var(--text-muted)]">Current #{firstDiff.idx + 1}</div>
                  <div>{firstDiff.t2 ? `${firstDiff.t2.address} ${firstDiff.t2.mnemonic} ${firstDiff.t2.operandsRaw} [${firstDiff.t2.flags}]` : '(ended)'}</div>
                  <div className="text-emerald-300">{firstDiff.t2 ? Object.entries(firstDiff.t2.changedRegs).map(([k, v]) => `${k}=${v}`).join(' ') : ''}</div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
