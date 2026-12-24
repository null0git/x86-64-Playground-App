import React, { useMemo, useState } from 'react';
import { Pause, Play, ZoomIn, ZoomOut, Trash2 } from 'lucide-react';
import { LogicSample } from '../engine/peripherals';

interface LogicAnalyzerPanelProps {
  samples: LogicSample[];
  leds: number;
  irqPending: number;
}

interface ChannelDef {
  bit: number;
  label: string;
  color: string;
}

const CHANNELS: ChannelDef[] = [
  { bit: 0, label: 'LED0', color: '#4ade80' },
  { bit: 1, label: 'LED1', color: '#38bdf8' },
  { bit: 2, label: 'LED2', color: '#fbbf24' },
  { bit: 3, label: 'BUZZ', color: '#f472b6' },
  { bit: 4, label: 'BTN0', color: '#a78bfa' },
  { bit: 5, label: 'PWM', color: '#fb923c' },
  { bit: 6, label: 'UART', color: '#22d3ee' },
  { bit: 7, label: 'IRQ', color: '#f87171' },
];

type TriggerMode = 'none' | 'rising' | 'falling';

export const LogicAnalyzerPanel: React.FC<LogicAnalyzerPanelProps> = ({ samples }) => {
  const [paused, setPaused] = useState(false);
  const [frozenSamples, setFrozenSamples] = useState<LogicSample[] | null>(null);
  const [zoom, setZoom] = useState(1);
  const [enabled, setEnabled] = useState<number>(0xff);
  const [triggerCh, setTriggerCh] = useState<number>(0);
  const [triggerMode, setTriggerMode] = useState<TriggerMode>('none');
  const [cursorA, setCursorA] = useState<number | null>(null);
  const [cursorB, setCursorB] = useState<number | null>(null);

  const activeSamples = paused && frozenSamples ? frozenSamples : samples;

  const visibleChannels = useMemo(
    () => CHANNELS.filter((ch) => (enabled & (1 << ch.bit)) !== 0),
    [enabled],
  );

  const triggerIndices = useMemo(() => {
    if (triggerMode === 'none' || activeSamples.length < 2) return [] as number[];
    const hits: number[] = [];
    for (let i = 1; i < activeSamples.length; i++) {
      const prev = (activeSamples[i - 1].mask >> triggerCh) & 1;
      const cur = (activeSamples[i].mask >> triggerCh) & 1;
      if (triggerMode === 'rising' && prev === 0 && cur === 1) hits.push(i);
      if (triggerMode === 'falling' && prev === 1 && cur === 0) hits.push(i);
    }
    return hits;
  }, [activeSamples, triggerCh, triggerMode]);

  const rowH = 22;
  const labelW = 54;
  const sampleW = Math.max(4, Math.round(10 * zoom));
  const chartW = Math.max(440, labelW + Math.max(activeSamples.length, 32) * sampleW);
  const chartH = Math.max(44, visibleChannels.length * rowH + 18);

  const handleTogglePause = () => {
    if (!paused) {
      setFrozenSamples([...samples]);
      setPaused(true);
    } else {
      setFrozenSamples(null);
      setPaused(false);
    }
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeSamples.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const idx = Math.max(0, Math.min(activeSamples.length - 1, Math.round((x - labelW) / sampleW)));
    if (cursorA === null || (cursorA !== null && cursorB !== null)) {
      setCursorA(idx);
      setCursorB(null);
    } else {
      setCursorB(idx);
    }
  };

  const deltaSteps =
    cursorA !== null && cursorB !== null && activeSamples[cursorA] && activeSamples[cursorB]
      ? Math.abs(activeSamples[cursorB].step - activeSamples[cursorA].step)
      : null;

  return (
    <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-2">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-2 font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          <span>Logic Analyzer &amp; Timing Scope</span>
          <span className="font-mono font-normal normal-case text-[var(--text-muted)]">
            {activeSamples.length} smp
          </span>
          {deltaSteps !== null && (
            <span className="font-mono normal-case text-sky-400">
              Δ {deltaSteps} step(s)
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1 font-mono">
          <select
            value={triggerCh}
            onChange={(e) => setTriggerCh(Number(e.target.value))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 text-[9.5px] outline-none"
            title="Trigger channel"
          >
            {CHANNELS.map((c) => (
              <option key={c.bit} value={c.bit}>{c.label}</option>
            ))}
          </select>
          <select
            value={triggerMode}
            onChange={(e) => setTriggerMode(e.target.value as TriggerMode)}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 text-[9.5px] outline-none"
            title="Edge trigger mode"
          >
            <option value="none">No Trig</option>
            <option value="rising">↑ Rising</option>
            <option value="falling">↓ Falling</option>
          </select>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            title="Zoom out"
          >
            <ZoomOut className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            title="Zoom in"
          >
            <ZoomIn className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={handleTogglePause}
            className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9.5px] ${
              paused
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {paused ? <Play className="h-2.5 w-2.5" /> : <Pause className="h-2.5 w-2.5" />}
            {paused ? 'Frozen' : 'Live'}
          </button>
          {(cursorA !== null || cursorB !== null) && (
            <button
              type="button"
              onClick={() => {
                setCursorA(null);
                setCursorB(null);
              }}
              className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[var(--text-muted)] hover:text-rose-400"
              title="Clear cursors"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Channel toggle strip */}
      <div className="flex flex-wrap items-center gap-1 font-mono text-[9.5px]">
        {CHANNELS.map((ch) => {
          const on = (enabled & (1 << ch.bit)) !== 0;
          return (
            <button
              key={ch.bit}
              type="button"
              onClick={() => setEnabled((mask) => mask ^ (1 << ch.bit))}
              className={`border px-1.5 py-0.5 transition-opacity ${
                on ? 'border-[var(--border-hairline)] bg-[var(--bg-surface)]' : 'border-transparent opacity-40'
              }`}
              style={{ color: ch.color }}
            >
              {ch.label}
            </button>
          );
        })}
        {triggerMode !== 'none' && (
          <span className="ml-auto text-[9.5px] text-amber-300">
            {triggerIndices.length} edge hit(s)
          </span>
        )}
      </div>

      {/* Scrolling SVG waveform scope */}
      <div className="overflow-x-auto border border-[var(--border-hairline)] bg-[#0b0d11]">
        <svg
          width={chartW}
          height={chartH}
          onClick={handleSvgClick}
          className="block cursor-crosshair select-none font-mono"
        >
          {/* Vertical sample grid */}
          {activeSamples.map((s, i) => {
            if (i % 4 !== 0) return null;
            const x = labelW + i * sampleW;
            return (
              <g key={`grid-${i}`}>
                <line x1={x} y1={0} x2={x} y2={chartH - 16} stroke="#1a1f29" strokeWidth={1} />
                <text x={x + 2} y={chartH - 4} fill="#64748b" fontSize={8}>
                  {s.step}
                </text>
              </g>
            );
          })}

          {/* Trigger edge markers */}
          {triggerIndices.map((idx) => {
            const x = labelW + idx * sampleW;
            return (
              <line
                key={`trig-${idx}`}
                x1={x}
                y1={0}
                x2={x}
                y2={chartH - 16}
                stroke="#f59e0b"
                strokeWidth={1}
                strokeDasharray="3 2"
                opacity={0.75}
              />
            );
          })}

          {/* Measurement cursors */}
          {cursorA !== null && (
            <line
              x1={labelW + cursorA * sampleW}
              y1={0}
              x2={labelW + cursorA * sampleW}
              y2={chartH - 16}
              stroke="#38bdf8"
              strokeWidth={1.2}
            />
          )}
          {cursorB !== null && (
            <line
              x1={labelW + cursorB * sampleW}
              y1={0}
              x2={labelW + cursorB * sampleW}
              y2={chartH - 16}
              stroke="#4ade80"
              strokeWidth={1.2}
            />
          )}

          {/* Channel waveforms */}
          {visibleChannels.map((ch, rowIdx) => {
            const topY = rowIdx * rowH + 4;
            const botY = rowIdx * rowH + rowH - 4;
            let d = '';
            activeSamples.forEach((s, i) => {
              const x = labelW + i * sampleW;
              const hi = (s.mask & (1 << ch.bit)) !== 0;
              const y = hi ? topY : botY;
              if (i === 0) {
                d += `M ${x} ${y}`;
              } else {
                const prevHi = (activeSamples[i - 1].mask & (1 << ch.bit)) !== 0;
                if (prevHi !== hi) {
                  d += ` L ${x} ${prevHi ? topY : botY} L ${x} ${y}`;
                } else {
                  d += ` L ${x} ${y}`;
                }
              }
            });
            return (
              <g key={ch.bit}>
                <line
                  x1={0}
                  y1={(rowIdx + 1) * rowH}
                  x2={chartW}
                  y2={(rowIdx + 1) * rowH}
                  stroke="#181c24"
                  strokeWidth={1}
                />
                <rect x={0} y={rowIdx * rowH} width={labelW - 2} height={rowH - 1} fill="#0e1117" />
                <text x={5} y={rowIdx * rowH + rowH / 2 + 3} fill={ch.color} fontSize={9.5} fontWeight={600}>
                  {ch.label}
                </text>
                {d && (
                  <path d={d} fill="none" stroke={ch.color} strokeWidth={1.5} strokeLinejoin="miter" />
                )}
              </g>
            );
          })}

          {activeSamples.length === 0 && (
            <text x={labelW + 12} y={chartH / 2} fill="#64748b" fontSize={10}>
              Step or run a hardware program to capture digital waveforms (click plot to place Δ cursors).
            </text>
          )}
        </svg>
      </div>
    </div>
  );
};
