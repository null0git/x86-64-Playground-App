import React, { useMemo, useState } from 'react';
import { GitBranch, ArrowRightLeft, AlertTriangle, Activity } from 'lucide-react';
import { CompiledProgram, TraceEntry } from '../engine/types';
import {
  BranchPredictorPolicy,
  StageKind,
  simulatePipeline,
} from '../engine/pipelineSim';

interface PipelinePanelProps {
  program: CompiledProgram | null;
  liveTrace: TraceEntry[];
  onJumpToLine: (line: number) => void;
}

const STAGE_STYLE: Record<StageKind, string> = {
  IF: 'bg-sky-500/25 text-sky-300 border-sky-500/40',
  ID: 'bg-indigo-500/25 text-indigo-300 border-indigo-500/40',
  EX: 'bg-amber-500/25 text-amber-300 border-amber-500/40',
  MEM: 'bg-emerald-500/25 text-emerald-300 border-emerald-500/40',
  WB: 'bg-purple-500/25 text-purple-300 border-purple-500/40',
  STALL: 'bg-rose-500/25 text-rose-300 border-rose-500/40',
  FLUSH: 'bg-amber-500/20 text-amber-300 border-amber-500/60',
};

export const PipelinePanel: React.FC<PipelinePanelProps> = ({
  program,
  liveTrace,
  onJumpToLine,
}) => {
  const [forwarding, setForwarding] = useState(true);
  const [predictor, setPredictor] = useState<BranchPredictorPolicy>('2-bit');

  const result = useMemo(
    () => simulatePipeline(program, liveTrace, { forwarding, predictor, maxInstructions: 28 }),
    [program, liveTrace, forwarding, predictor],
  );

  const animKey = `${predictor}-${forwarding ? 1 : 0}-${result.flushCycles}-${result.instructionCount}-${result.source}`;

  const cycles = useMemo(
    () => Array.from({ length: Math.min(result.totalCycles, 48) }, (_, i) => i + 1),
    [result.totalCycles],
  );

  const CELL_W = 28;
  const ROW_H = 24;
  const LABEL_W = 165;

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Controls & KPI Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={forwarding}
              onChange={(e) => setForwarding(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            <ArrowRightLeft className="h-3 w-3 text-[var(--accent)]" />
            Forwarding (EX/MEM→EX)
          </label>
          <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
            <GitBranch className="h-3 w-3 text-amber-400" />
            <select
              value={predictor}
              onChange={(e) => setPredictor(e.target.value as BranchPredictorPolicy)}
              className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] outline-none"
            >
              <option value="not-taken">Predict: Not-Taken</option>
              <option value="1-bit">Predict: 1-Bit</option>
              <option value="2-bit">Predict: 2-Bit</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[10.5px] tabular-nums">
          <span className="text-[var(--text-muted)]">
            Mode: <strong className="text-[var(--text-primary)]">{result.source === 'trace' ? 'Live Trace' : 'Static'}</strong>
          </span>
          <span>
            CPI: <strong className="text-sky-400">{result.cpi.toFixed(2)}</strong>
          </span>
          <span>
            Cyc: <strong className="text-[var(--text-primary)]">{result.totalCycles}</strong>
          </span>
          <span>
            Stall: <strong className="text-rose-400">{result.stallCycles}</strong>
          </span>
          <span>
            Flush: <strong className="text-amber-400">{result.flushCycles}</strong>
          </span>
          {result.branchAccuracy !== null && (
            <span>
              BP: <strong className="text-emerald-400">{result.branchAccuracy}%</strong>
            </span>
          )}
        </div>
      </div>

      {/* Main Matrix */}
      {result.rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-[var(--text-muted)]">
          <Activity className="h-6 w-6 opacity-50" />
          <div className="text-xs">
            Assemble or run your program to visualize its 5-stage pipeline (IF/ID/EX/MEM/WB), RAW hazards, forwarding paths, and exact CPI.
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-auto p-2.5">
            <div className="relative inline-block min-w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)]">
              {/* Cycle Header */}
              <div className="flex border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] font-mono text-[9.5px] text-[var(--text-muted)]">
                <div className="shrink-0 px-2 py-1" style={{ width: LABEL_W }}>
                  Instruction (line)
                </div>
                {cycles.map((c) => (
                  <div
                    key={c}
                    className="shrink-0 border-l border-[var(--border-hairline)]/40 py-1 text-center tabular-nums"
                    style={{ width: CELL_W }}
                  >
                    {c}
                  </div>
                ))}
              </div>

              {/* Rows + Forwarding Overlay SVG */}
              <div key={animKey} className="relative">
                {result.rows.map((row) => {
                  const stageMap = new Map(row.stages.map((s) => [s.cycle, s.stage]));
                  const hasFlush = result.hazards.some((h) => h.instIdx === row.idx && h.kind === 'branch-flush');
                  const hasHazard = result.hazards.some((h) => h.instIdx === row.idx);
                  return (
                    <div
                      key={row.idx}
                      onClick={() => onJumpToLine(row.line)}
                      className={`flex cursor-pointer items-center border-b border-[var(--border-hairline)]/30 hover:bg-[var(--bg-hover)]/40 ${
                        hasFlush ? 'anim-pipe-flush-row bg-amber-500/[0.06]' : hasHazard ? 'bg-amber-500/[0.03]' : ''
                      }`}
                      style={{ height: ROW_H }}
                    >
                      <div
                        className="shrink-0 truncate px-2 font-mono text-[10.5px]"
                        style={{ width: LABEL_W }}
                        title={`${row.mnemonic} ${row.operandsRaw} (line ${row.line})`}
                      >
                        <span className="mr-1.5 text-[var(--text-muted)]">{row.line}</span>
                        <span className="text-[var(--syn-instr)]">{row.mnemonic}</span>{' '}
                        <span className="text-[var(--text-secondary)]">{row.operandsRaw}</span>
                      </div>
                      {cycles.map((c) => {
                        const st = stageMap.get(c);
                        return (
                          <div
                            key={c}
                            className="flex shrink-0 items-center justify-center border-l border-[var(--border-hairline)]/20"
                            style={{ width: CELL_W, height: ROW_H }}
                          >
                            {st && (
                              <span
                                className={`inline-flex h-[18px] w-[24px] items-center justify-center border font-mono text-[8.5px] font-semibold ${STAGE_STYLE[st]} ${
                                  st === 'FLUSH' ? 'anim-pipe-flush' : 'anim-pipe-stage'
                                }`}
                                style={
                                  st === 'FLUSH'
                                    ? { animationDelay: `${((c - (row.startCycle - 2)) % 4) * 75}ms` }
                                    : undefined
                                }
                                title={st === 'FLUSH' ? 'Branch misprediction flush bubble' : `Cycle ${c}: ${st}`}
                              >
                                {st === 'STALL' ? 'STL' : st === 'FLUSH' ? 'FLS' : st}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}

                {/* SVG Forwarding Arrows */}
                <svg
                  className="pointer-events-none absolute inset-0"
                  width={LABEL_W + cycles.length * CELL_W}
                  height={result.rows.length * ROW_H}
                >
                  <defs>
                    <marker id="fwdArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
                      <path d="M 0 0 L 8 4 L 0 8 z" fill="#22d3ee" />
                    </marker>
                  </defs>
                  {result.forwardingEvents.map((f, i) => {
                    if (f.fromCycle > cycles.length || f.toCycle > cycles.length) return null;
                    const x1 = LABEL_W + (f.fromCycle - 0.5) * CELL_W;
                    const y1 = (f.fromInst + 0.85) * ROW_H;
                    const x2 = LABEL_W + (f.toCycle - 0.5) * CELL_W;
                    const y2 = (f.toInst + 0.15) * ROW_H;
                    const mx = (x1 + x2) / 2;
                    return (
                      <path
                        key={i}
                        d={`M ${x1} ${y1} C ${mx} ${y1 + 6}, ${mx} ${y2 - 6}, ${x2} ${y2}`}
                        fill="none"
                        stroke="#22d3ee"
                        strokeWidth={1.3}
                        strokeDasharray="3 2"
                        markerEnd="url(#fwdArrow)"
                        opacity={0.85}
                      />
                    );
                  })}
                </svg>
              </div>
            </div>
          </div>

          {/* Hazard Log */}
          <div className="max-h-32 shrink-0 overflow-auto border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 px-3 py-2">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <AlertTriangle className="h-3 w-3 text-amber-400" />
              Detected Hazards &amp; Forwarding ({result.hazards.length})
            </div>
            {result.hazards.length === 0 ? (
              <div className="font-mono text-[10.5px] text-emerald-400">
                No RAW stalls, load-use bubbles, or branch flushes detected.
              </div>
            ) : (
              <div className="space-y-0.5 font-mono text-[10.5px]">
                {result.hazards.slice(0, 24).map((h, i) => (
                  <div key={i} className="flex items-center gap-2 text-[var(--text-secondary)]">
                    <span className="w-10 text-[var(--text-muted)]">C{h.cycle}</span>
                    <span
                      className={
                        h.kind === 'branch-flush'
                          ? 'text-amber-400'
                          : h.kind === 'raw-forward'
                            ? 'text-cyan-400'
                            : 'text-rose-400'
                      }
                    >
                      [{h.kind}]
                    </span>
                    <span className="truncate">{h.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
