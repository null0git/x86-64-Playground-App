import React, { useMemo, useRef, useState } from 'react';
import {
  X,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Trash2,
  Play,
  Download,
  Upload,
  Cpu,
  Binary,
  Code2,
  Blocks,
  Zap,
  AlertTriangle,
  CheckCircle2,
  ArrowRightToLine,
} from 'lucide-react';
import {
  NODE_CATALOG,
  SUPPORTED_ASM_MNEMONICS,
  StudioMode,
  VisualNode,
  VisualProject,
  VisualWire,
  getNodeDef,
} from '../engine/visual/catalog';
import {
  LogicSimState,
  createLogicSimState,
  evaluateLogicCircuit,
} from '../engine/visual/logicSim';
import { compileVisualProject, createStarterProject } from '../engine/visual/ir';

interface VisualStudioModalProps {
  open: boolean;
  onClose: () => void;
  onSendToEditor: (name: string, asm: string) => void;
}

const MODE_META: { id: StudioMode; label: string; icon: React.ReactNode }[] = [
  { id: 'logic', label: 'Digital Logic', icon: <Binary className="h-3.5 w-3.5" /> },
  { id: 'asm', label: 'ASM Builder', icon: <Code2 className="h-3.5 w-3.5" /> },
  { id: 'highlevel', label: 'High-Level', icon: <Blocks className="h-3.5 w-3.5" /> },
  { id: 'cpu', label: 'CPU Datapath', icon: <Cpu className="h-3.5 w-3.5" /> },
];

const HEADER_H = 26;
const PIN_ROW_H = 20;

function pinY(idx: number): number {
  return HEADER_H + 12 + idx * PIN_ROW_H;
}

function getPinCoords(node: VisualNode, pinId: string): { x: number; y: number } {
  const def = getNodeDef(node.type);
  const inIdx = def.inputs.findIndex((p) => p.id === pinId);
  if (inIdx >= 0) return { x: node.x, y: node.y + pinY(inIdx) };
  const outIdx = def.outputs.findIndex((p) => p.id === pinId);
  if (outIdx >= 0) return { x: node.x + def.width, y: node.y + pinY(outIdx) };
  return { x: node.x + def.width / 2, y: node.y + HEADER_H };
}

export const VisualStudioModal: React.FC<VisualStudioModalProps> = ({
  open,
  onClose,
  onSendToEditor,
}) => {
  const [projects, setProjects] = useState<Record<StudioMode, VisualProject>>(() => ({
    logic: createStarterProject('logic'),
    asm: createStarterProject('asm'),
    highlevel: createStarterProject('highlevel'),
    cpu: createStarterProject('cpu'),
  }));
  const [mode, setMode] = useState<StudioMode>('logic');
  const [historyPast, setHistoryPast] = useState<VisualProject[]>([]);
  const [historyFuture, setHistoryFuture] = useState<VisualProject[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showAllParts, setShowAllParts] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 20, y: 20 });
  const [connecting, setConnecting] = useState<{ fromNode: string; fromPin: string } | null>(null);
  const [mouseWorld, setMouseWorld] = useState({ x: 0, y: 0 });
  const [simState, setSimState] = useState<LogicSimState>(() => createLogicSimState());
  const [rightTab, setRightTab] = useState<'props' | 'nasm' | 'ir'>('nasm');
  const dragRef = useRef<{ kind: 'node'; id: string; dx: number; dy: number } | { kind: 'pan'; sx: number; sy: number; ox: number; oy: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const project = projects[mode];

  const updateProject = (updater: (p: VisualProject) => VisualProject, recordHistory = true) => {
    setProjects((prev) => {
      const cur = prev[mode];
      const next = updater(cur);
      if (recordHistory) {
        setHistoryPast((h) => [...h.slice(-24), cur]);
        setHistoryFuture([]);
      }
      return { ...prev, [mode]: next };
    });
  };

  const liveSim = useMemo(
    () => evaluateLogicCircuit(project.nodes, project.wires, simState, false),
    [project.nodes, project.wires, simState],
  );

  const compileRes = useMemo(() => compileVisualProject(project), [project]);

  const highlightedRange = useMemo(() => {
    if (!selectedNodeId) return null;
    return compileRes.sourceMap.find((r) => r.nodeId === selectedNodeId) ?? null;
  }, [compileRes.sourceMap, selectedNodeId]);

  const selectedNode = project.nodes.find((n) => n.id === selectedNodeId) ?? null;

  const paletteItems = useMemo(
    () => (showAllParts ? NODE_CATALOG : NODE_CATALOG.filter((d) => d.modes.includes(mode))),
    [mode, showAllParts],
  );

  if (!open) return null;

  const handleUndo = () => {
    if (historyPast.length === 0) return;
    const prev = historyPast[historyPast.length - 1];
    setHistoryFuture((f) => [project, ...f]);
    setHistoryPast((h) => h.slice(0, -1));
    setProjects((all) => ({ ...all, [mode]: prev }));
  };

  const handleRedo = () => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    setHistoryPast((h) => [...h, project]);
    setHistoryFuture((f) => f.slice(1));
    setProjects((all) => ({ ...all, [mode]: next }));
  };

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  const addNode = (type: string) => {
    const def = getNodeDef(type);
    const id = `${type.toLowerCase()}_${Math.random().toString(36).slice(2, 6)}`;
    const idx = project.nodes.length;
    const node: VisualNode = {
      id,
      type,
      label: def.label,
      x: 60 + (idx % 4) * 180,
      y: 60 + Math.floor(idx / 4) * 120,
      bitWidth: def.defaultBitWidth,
      props: { ...def.defaultProps },
    };
    updateProject((p) => ({ ...p, nodes: [...p.nodes, node] }));
    setSelectedNodeId(id);
  };

  const deleteNode = (id: string) => {
    updateProject((p) => ({
      ...p,
      nodes: p.nodes.filter((n) => n.id !== id),
      wires: p.wires.filter((w) => w.fromNode !== id && w.toNode !== id),
    }));
    if (selectedNodeId === id) setSelectedNodeId(null);
  };

  const handlePinClick = (nodeId: string, pinId: string, dir: 'in' | 'out') => {
    if (dir === 'out') {
      setConnecting({ fromNode: nodeId, fromPin: pinId });
      return;
    }
    if (connecting && connecting.fromNode !== nodeId) {
      const exists = project.wires.some(
        (w) => w.fromNode === connecting.fromNode && w.fromPin === connecting.fromPin && w.toNode === nodeId && w.toPin === pinId,
      );
      if (!exists) {
        const wire: VisualWire = {
          id: `w_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          fromNode: connecting.fromNode,
          fromPin: connecting.fromPin,
          toNode: nodeId,
          toPin: pinId,
        };
        updateProject((p) => ({
          ...p,
          // Replace existing wire on same input pin (single driver)
          wires: [...p.wires.filter((w) => !(w.toNode === nodeId && w.toPin === pinId)), wire],
        }));
      }
      setConnecting(null);
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.x64visual.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as VisualProject;
        if (parsed && Array.isArray(parsed.nodes) && Array.isArray(parsed.wires)) {
          setProjects((all) => ({ ...all, [mode]: { ...parsed, mode } }));
        }
      } catch {
        // ignore invalid json
      }
    };
    reader.readAsText(file);
  };

  const asmLines = compileRes.asm.split('\n');

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Studio Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 pr-2 border-r border-[var(--border-hairline)]">
            <Blocks className="h-4 w-4 text-[var(--accent)]" />
            <span className="text-xs font-semibold">Visual-to-NASM Studio</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {MODE_META.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMode(m.id);
                  setSelectedNodeId(null);
                  setConnecting(null);
                }}
                className={`inline-flex items-center gap-1.5 border px-2 py-1 text-[11px] font-medium ${
                  mode === m.id
                    ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {m.icon}
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSimState((s) => evaluateLogicCircuit(project.nodes, project.wires, s, true))}
            className="inline-flex items-center gap-1 border border-amber-500/50 bg-amber-500/15 px-2 py-1 font-mono text-[10.5px] text-amber-300 hover:bg-amber-500/25"
            title="Pulse clock for flip-flops, counters, and CPU registers"
          >
            <Zap className="h-3 w-3" />
            CLK Pulse ({simState.tickCount})
          </button>
          <select
            value={project.abi}
            onChange={(e) => updateProject((p) => ({ ...p, abi: e.target.value as 'sysv' | 'win64' }))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-1 font-mono text-[10.5px] outline-none"
            title="Calling convention"
          >
            <option value="sysv">SysV AMD64</option>
            <option value="win64">Windows x64</option>
          </select>
          <label className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 text-[10.5px] cursor-pointer">
            <input
              type="checkbox"
              checked={project.optimize}
              onChange={(e) => updateProject((p) => ({ ...p, optimize: e.target.checked }))}
              className="accent-[var(--accent)]"
            />
            Opt
          </label>
          <button
            type="button"
            onClick={handleUndo}
            disabled={historyPast.length === 0}
            className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1 disabled:opacity-35"
            title="Undo"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyFuture.length === 0}
            className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1 disabled:opacity-35"
            title="Redo"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1"
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.1).toFixed(2))))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1"
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1"
            title="Export project JSON"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1"
            title="Import project JSON"
          >
            <Upload className="h-3.5 w-3.5" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportJson(f);
              e.currentTarget.value = '';
            }}
          />
          <button
            type="button"
            disabled={!compileRes.ok}
            onClick={() => {
              onSendToEditor(`${mode}_studio.asm`, compileRes.asm);
              onClose();
            }}
            className="inline-flex items-center gap-1 border border-[var(--accent)] bg-[var(--accent)] px-2.5 py-1 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <Play className="h-3 w-3" />
            Send to Editor
          </button>
          <button
            type="button"
            onClick={onClose}
            className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-1 hover:bg-[var(--bg-hover)]"
            title="Close Studio"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main 3-column IDE body */}
      <div className="grid min-h-0 flex-1 grid-cols-[190px_1fr_310px] overflow-hidden">
        {/* Left: Component Palette */}
        <div className="flex flex-col overflow-hidden border-r border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-2.5 py-1.5 text-[10.5px]">
            <span className="font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Components</span>
            <label className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={showAllParts}
                onChange={(e) => setShowAllParts(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              All
            </label>
          </div>
          <div className="flex-1 overflow-auto p-1.5 space-y-1">
            {paletteItems.map((item) => (
              <button
                key={item.type}
                type="button"
                onClick={() => addNode(item.type)}
                className="flex w-full flex-col border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 px-2 py-1.5 text-left hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]/50"
                title={item.summary}
              >
                <span className="text-[11px] font-medium text-[var(--text-primary)]">{item.label}</span>
                <span className="font-mono text-[9px] uppercase text-[var(--text-muted)]">{item.category} · {item.defaultBitWidth}b</span>
              </button>
            ))}
          </div>
        </div>

        {/* Center: Interactive Node & Wire Canvas */}
        <div
          ref={canvasRef}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).dataset?.canvasBg === '1') {
              setSelectedNodeId(null);
              setConnecting(null);
              dragRef.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
            }
          }}
          onMouseMove={(e) => {
            const w = toWorld(e.clientX, e.clientY);
            setMouseWorld(w);
            const drag = dragRef.current;
            if (!drag) return;
            if (drag.kind === 'pan') {
              setPan({ x: drag.ox + (e.clientX - drag.sx), y: drag.oy + (e.clientY - drag.sy) });
            } else {
              updateProject(
                (p) => ({
                  ...p,
                  nodes: p.nodes.map((n) =>
                    n.id === drag.id ? { ...n, x: Math.round(w.x - drag.dx), y: Math.round(w.y - drag.dy) } : n,
                  ),
                }),
                false,
              );
            }
          }}
          onMouseUp={() => {
            dragRef.current = null;
          }}
          className="relative overflow-hidden bg-[var(--bg-terminal)] select-none"
          style={{
            backgroundImage: 'radial-gradient(circle, rgba(130,140,155,0.22) 1px, transparent 1px)',
            backgroundSize: `${20 * zoom}px ${20 * zoom}px`,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
          data-canvas-bg="1"
        >
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
              position: 'absolute',
              inset: 0,
            }}
            data-canvas-bg="1"
          >
            {/* Auto-routed SVG Wires */}
            <svg className="pointer-events-none absolute inset-0 overflow-visible" width="1" height="1">
              {project.wires.map((w) => {
                const fn = project.nodes.find((n) => n.id === w.fromNode);
                const tn = project.nodes.find((n) => n.id === w.toNode);
                if (!fn || !tn) return null;
                const p1 = getPinCoords(fn, w.fromPin);
                const p2 = getPinCoords(tn, w.toPin);
                const dx = Math.max(40, Math.abs(p2.x - p1.x) * 0.5);
                const val = liveSim.pinValues[`${w.fromNode}:${w.fromPin}`];
                const isHigh = val !== undefined && val !== 0n;
                const isFlow = w.fromPin.includes('Out') || w.toPin === 'flowIn';
                return (
                  <path
                    key={w.id}
                    d={`M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`}
                    fill="none"
                    stroke={isFlow ? '#60a5fa' : isHigh ? '#4ade80' : '#475569'}
                    strokeWidth={isFlow ? 2.2 : isHigh ? 2.4 : 1.7}
                    className="pointer-events-auto cursor-pointer hover:stroke-rose-400"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      updateProject((p) => ({ ...p, wires: p.wires.filter((x) => x.id !== w.id) }));
                    }}
                  />
                );
              })}
              {connecting && (() => {
                const fn = project.nodes.find((n) => n.id === connecting.fromNode);
                if (!fn) return null;
                const p1 = getPinCoords(fn, connecting.fromPin);
                const dx = Math.max(30, Math.abs(mouseWorld.x - p1.x) * 0.5);
                return (
                  <path
                    d={`M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${mouseWorld.x - dx} ${mouseWorld.y}, ${mouseWorld.x} ${mouseWorld.y}`}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                  />
                );
              })()}
            </svg>

            {/* Draggable Nodes */}
            {project.nodes.map((node) => {
              const def = getNodeDef(node.type);
              const isSel = node.id === selectedNodeId;
              const rows = Math.max(def.inputs.length, def.outputs.length, 1);
              const bodyH = rows * PIN_ROW_H + 14;
              const ledVal = node.type === 'PROBE_LED' ? (liveSim.pinValues[`${node.id}:in`] ?? 0n) : null;
              return (
                <div
                  key={node.id}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    const w = toWorld(e.clientX, e.clientY);
                    setSelectedNodeId(node.id);
                    setRightTab('props');
                    dragRef.current = { kind: 'node', id: node.id, dx: w.x - node.x, dy: w.y - node.y };
                  }}
                  style={{ left: node.x, top: node.y, width: def.width }}
                  className={`absolute border bg-[var(--bg-surface)] shadow-lg cursor-grab active:cursor-grabbing ${
                    isSel ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/50' : 'border-[var(--border-hairline)]'
                  }`}
                >
                  {/* Node header */}
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-[10.5px] font-semibold" style={{ height: HEADER_H }}>
                    <span className="truncate">{node.label}</span>
                    {node.type === 'INPUT_SW' ? (
                      <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => {
                          const next = node.bitWidth === 1 ? (Number(node.props.value) ? 0 : 1) : ((Number(node.props.value) + 1) % 256);
                          updateProject((p) => ({
                            ...p,
                            nodes: p.nodes.map((n) => (n.id === node.id ? { ...n, props: { ...n.props, value: next } } : n)),
                          }));
                        }}
                        className={`px-1 font-mono text-[9.5px] border ${
                          Number(node.props.value) ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300' : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
                        }`}
                      >
                        {String(node.props.value)}
                      </button>
                    ) : ledVal !== null ? (
                      <span className={`font-mono text-[9.5px] ${ledVal !== 0n ? 'text-emerald-400' : 'text-[var(--text-muted)]'}`}>
                        {ledVal !== 0n ? `● ${ledVal.toString()}` : '○ 0'}
                      </span>
                    ) : (
                      <span className="font-mono text-[9px] text-[var(--text-muted)]">{node.bitWidth}b</span>
                    )}
                  </div>

                  {/* Pins */}
                  <div className="relative font-mono text-[9.5px]" style={{ height: bodyH }}>
                    {def.inputs.map((pin, idx) => (
                      <div key={pin.id} className="absolute left-0 flex items-center" style={{ top: pinY(idx) - HEADER_H - 7 }}>
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => handlePinClick(node.id, pin.id, 'in')}
                          className={`-ml-[6px] h-3 w-3 rounded-full border ${
                            connecting ? 'border-sky-400 bg-sky-500/40 scale-110' : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)]'
                          }`}
                          title={`Input pin ${pin.label}`}
                        />
                        <span className="ml-1 text-[var(--text-secondary)]">{pin.label}</span>
                      </div>
                    ))}
                    {def.outputs.map((pin, idx) => {
                      const val = liveSim.pinValues[`${node.id}:${pin.id}`];
                      const active = val !== undefined && val !== 0n;
                      return (
                        <div key={pin.id} className="absolute right-0 flex items-center" style={{ top: pinY(idx) - HEADER_H - 7 }}>
                          <span className={`mr-1 ${active ? 'text-emerald-400' : 'text-[var(--text-secondary)]'}`}>
                            {pin.label}{val !== undefined && mode !== 'highlevel' ? `:${val.toString()}` : ''}
                          </span>
                          <button
                            type="button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={() => handlePinClick(node.id, pin.id, 'out')}
                            className={`-mr-[6px] h-3 w-3 rounded-full border ${
                              connecting?.fromNode === node.id && connecting?.fromPin === pin.id
                                ? 'border-sky-300 bg-sky-400'
                                : active
                                  ? 'border-emerald-400 bg-emerald-500/40'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent)]'
                            }`}
                            title={`Output pin ${pin.label}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live Logic Warnings badge */}
          {(liveSim.warnings.length > 0 || compileRes.diagnostics.length > 0) && (
            <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex flex-col gap-1 font-mono text-[10px]">
              {[...liveSim.warnings, ...compileRes.diagnostics.map((d) => d.message)].slice(0, 3).map((w, i) => (
                <div key={i} className="inline-flex w-fit items-center gap-1.5 border border-amber-500/50 bg-black/80 px-2 py-1 text-amber-300">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  {w}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Inspector / NASM / IR */}
        <div className="flex flex-col overflow-hidden border-l border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[10.5px]">
            {(['props', 'nasm', 'ir'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setRightTab(t)}
                className={`flex-1 py-1.5 font-medium uppercase tracking-wide border-b-2 ${
                  rightTab === t ? 'border-[var(--accent)] text-[var(--text-primary)]' : 'border-transparent text-[var(--text-muted)]'
                }`}
              >
                {t === 'props' ? 'Props' : t === 'nasm' ? 'NASM' : 'IR / ABI'}
              </button>
            ))}
          </div>

          {rightTab === 'props' && (
            <div className="flex-1 overflow-auto p-3 space-y-2.5 text-[11px]">
              {!selectedNode ? (
                <div className="text-[var(--text-muted)]">Select a component on the canvas to edit its label, bit width (1–64), and properties. Click an output pin then an input pin to wire.</div>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase text-[var(--syn-dir)]">{selectedNode.type}</span>
                    <button
                      type="button"
                      onClick={() => deleteNode(selectedNode.id)}
                      className="inline-flex items-center gap-1 border border-rose-500/40 px-1.5 py-0.5 text-[10px] text-rose-400 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)]">Label</span>
                    <input
                      type="text"
                      value={selectedNode.label}
                      onChange={(e) =>
                        updateProject((p) => ({
                          ...p,
                          nodes: p.nodes.map((n) => (n.id === selectedNode.id ? { ...n, label: e.target.value } : n)),
                        }))
                      }
                      className="w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-xs outline-none"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)]">Bit Width (1–64)</span>
                    <input
                      type="number"
                      min={1}
                      max={64}
                      value={selectedNode.bitWidth}
                      onChange={(e) => {
                        const w = Math.max(1, Math.min(64, Number(e.target.value) || 1));
                        updateProject((p) => ({
                          ...p,
                          nodes: p.nodes.map((n) => (n.id === selectedNode.id ? { ...n, bitWidth: w } : n)),
                        }));
                      }}
                      className="w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-xs outline-none"
                    />
                  </label>
                  <div className="border-t border-[var(--border-hairline)] pt-2 space-y-2">
                    {Object.entries(selectedNode.props).map(([k, v]) => (
                      <label key={k} className="block space-y-1">
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">{k}</span>
                        {selectedNode.type === 'ASM_INSTR' && k === 'mnemonic' ? (
                          <select
                            value={String(v)}
                            onChange={(e) =>
                              updateProject((p) => ({
                                ...p,
                                nodes: p.nodes.map((n) =>
                                  n.id === selectedNode.id ? { ...n, props: { ...n.props, [k]: e.target.value } } : n,
                                ),
                              }))
                            }
                            className="w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-xs outline-none"
                          >
                            {SUPPORTED_ASM_MNEMONICS.map((mn) => (
                              <option key={mn} value={mn}>{mn}</option>
                            ))}
                          </select>
                        ) : typeof v === 'boolean' ? (
                          <input
                            type="checkbox"
                            checked={v}
                            onChange={(e) =>
                              updateProject((p) => ({
                                ...p,
                                nodes: p.nodes.map((n) =>
                                  n.id === selectedNode.id ? { ...n, props: { ...n.props, [k]: e.target.checked } } : n,
                                ),
                              }))
                            }
                            className="ml-2 accent-[var(--accent)]"
                          />
                        ) : (
                          <input
                            type="text"
                            value={String(v)}
                            onChange={(e) =>
                              updateProject((p) => ({
                                ...p,
                                nodes: p.nodes.map((n) =>
                                  n.id === selectedNode.id
                                    ? {
                                        ...n,
                                        props: {
                                          ...n.props,
                                          [k]: typeof v === 'number' ? Number(e.target.value) || 0 : e.target.value,
                                        },
                                      }
                                    : n,
                                ),
                              }))
                            }
                            className="w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-xs outline-none"
                          />
                        )}
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {rightTab === 'nasm' && (
            <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-terminal)]">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-2.5 py-1 text-[10px] font-mono">
                <span className={compileRes.ok ? 'inline-flex items-center gap-1 text-emerald-400' : 'text-rose-400'}>
                  {compileRes.ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                  {compileRes.ok ? 'Valid NASM' : `${compileRes.diagnostics.length} err`}
                </span>
                <span className="text-[var(--text-muted)]">
                  fold:{compileRes.foldedConstants} · frame:{compileRes.stackFrameSize}B
                </span>
              </div>
              <div className="flex-1 overflow-auto p-2 font-mono text-[10.5px] leading-[17px]">
                {asmLines.map((line, i) => {
                  const ln = i + 1;
                  const hi = highlightedRange && ln >= highlightedRange.startLine && ln <= highlightedRange.endLine;
                  return (
                    <div key={i} className={`flex whitespace-pre ${hi ? 'bg-[var(--accent)]/25' : ''}`}>
                      <span className="w-6 shrink-0 select-none pr-1.5 text-right text-[var(--text-muted)]">{ln}</span>
                      <span className="text-[var(--text-primary)]">{line}</span>
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={!compileRes.ok}
                onClick={() => {
                  onSendToEditor(`${mode}_studio.asm`, compileRes.asm);
                  onClose();
                }}
                className="flex shrink-0 items-center justify-center gap-1.5 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] py-2 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
              >
                <ArrowRightToLine className="h-3.5 w-3.5" />
                Open in Editor &amp; Debug / Export ELF64
              </button>
            </div>
          )}

          {rightTab === 'ir' && (
            <div className="flex-1 overflow-auto p-2.5 space-y-2.5 font-mono text-[10.5px]">
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase text-[var(--text-secondary)]">
                  Register Allocation ({project.abi.toUpperCase()})
                </div>
                {Object.keys(compileRes.regAlloc).length === 0 ? (
                  <div className="text-[var(--text-muted)]">(no allocated variables yet)</div>
                ) : (
                  <div className="space-y-0.5">
                    {Object.entries(compileRes.regAlloc).map(([k, r]) => (
                      <div key={k} className="flex justify-between border-b border-[var(--border-hairline)]/40 py-0.5">
                        <span className="text-[var(--syn-label)]">{k}</span>
                        <span className="text-[var(--syn-reg)]">→ {r}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase text-[var(--text-secondary)]">
                  Typed IR Nodes ({compileRes.ir.length})
                </div>
                <div className="space-y-1">
                  {compileRes.ir.map((node) => (
                    <div key={node.id} className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1.5">
                      <div className="text-[var(--syn-instr)]">
                        {node.op} <span className="text-[var(--text-muted)]">({node.bitWidth}b)</span>
                      </div>
                      <div className="text-[9.5px] text-[var(--text-secondary)] truncate">
                        {JSON.stringify(node.args)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
