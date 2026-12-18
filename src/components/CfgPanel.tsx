import React, { useMemo } from 'react';
import { BranchStat, CompiledProgram } from '../engine/types';
import { buildCfg } from '../engine/cfg';
import { formatHex64 } from '../engine/emulator';

interface CfgPanelProps {
  program: CompiledProgram | null;
  coveredLines: number[];
  branchStats: BranchStat[];
  currentRip: bigint;
  onJumpToLine: (line: number) => void;
}

export const CfgPanel: React.FC<CfgPanelProps> = ({
  program,
  coveredLines,
  branchStats,
  currentRip,
  onJumpToLine,
}) => {
  const coveredSet = useMemo(() => new Set(coveredLines), [coveredLines]);

  const blocks = useMemo(() => {
    if (!program) return [];
    return buildCfg(program, coveredSet, branchStats);
  }, [program, coveredSet, branchStats]);

  const { svgW, svgH } = useMemo(() => {
    let maxX = 540;
    let maxY = 240;
    for (const b of blocks) {
      maxX = Math.max(maxX, b.x + b.width + 24);
      maxY = Math.max(maxY, b.y + b.height + 24);
    }
    return { svgW: maxX, svgH: maxY };
  }, [blocks]);

  if (!program || blocks.length === 0) {
    return (
      <div className="p-4 text-xs text-[var(--text-muted)]">
        Assemble your program to generate the basic-block Control-Flow Graph (CFG).
      </div>
    );
  }

  const blockById = new Map(blocks.map((b) => [b.id, b]));

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1 text-[10.5px] text-[var(--text-muted)]">
        <span>{blocks.length} basic block{blocks.length === 1 ? '' : 's'} · click a block to jump</span>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-emerald-400" />
            taken
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-rose-400" />
            fallthrough
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-sky-400" />
            jmp
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-auto bg-[var(--bg-terminal)]">
        <svg width={svgW} height={svgH} className="block font-mono">
          <defs>
            <marker id="cfg-arr-green" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0,0 L6,3 L0,6 Z" fill="#4ade80" />
            </marker>
            <marker id="cfg-arr-red" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0,0 L6,3 L0,6 Z" fill="#fb7185" />
            </marker>
            <marker id="cfg-arr-blue" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0,0 L6,3 L0,6 Z" fill="#38bdf8" />
            </marker>
          </defs>

          {/* Edges */}
          {blocks.map((src) =>
            src.edges.map((edge, eIdx) => {
              const dst = blockById.get(edge.targetId);
              if (!dst) return null;
              const isBack = dst.y <= src.y;
              const x1 =
                edge.kind === 'taken'
                  ? src.x + src.width * 0.3
                  : edge.kind === 'fallthrough' && src.edges.length > 1
                    ? src.x + src.width * 0.7
                    : src.x + src.width / 2;
              const y1 = src.y + src.height;
              const x2 = dst.x + dst.width / 2;
              const y2 = dst.y;
              const stroke =
                edge.kind === 'taken'
                  ? '#4ade80'
                  : edge.kind === 'fallthrough'
                    ? '#fb7185'
                    : '#38bdf8';
              const marker =
                edge.kind === 'taken'
                  ? 'url(#cfg-arr-green)'
                  : edge.kind === 'fallthrough'
                    ? 'url(#cfg-arr-red)'
                    : 'url(#cfg-arr-blue)';

              let path: string;
              let lblX = (x1 + x2) / 2;
              let lblY = (y1 + y2) / 2;
              if (isBack) {
                const sideX = Math.max(src.x + src.width, dst.x + dst.width) + 22 + (eIdx % 2) * 8;
                path = `M ${src.x + src.width} ${src.y + src.height / 2} L ${sideX} ${src.y + src.height / 2} L ${sideX} ${dst.y + dst.height / 2} L ${dst.x + dst.width + 2} ${dst.y + dst.height / 2}`;
                lblX = sideX - 4;
                lblY = (src.y + dst.y) / 2;
              } else {
                const midY = y1 + (y2 - y1) * 0.5;
                path = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2 - 2}`;
              }

              return (
                <g key={`${src.id}-${edge.targetId}-${eIdx}`}>
                  <path
                    d={path}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={edge.count > 0 ? 1.8 : 1.15}
                    opacity={edge.count > 0 ? 0.95 : 0.6}
                    markerEnd={marker}
                  />
                  {edge.count > 0 && (
                    <text
                      x={lblX}
                      y={lblY - 3}
                      fill={stroke}
                      fontSize="9.5"
                      textAnchor="middle"
                    >
                      {edge.count}×
                    </text>
                  )}
                </g>
              );
            }),
          )}

          {/* Basic block nodes */}
          {blocks.map((b) => {
            const isActive = currentRip >= b.startAddr && currentRip <= b.endAddr;
            const visible = b.instructions.slice(0, 6);
            return (
              <g
                key={b.id}
                onClick={() => onJumpToLine(b.startLine)}
                className="cursor-pointer"
              >
                <rect
                  x={b.x}
                  y={b.y}
                  width={b.width}
                  height={b.height}
                  rx={2}
                  fill="var(--bg-surface)"
                  stroke={isActive ? '#34d399' : b.executed ? '#3b82f6' : 'var(--border-hairline)'}
                  strokeWidth={isActive ? 2 : 1}
                />
                <rect
                  x={b.x}
                  y={b.y}
                  width={b.width}
                  height={20}
                  rx={2}
                  fill={isActive ? 'rgba(16,185,129,0.22)' : 'var(--bg-elevated)'}
                />
                <text
                  x={b.x + 7}
                  y={b.y + 13}
                  fill="var(--syn-label)"
                  fontSize="10"
                  fontWeight="600"
                >
                  {b.label.slice(0, 20)}
                </text>
                <text
                  x={b.x + b.width - 7}
                  y={b.y + 13}
                  fill="var(--text-muted)"
                  fontSize="9.5"
                  textAnchor="end"
                >
                  {formatHex64(b.startAddr, 6)}
                </text>
                {visible.map((ins, i) => {
                  const mn = ins.repPrefix ? `${ins.repPrefix} ${ins.mnemonic}` : ins.mnemonic;
                  const txt = `${mn} ${ins.operandsRaw}`.slice(0, 30);
                  return (
                    <text
                      key={`${ins.address}-${i}`}
                      x={b.x + 7}
                      y={b.y + 32 + i * 14}
                      fill={ins.address === currentRip ? '#34d399' : 'var(--text-primary)'}
                      fontSize="10"
                    >
                      {txt}
                    </text>
                  );
                })}
                {b.instructions.length > 6 && (
                  <text
                    x={b.x + 7}
                    y={b.y + 32 + 6 * 14}
                    fill="var(--text-muted)"
                    fontSize="9.5"
                  >
                    … +{b.instructions.length - 6} more
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
