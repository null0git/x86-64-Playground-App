import React, { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  CacheConfig,
  DEFAULT_CACHE_CONFIG,
  ReplacementPolicy,
  simulateCacheAndTlb,
} from '../engine/cacheSim';
import { MemAccessEvent } from '../engine/types';

interface CachePanelProps {
  getMemAccessLog: () => MemAccessEvent[];
  accessVersion: number;
  onClearAccessLog: () => void;
  onJumpToLine: (line: number) => void;
}

export const CachePanel: React.FC<CachePanelProps> = ({
  getMemAccessLog,
  accessVersion,
  onClearAccessLog,
  onJumpToLine,
}) => {
  const [config, setConfig] = useState<CacheConfig>(DEFAULT_CACHE_CONFIG);

  const result = useMemo(() => {
    const accesses = getMemAccessLog();
    return simulateCacheAndTlb(accesses, config);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getMemAccessLog, accessVersion, config]);

  const updateNum = (key: keyof CacheConfig, value: number) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Config strip */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-2 text-[10.5px]">
        <label className="flex items-center gap-1 text-[var(--text-muted)]">
          L1
          <select
            value={config.l1SizeBytes}
            onChange={(e) => updateNum('l1SizeBytes', Number(e.target.value))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono text-[var(--text-primary)] outline-none"
          >
            {[256, 512, 1024, 2048, 4096, 8192, 32768].map((sz) => (
              <option key={sz} value={sz}>
                {sz >= 1024 ? `${sz / 1024}KB` : `${sz}B`}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1 text-[var(--text-muted)]">
          Line
          <select
            value={config.lineSizeBytes}
            onChange={(e) => updateNum('lineSizeBytes', Number(e.target.value))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono text-[var(--text-primary)] outline-none"
          >
            {[16, 32, 64, 128].map((sz) => (
              <option key={sz} value={sz}>
                {sz}B
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1 text-[var(--text-muted)]">
          Way
          <select
            value={config.l1Assoc}
            onChange={(e) => updateNum('l1Assoc', Number(e.target.value))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono text-[var(--text-primary)] outline-none"
          >
            {[1, 2, 4, 8].map((w) => (
              <option key={w} value={w}>
                {w === 1 ? 'DM (1)' : `${w}-way`}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1 text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={config.l2Enabled}
            onChange={(e) => setConfig((p) => ({ ...p, l2Enabled: e.target.checked }))}
            className="accent-[var(--accent)]"
          />
          L2
          <select
            value={config.l2SizeBytes}
            disabled={!config.l2Enabled}
            onChange={(e) => updateNum('l2SizeBytes', Number(e.target.value))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono text-[var(--text-primary)] outline-none disabled:opacity-40"
          >
            {[2048, 4096, 8192, 16384, 65536].map((sz) => (
              <option key={sz} value={sz}>
                {sz / 1024}KB
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1 text-[var(--text-muted)]">
          TLB
          <select
            value={config.tlbEntries}
            onChange={(e) => updateNum('tlbEntries', Number(e.target.value))}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono text-[var(--text-primary)] outline-none"
          >
            {[4, 8, 16, 32, 64].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>

        <select
          value={config.policy}
          onChange={(e) =>
            setConfig((p) => ({ ...p, policy: e.target.value as ReplacementPolicy }))
          }
          className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono uppercase text-[var(--text-primary)] outline-none"
          title="Eviction replacement policy"
        >
          <option value="lru">LRU</option>
          <option value="fifo">FIFO</option>
        </select>

        <button
          type="button"
          onClick={onClearAccessLog}
          title="Clear recorded memory access trace"
          className="ml-auto inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <RotateCcw className="h-3 w-3" />
          Reset
        </button>
      </div>

      {/* Metrics & hotspots */}
      <div className="flex-1 overflow-auto p-3 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {/* L1 Card */}
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                L1 Data
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {result.l1.sets}×{result.l1.ways}
              </span>
            </div>
            <div className="mt-1 font-mono text-lg font-semibold text-emerald-400 tabular-nums">
              {result.l1.hitRate.toFixed(1)}%
              <span className="ml-1 text-[10.5px] font-normal text-[var(--text-muted)]">hit</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full bg-rose-500/35">
              <div
                className="h-full bg-emerald-400 transition-all"
                style={{ width: `${Math.min(100, result.l1.hitRate)}%` }}
              />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
              <span>Hits: {result.l1.hits}</span>
              <span>Miss: {result.l1.misses}</span>
              <span>Comp: {result.l1.compulsoryMisses}</span>
              <span className={result.l1.conflictMisses > 0 ? 'text-amber-400' : ''}>
                Conf: {result.l1.conflictMisses}
              </span>
            </div>
          </div>

          {/* L2 Card */}
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                L2 Unified
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {result.l2 ? `${result.l2.sets}×${result.l2.ways}` : 'OFF'}
              </span>
            </div>
            {result.l2 ? (
              <>
                <div className="mt-1 font-mono text-lg font-semibold text-sky-400 tabular-nums">
                  {result.l2.hitRate.toFixed(1)}%
                  <span className="ml-1 text-[10.5px] font-normal text-[var(--text-muted)]">hit</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full bg-rose-500/35">
                  <div
                    className="h-full bg-sky-400 transition-all"
                    style={{ width: `${Math.min(100, result.l2.hitRate)}%` }}
                  />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                  <span>Hits: {result.l2.hits}</span>
                  <span>Miss: {result.l2.misses}</span>
                  <span>Comp: {result.l2.compulsoryMisses}</span>
                  <span className={result.l2.conflictMisses > 0 ? 'text-amber-400' : ''}>
                    Conf: {result.l2.conflictMisses}
                  </span>
                </div>
              </>
            ) : (
              <div className="mt-3 text-[11px] text-[var(--text-muted)]">Disabled</div>
            )}
          </div>

          {/* TLB Card */}
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                D-TLB
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {result.tlb.entries} ent · 4K
              </span>
            </div>
            <div className="mt-1 font-mono text-lg font-semibold text-amber-400 tabular-nums">
              {result.tlb.hitRate.toFixed(1)}%
              <span className="ml-1 text-[10.5px] font-normal text-[var(--text-muted)]">hit</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full bg-rose-500/35">
              <div
                className="h-full bg-amber-400 transition-all"
                style={{ width: `${Math.min(100, result.tlb.hitRate)}%` }}
              />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
              <span>Hits: {result.tlb.hits}</span>
              <span>Miss: {result.tlb.misses}</span>
              <span className="col-span-2">Accesses: {result.totalAccesses}</span>
            </div>
          </div>
        </div>

        {/* Thrashing lines table */}
        <section>
          <div className="mb-1.5 flex items-center justify-between">
            <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Top Cache-Miss Source Lines
            </h4>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              {result.totalAccesses} tracked access{result.totalAccesses === 1 ? '' : 'es'}
            </span>
          </div>
          {result.hotLines.length === 0 ? (
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/30 px-3 py-2 text-xs text-[var(--text-muted)]">
              Run or step a program that reads/writes memory (e.g. <span className="font-mono">Cache Thrashing Demo</span>) to measure L1/L2/TLB misses.
            </div>
          ) : (
            <table className="w-full border-collapse font-mono text-[11px]">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-left text-[10px] text-[var(--text-muted)]">
                  <th className="py-1 pr-2 font-medium">Line</th>
                  <th className="py-1 pr-2 text-right font-medium">Access</th>
                  <th className="py-1 pr-2 text-right font-medium">L1 Miss</th>
                  <th className="py-1 pr-2 text-right font-medium">L2 Miss</th>
                  <th className="py-1 text-right font-medium">TLB Miss</th>
                </tr>
              </thead>
              <tbody>
                {result.hotLines.map((row) => {
                  const missRate = row.accesses > 0 ? Math.round((row.l1Misses / row.accesses) * 100) : 0;
                  return (
                    <tr
                      key={row.line}
                      onClick={() => onJumpToLine(row.line)}
                      title="Click to jump to line in editor"
                      className="cursor-pointer border-b border-[var(--border-hairline)]/40 hover:bg-[var(--bg-hover)]"
                    >
                      <td className="py-1 pr-2 text-[var(--syn-label)]">:{row.line}</td>
                      <td className="py-1 pr-2 text-right tabular-nums text-[var(--text-secondary)]">
                        {row.accesses}
                      </td>
                      <td
                        className={`py-1 pr-2 text-right tabular-nums ${
                          missRate >= 50 ? 'font-semibold text-rose-400' : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {row.l1Misses} ({missRate}%)
                      </td>
                      <td className="py-1 pr-2 text-right tabular-nums text-sky-400">
                        {row.l2Misses}
                      </td>
                      <td className="py-1 text-right tabular-nums text-amber-400">
                        {row.tlbMisses}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  );
};
