import React, { useMemo, useState } from 'react';
import { GitBranch, RotateCcw, Search, ZoomIn, ZoomOut } from 'lucide-react';
import { CompiledProgram } from '../engine/types';
import { buildCallGraph, CallGraphNode } from '../engine/callGraph';

interface CallGraphPanelProps {
  program: CompiledProgram | null;
  currentLine: number | null;
  onJumpToLine?: (line: number) => void;
}

const NODE_W = 164;
const NODE_H = 54;
const COL_GAP = 42;
const ROW_GAP = 68;
const PAD_X = 36;
const PAD_Y = 34;

export const CallGraphPanel: React.FC<CallGraphPanelProps> = ({
  program,
  currentLine,
  onJumpToLine,
}) => {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  const graph = useMemo(() => buildCallGraph(program, currentLine), [program, currentLine]);

  const layout = useMemo(() => {
    const byRank = new Map<number, CallGraphNode[]>();
    for (const n of graph.nodes) {
      const list = byRank.get(n.rank) ?? [];
      list.push(n);
      byRank.set(n.rank, list);
    }
    const ranks = Array.from(byRank.keys()).sort((a, b) => a - b);
    const maxCols = Math.max(1, ...Array.from(byRank.values()).map((arr) => arr.length));
    const width = Math.max(460, PAD_X * 2 + maxCols * NODE_W + (maxCols - 1) * COL_GAP);
    const height = Math.max(240, PAD_Y * 2 + ranks.length * NODE_H + Math.max(0, ranks.length - 1) * ROW_GAP);

    const pos = new Map<string, { x: number; y: number; cx: number; cy: number }>();
    for (let r = 0; r < ranks.length; r++) {
      const row = byRank.get(ranks[r]) ?? [];
      const rowW = row.length * NODE_W + (row.length - 1) * COL_GAP;
      const startX = (width - rowW) / 2;
      const y = PAD_Y + r * (NODE_H + ROW_GAP);
      row.forEach((n, idx) => {
        const x = startX + idx * (NODE_W + COL_GAP);
        pos.set(n.id, { x, y, cx: x + NODE_W / 2, cy: y + NODE_H / 2 });
      });
    }
    return { width, height, pos };
  }, [graph]);

  const matchQuery = search.trim().toLowerCase();
  const selectedNode = graph.nodes.find((n) => n.id === selectedId) ?? null;

  if (!program || graph.nodes.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[var(--bg-surface)] p-6 text-center text-xs text-[var(--text-muted)]">
        <GitBranch className="h-6 w-6 opacity-40" />
        <div>Assemble a program to visualize its inter-procedural call graph, recursion depth, and unreachable functions.</div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Compact metrics & toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-1.5 h-3 w-3 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter functions…"
            className="w-32 border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-0.5 pl-6 pr-1.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
          <span>
            <strong className="text-[var(--text-primary)]">{graph.nodes.length}</strong> fn
          </span>
          <span>
            <strong className="text-[var(--text-primary)]">{graph.totalCalls}</strong> calls
          </span>
          <span>
            depth <strong className="text-sky-400">{graph.maxDepth}</strong>
          </span>
          <span className={graph.cycles.length > 0 ? 'text-rose-400' : ''}>
            <strong>{graph.cycles.length}</strong> recursive
          </span>
          {graph.indirectCalls > 0 && (
            <span className="text-amber-400">
              <strong>{graph.indirectCalls}</strong> indirect
            </span>
          )}
          {graph.unreachableCount > 0 && (
            <span className="text-amber-400/80">
              <strong>{graph.unreachableCount}</strong> unused
            </span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            title="Zoom out"
          >
            <ZoomOut className="h-3 w-3" />
          </button>
          <span className="w-9 text-center font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            title="Zoom in"
          >
            <ZoomIn className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            title="Reset zoom"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Interactive SVG graph canvas */}
      <div className="flex-1 overflow-auto bg-[var(--bg-terminal)] p-2">
        <svg
          width={Math.round(layout.width * zoom)}
          height={Math.round(layout.height * zoom)}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="mx-auto block select-none"
        >
          <defs>
            <marker id="cg-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
              <polygon points="0 0, 8 3, 0 6" fill="#64748b" />
            </marker>
            <marker id="cg-arrow-rec" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
              <polygon points="0 0, 8 3, 0 6" fill="#f43f5e" />
            </marker>
            <marker id="cg-arrow-ind" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
              <polygon points="0 0, 8 3, 0 6" fill="#f59e0b" />
            </marker>
            <marker id="cg-arrow-tail" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
              <polygon points="0 0, 8 3, 0 6" fill="#38bdf8" />
            </marker>
          </defs>

          {/* Edges */}
          {graph.edges.map((e, idx) => {
            const p1 = layout.pos.get(e.from);
            const p2 = layout.pos.get(e.to);
            if (!p1 || !p2) return null;

            const isHighlighted = selectedId === e.from || selectedId === e.to;
            const dimmed = Boolean(selectedId && !isHighlighted);
            const stroke = e.isRecursiveEdge
              ? '#f43f5e'
              : e.kind === 'indirect'
                ? '#f59e0b'
                : e.kind === 'tail'
                  ? '#38bdf8'
                  : '#64748b';
            const marker = e.isRecursiveEdge
              ? 'url(#cg-arrow-rec)'
              : e.kind === 'indirect'
                ? 'url(#cg-arrow-ind)'
                : e.kind === 'tail'
                  ? 'url(#cg-arrow-tail)'
                  : 'url(#cg-arrow)';

            if (e.from === e.to) {
              // Self-recursion loop on right side of node
              const sx = p1.x + NODE_W;
              const sy = p1.cy - 10;
              const ex = p1.x + NODE_W;
              const ey = p1.cy + 10;
              return (
                <g key={idx} opacity={dimmed ? 0.2 : 1}>
                  <path
                    d={`M ${sx} ${sy} C ${sx + 34} ${sy - 24}, ${ex + 34} ${ey + 24}, ${ex} ${ey}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={1.6}
                    markerEnd={marker}
                  />
                  <text
                    x={sx + 24}
                    y={p1.cy + 3}
                    fontSize="9"
                    fontFamily="ui-monospace, monospace"
                    fill="#fda4af"
                  >
                    self{e.count > 1 ? ` ×${e.count}` : ''}
                  </text>
                </g>
              );
            }

            const goingDown = p2.y >= p1.y;
            const x1 = p1.cx;
            const y1 = goingDown ? p1.y + NODE_H : p1.y;
            const x2 = p2.cx;
            const y2 = goingDown ? p2.y : p2.y + NODE_H;
            const dy = Math.max(36, Math.abs(y2 - y1) * 0.52);
            const curveXOffset = e.isRecursiveEdge && !goingDown ? 44 : 0;
            const d = `M ${x1} ${y1} C ${x1 + curveXOffset} ${goingDown ? y1 + dy : y1 - dy}, ${x2 + curveXOffset} ${goingDown ? y2 - dy : y2 + dy}, ${x2} ${y2}`;

            return (
              <g key={idx} opacity={dimmed ? 0.18 : 0.95}>
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isHighlighted ? 2.1 : 1.4}
                  strokeDasharray={e.kind === 'indirect' || e.kind === 'tail' ? '4 3' : undefined}
                  markerEnd={marker}
                />
                {e.count > 1 && (
                  <text
                    x={(x1 + x2) / 2 + curveXOffset * 0.5}
                    y={(y1 + y2) / 2 - 4}
                    textAnchor="middle"
                    fontSize="9"
                    fontFamily="ui-monospace, monospace"
                    fill={stroke}
                  >
                    ×{e.count}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {graph.nodes.map((n) => {
            const p = layout.pos.get(n.id);
            if (!p) return null;
            const isActive = graph.activeNodeId === n.id;
            const isSelected = selectedId === n.id;
            const matches = !matchQuery || n.name.toLowerCase().includes(matchQuery);
            const border = isActive
              ? '#10b981'
              : n.isRecursive
                ? '#f43f5e'
                : n.isEntry
                  ? '#38bdf8'
                  : n.isSynthetic
                    ? '#f59e0b'
                    : n.isUnreachable
                      ? '#78716c'
                      : '#475569';
            const fill = isActive
              ? 'rgba(16, 185, 129, 0.14)'
              : isSelected
                ? 'rgba(56, 189, 248, 0.14)'
                : n.isRecursive
                  ? 'rgba(244, 63, 94, 0.08)'
                  : 'rgba(15, 23, 42, 0.9)';

            return (
              <g
                key={n.id}
                opacity={matches ? 1 : 0.25}
                style={{ cursor: n.isSynthetic ? 'default' : 'pointer' }}
                onClick={() => {
                  setSelectedId((prev) => (prev === n.id ? null : n.id));
                  if (!n.isSynthetic && n.line > 0) onJumpToLine?.(n.line);
                }}
              >
                <rect
                  x={p.x}
                  y={p.y}
                  width={NODE_W}
                  height={NODE_H}
                  rx={4}
                  fill={fill}
                  stroke={border}
                  strokeWidth={isActive || isSelected ? 2.2 : 1.2}
                  strokeDasharray={n.isUnreachable || n.isSynthetic ? '4 2' : undefined}
                />
                <text
                  x={p.x + 10}
                  y={p.y + 19}
                  fontSize="11.5"
                  fontWeight={600}
                  fontFamily="ui-monospace, monospace"
                  fill="#f1f5f9"
                >
                  {n.name.length > 18 ? n.name.slice(0, 17) + '…' : n.name}
                </text>
                <text
                  x={p.x + 10}
                  y={p.y + 34}
                  fontSize="9.5"
                  fontFamily="ui-monospace, monospace"
                  fill="#94a3b8"
                >
                  {n.isSynthetic
                    ? n.id === '<indirect>'
                      ? 'dynamic call target'
                      : 'extern / unresolved'
                    : `0x${n.address.toString(16)} · ${n.instrCount} insn`}
                </text>
                <text
                  x={p.x + 10}
                  y={p.y + 47}
                  fontSize="8.5"
                  fontFamily="ui-monospace, monospace"
                  fill={n.isRecursive ? '#fda4af' : n.isEntry ? '#7dd3fc' : n.isUnreachable ? '#fcd34d' : '#64748b'}
                >
                  {[
                    n.isEntry ? 'ENTRY' : '',
                    n.isRecursive ? 'RECURSIVE' : '',
                    n.isLeaf && !n.isSynthetic ? 'LEAF' : '',
                    n.isUnreachable ? 'UNUSED' : '',
                    `in:${n.inDegree} out:${n.outDegree}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected function details bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5 font-mono text-[10px] text-[var(--text-muted)]">
        {selectedNode ? (
          <>
            <span className="text-[var(--text-primary)]">
              <strong>{selectedNode.name}</strong>
              {!selectedNode.isSynthetic && (
                <>
                  {' '}· line {selectedNode.line}–{selectedNode.endLine} · {selectedNode.codeBytes} B
                  {selectedNode.sourceFile ? ` · ${selectedNode.sourceFile}` : ''}
                </>
              )}
            </span>
            <span>
              in {selectedNode.inDegree} / out {selectedNode.outDegree}
              {selectedNode.isRecursive ? ' · cycle detected' : ''}
            </span>
          </>
        ) : (
          <>
            <span>Click a function node to highlight edges &amp; jump to source.</span>
            <span className="flex items-center gap-3">
              <span className="text-slate-400">— direct</span>
              <span className="text-sky-400">-- tail</span>
              <span className="text-amber-400">-- indirect</span>
              <span className="text-rose-400">— recursive</span>
            </span>
          </>
        )}
      </div>
    </div>
  );
};
