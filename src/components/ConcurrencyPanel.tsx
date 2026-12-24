import React, { useMemo, useState } from 'react';
import { Cpu, AlertOctagon, AlertTriangle, RotateCcw, Shuffle, Play, StepForward } from 'lucide-react';
import {
  CONCURRENCY_SCENARIOS,
  ConcurrencyState,
  createConcurrencyState,
  runInterleaving,
  stepThread,
} from '../engine/concurrencySim';

export const ConcurrencyPanel: React.FC = () => {
  const [scenarioId, setScenarioId] = useState(CONCURRENCY_SCENARIOS[0].id);
  const scenario = useMemo(
    () => CONCURRENCY_SCENARIOS.find((s) => s.id === scenarioId) ?? CONCURRENCY_SCENARIOS[0],
    [scenarioId],
  );
  const [state, setState] = useState<ConcurrencyState>(() => createConcurrencyState(CONCURRENCY_SCENARIOS[0]));
  const [seed, setSeed] = useState(1);

  const selectScenario = (id: string) => {
    const sc = CONCURRENCY_SCENARIOS.find((s) => s.id === id) ?? CONCURRENCY_SCENARIOS[0];
    setScenarioId(id);
    setState(createConcurrencyState(sc));
  };

  const memEntries = useMemo(
    () => [...state.memory.entries()].sort((a, b) => a[0] - b[0]),
    [state.memory],
  );

  const allDone = state.threads.every((t) => t.halted);

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Header Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
          <select
            value={scenarioId}
            onChange={(e) => selectScenario(e.target.value)}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] outline-none"
          >
            {CONCURRENCY_SCENARIOS.map((sc) => (
              <option key={sc.id} value={sc.id}>{sc.title}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-1 font-mono text-[10px]">
          <button
            type="button"
            onClick={() => setState(runInterleaving(scenario, 'round-robin'))}
            className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 hover:bg-[var(--bg-hover)]"
            title="Run round-robin interleaving"
          >
            <Play className="h-3 w-3 text-emerald-400" />
            Round-Robin
          </button>
          <button
            type="button"
            onClick={() => {
              const nextSeed = seed + 7;
              setSeed(nextSeed);
              setState(runInterleaving(scenario, 'random', nextSeed));
            }}
            className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 hover:bg-[var(--bg-hover)]"
            title="Run randomized thread interleaving"
          >
            <Shuffle className="h-3 w-3 text-sky-400" />
            Random Mix
          </button>
          <button
            type="button"
            onClick={() => setState(createConcurrencyState(scenario))}
            className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-2.5 space-y-2.5">
        <div className="text-[11px] text-[var(--text-secondary)]">
          {scenario.summary}{' '}
          <span className="text-[var(--text-muted)]">({scenario.expectedNote})</span>
        </div>

        {/* Alerts */}
        {state.deadlock && (
          <div className="flex items-start gap-2 border border-rose-500/60 bg-rose-500/15 p-2 font-mono text-[11px] text-rose-300">
            <AlertOctagon className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">DEADLOCK DETECTED</div>
              <div>{state.deadlock.detail}</div>
            </div>
          </div>
        )}
        {state.races.length > 0 && (
          <div className="space-y-1 border border-amber-500/60 bg-amber-500/15 p-2 font-mono text-[10.5px] text-amber-200">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5" />
              {state.races.length} Data Race(s) Flagged
            </div>
            {state.races.map((r, i) => (
              <div key={i}>• {r.detail}</div>
            ))}
          </div>
        )}

        {/* Shared Memory View */}
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2">
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <span>Shared Memory &amp; Lock Ownership</span>
            <span className="font-mono font-normal normal-case text-[var(--text-muted)]">
              Steps: {state.totalSteps} · {allDone ? 'All cores halted' : 'Active'}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 font-mono text-[11px]">
            {memEntries.map(([addr, val]) => {
              const owner = state.lockOwners.get(addr);
              const changed = val !== (state.initialMem[addr] ?? 0);
              return (
                <div
                  key={addr}
                  className={`border px-2.5 py-1 ${
                    changed
                      ? 'border-sky-500/50 bg-sky-500/10'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-terminal)]'
                  }`}
                >
                  <span className="text-[var(--text-muted)]">[0x{addr.toString(16).padStart(2, '0')}] = </span>
                  <span className="font-semibold text-[var(--text-primary)]">{val}</span>
                  {owner !== undefined && (
                    <span className="ml-2 text-[10px] text-amber-400">locked by C{owner}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Virtual Core Cards */}
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {state.threads.map((t) => {
            const isLast = state.lastThreadId === t.id;
            return (
              <div
                key={t.id}
                className={`border p-2 space-y-1.5 ${
                  isLast ? 'border-[var(--accent)] bg-[var(--bg-elevated)]/60' : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)]/25'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-semibold text-[11px]" style={{ color: t.color }}>
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.color }} />
                    {t.name}
                  </div>
                  <div className="flex items-center gap-1.5 font-mono text-[10px]">
                    <span className={t.halted ? 'text-[var(--text-muted)]' : t.waitingOnAddr !== null ? 'text-rose-400' : 'text-emerald-400'}>
                      {t.halted ? 'HLT' : t.waitingOnAddr !== null ? 'SPIN' : 'RUN'}
                    </span>
                    <button
                      type="button"
                      disabled={t.halted}
                      onClick={() => setState((prev) => stepThread(prev, t.id))}
                      className="inline-flex items-center gap-0.5 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 hover:border-[var(--accent)] disabled:opacity-40"
                    >
                      <StepForward className="h-2.5 w-2.5" />
                      Step
                    </button>
                  </div>
                </div>
                <div className="flex gap-3 font-mono text-[10px] text-[var(--text-secondary)]">
                  <span>rax={t.regs.rax ?? 0}</span>
                  <span>rbx={t.regs.rbx ?? 0}</span>
                  <span>zf={t.zf ? 1 : 0}</span>
                </div>
                <div className="space-y-0.5 border-t border-[var(--border-hairline)]/40 pt-1 font-mono text-[10px]">
                  {t.code.map((ins, i) => (
                    <div
                      key={i}
                      className={`truncate px-1 py-0.5 ${
                        !t.halted && i === t.pc
                          ? 'bg-[var(--accent)]/20 text-[var(--text-primary)] font-semibold'
                          : i < t.pc
                            ? 'text-[var(--text-muted)] line-through opacity-60'
                            : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {ins.label}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Interleaving Log */}
        {state.traceLog.length > 0 && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-2">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Interleaving Execution Trace
            </div>
            <div className="max-h-28 overflow-auto font-mono text-[10px] text-[var(--text-secondary)] space-y-0.5">
              {state.traceLog.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
