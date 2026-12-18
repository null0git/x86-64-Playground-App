import React, { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  CPUSnapshot,
  CompiledProgram,
  GP_REGISTERS,
  MemoryWatchpoint,
  RegisterName,
  WatchItem,
} from '../engine/types';
import {
  formatHex64,
  formatXmmHex,
  getChangedRegisters,
  xmmToF32x4,
} from '../engine/emulator';
import { evalDebugExpr, formatWatchValue } from '../engine/expr';

type RegTab = 'gp' | 'xmm' | 'watch';

interface RegistersPanelProps {
  snapshot: CPUSnapshot;
  program: CompiledProgram | null;
  readBytes: (addr: bigint, count: number) => Uint8Array;
  onInspectAddress: (addr: bigint) => void;
  onEditRegister: (reg: RegisterName, value: bigint) => void;
  watchItems: WatchItem[];
  onAddWatch: (expr: string) => void;
  onRemoveWatch: (id: string) => void;
  breakpoints: Set<number>;
  breakpointConditions: Record<number, string>;
  onSetBreakpointCondition: (line: number, condition: string) => void;
  onRemoveBreakpoint: (line: number) => void;
  watchpoints: MemoryWatchpoint[];
  onAddWatchpoint: (addrExpr: string, size: number, mode: 'r' | 'w' | 'rw') => void;
  onToggleWatchpoint: (id: string) => void;
  onRemoveWatchpoint: (id: string) => void;
}

export const RegistersPanel: React.FC<RegistersPanelProps> = ({
  snapshot,
  program,
  readBytes,
  onInspectAddress,
  onEditRegister,
  watchItems,
  onAddWatch,
  onRemoveWatch,
  breakpoints,
  breakpointConditions,
  onSetBreakpointCondition,
  onRemoveBreakpoint,
  watchpoints,
  onAddWatchpoint,
  onToggleWatchpoint,
  onRemoveWatchpoint,
}) => {
  const [tab, setTab] = useState<RegTab>('gp');
  const [editing, setEditing] = useState<RegisterName | null>(null);
  const [draft, setDraft] = useState('');
  const [radix, setRadix] = useState<'hex' | 'dec'>('hex');
  const [xmmMode, setXmmMode] = useState<'f32' | 'ymm' | 'hex'>('f32');
  const [watchDraft, setWatchDraft] = useState('');
  const [wpAddr, setWpAddr] = useState('');
  const [wpSize, setWpSize] = useState(8);
  const [wpMode, setWpMode] = useState<'r' | 'w' | 'rw'>('w');

  const changed = useMemo(() => getChangedRegisters(snapshot), [snapshot]);

  const flagItems: { key: keyof typeof snapshot.flags; label: string; title: string }[] = [
    { key: 'cf', label: 'CF', title: 'Carry Flag (bit 0)' },
    { key: 'pf', label: 'PF', title: 'Parity Flag (bit 2)' },
    { key: 'af', label: 'AF', title: 'Adjust Flag (bit 4)' },
    { key: 'zf', label: 'ZF', title: 'Zero Flag (bit 6)' },
    { key: 'sf', label: 'SF', title: 'Sign Flag (bit 7)' },
    { key: 'of', label: 'OF', title: 'Overflow Flag (bit 11)' },
    { key: 'df', label: 'DF', title: 'Direction Flag (bit 10)' },
  ];

  const isPointer = (r: RegisterName, v: bigint): boolean =>
    (r === 'rsp' || r === 'rbp' || r === 'rip' || r === 'rsi' || r === 'rdi') && v >= 0x400000n;

  const commitEdit = (reg: RegisterName) => {
    const raw = draft.trim().replace(/_/g, '');
    if (raw) {
      try {
        const parsed = BigInt(raw);
        onEditRegister(reg, parsed);
      } catch {
        // Ignore invalid input
      }
    }
    setEditing(null);
  };

  const watchResults = useMemo(() => {
    if (tab !== 'watch') return [];
    return watchItems.map((w) => {
      const res = evalDebugExpr(w.expr, {
        regs: snapshot.regs,
        flags: snapshot.flags,
        symbols: program?.symbols,
        readBytes,
      });
      if (!res.ok) return { ...w, ok: false as const, error: res.error };
      const { valueHex, valueDec } = formatWatchValue(res.value);
      return { ...w, ok: true as const, valueHex, valueDec };
    });
  }, [tab, watchItems, snapshot, program, readBytes]);

  const sortedBreakpoints = useMemo(
    () => Array.from(breakpoints).sort((a, b) => a - b),
    [breakpoints],
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-surface)]">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2">
        <div className="flex items-center gap-0.5">
          {(
            [
              { id: 'gp', label: 'Registers' },
              { id: 'xmm', label: 'XMM' },
              {
                id: 'watch',
                label:
                  watchItems.length + sortedBreakpoints.length + watchpoints.length > 0
                    ? `Watch (${watchItems.length + sortedBreakpoints.length + watchpoints.length})`
                    : 'Watch',
              },
            ] as { id: RegTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`border-b-2 px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 pr-0.5">
          {tab === 'gp' && (
            <>
              <button
                type="button"
                onClick={() => setRadix((r) => (r === 'hex' ? 'dec' : 'hex'))}
                title="Toggle Hex / Decimal view"
                className="font-mono text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                {radix.toUpperCase()}
              </button>
              <span className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
                {formatHex64(snapshot.rflagsValue, 4)}
              </span>
            </>
          )}
          {tab === 'xmm' && (
            <button
              type="button"
              onClick={() =>
                setXmmMode((m) => (m === 'f32' ? 'ymm' : m === 'ymm' ? 'hex' : 'f32'))
              }
              title="Toggle 4×F32 (XMM) / 8×F32 (YMM AVX2) / HEX128 view"
              className="font-mono text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {xmmMode === 'f32' ? '4×F32' : xmmMode === 'ymm' ? 'YMM 8×F32' : 'HEX128'}
            </button>
          )}
        </div>
      </div>

      {/* GP Registers view */}
      {tab === 'gp' && (
        <div className="flex-1 overflow-auto p-1.5 font-mono text-[11.5px] leading-[19px]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2">
            {GP_REGISTERS.map((reg) => {
              const val = snapshot.regs[reg];
              const isChanged = changed.has(reg);
              const clickable = isPointer(reg, val);
              const isEd = editing === reg;
              const displayVal =
                radix === 'hex' ? formatHex64(val) : BigInt.asIntN(64, val).toString(10);

              return (
                <div
                  key={reg}
                  onClick={() => {
                    if (!isEd && clickable) onInspectAddress(val);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditing(reg);
                    setDraft(
                      radix === 'hex' ? formatHex64(val) : BigInt.asIntN(64, val).toString(10),
                    );
                  }}
                  title={
                    clickable
                      ? `Click to view in memory · Double-click to edit ${reg.toUpperCase()}`
                      : `${reg.toUpperCase()} = ${BigInt.asIntN(64, val).toString(10)} · Double-click to edit`
                  }
                  className={`flex w-full items-center justify-between gap-2 px-1.5 py-[2px] text-left transition-colors ${
                    clickable
                      ? 'cursor-pointer hover:bg-[var(--bg-hover)]'
                      : 'cursor-text hover:bg-[var(--bg-hover)]/50'
                  } ${isChanged ? 'bg-amber-400/12' : ''}`}
                >
                  <span className="w-8 shrink-0 font-semibold uppercase text-[var(--syn-reg)]">
                    {reg}
                  </span>
                  {isEd ? (
                    <input
                      autoFocus
                      type="text"
                      value={draft}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setDraft(e.target.value)}
                      onBlur={() => commitEdit(reg)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit(reg);
                        if (e.key === 'Escape') setEditing(null);
                      }}
                      aria-label={`Edit ${reg.toUpperCase()}`}
                      className="w-full min-w-0 border border-[var(--accent)] bg-[var(--bg-terminal)] px-1 py-0 text-right font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
                    />
                  ) : (
                    <span
                      className={`truncate tabular-nums ${
                        isChanged
                          ? 'font-semibold text-[var(--state-warn)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {displayVal}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] px-1.5 pt-2">
            <span className="mr-1 text-[10.5px] font-semibold text-[var(--text-muted)]">FLAGS</span>
            {flagItems.map(({ key, label, title }) => {
              const active = snapshot.flags[key];
              const diff = snapshot.flags[key] !== snapshot.prevFlags[key];
              return (
                <span
                  key={key}
                  title={`${title}: ${active ? 1 : 0}`}
                  className={`px-1 font-mono text-[11px] ${
                    active ? 'font-semibold text-[var(--state-ok)]' : 'text-[var(--text-muted)]'
                  } ${diff ? 'underline decoration-[var(--state-warn)] underline-offset-2' : ''}`}
                >
                  {active ? label : label.toLowerCase()}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* XMM / SSE2 Registers view */}
      {tab === 'xmm' && (
        <div className="flex-1 overflow-auto p-1.5 font-mono text-[11px] leading-[19px]">
          <div className="space-y-0.5">
            {snapshot.xmm.map((pair, idx) => {
              const prev = snapshot.prevXmm[idx];
              const hi = snapshot.ymmHi[idx] ?? [0n, 0n];
              const isChanged = pair[0] !== prev[0] || pair[1] !== prev[1];
              const isZero = pair[0] === 0n && pair[1] === 0n && hi[0] === 0n && hi[1] === 0n;
              const f32Lo = xmmToF32x4(pair);
              const f32Hi = xmmToF32x4(hi);
              const fmt = (n: number) =>
                Math.abs(n) < 1e-6 && n !== 0 ? n.toExponential(1) : Number(n.toPrecision(4));
              const valStr =
                xmmMode === 'f32'
                  ? `[${f32Lo.map(fmt).join(', ')}]`
                  : xmmMode === 'ymm'
                    ? `[${[...f32Lo, ...f32Hi].map(fmt).join(', ')}]`
                    : formatXmmHex(pair);
              return (
                <div
                  key={idx}
                  className={`flex items-center justify-between gap-2 px-1.5 py-[1px] ${
                    isChanged ? 'bg-amber-400/12' : ''
                  }`}
                >
                  <span className="w-11 shrink-0 font-semibold uppercase text-[var(--syn-instr)]">
                    {xmmMode === 'ymm' ? `ymm${idx}` : `xmm${idx}`}
                  </span>
                  <span
                    className={`truncate tabular-nums ${
                      isChanged
                        ? 'font-semibold text-[var(--state-warn)]'
                        : isZero
                          ? 'text-[var(--text-muted)]/70'
                          : 'text-[var(--text-primary)]'
                    }`}
                    title={`${formatXmmHex(hi)}${formatXmmHex(pair)}`}
                  >
                    {valStr}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Watch Expressions & Conditional Breakpoints view */}
      {tab === 'watch' && (
        <div className="flex flex-1 flex-col overflow-auto p-2 gap-2.5 text-[11.5px]">
          <div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = watchDraft.trim();
                if (!cleaned) return;
                onAddWatch(cleaned);
                setWatchDraft('');
              }}
              className="mb-1.5 flex items-center gap-1"
            >
              <input
                type="text"
                value={watchDraft}
                onChange={(e) => setWatchDraft(e.target.value)}
                placeholder="rax, [rsp+8], *(u32*)vec_a..."
                aria-label="Add watch expression"
                className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                title="Pin watch expression"
                className="inline-flex h-[24px] items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Plus className="h-3 w-3" />
                Add
              </button>
            </form>

            {watchResults.length === 0 ? (
              <div className="text-[11px] text-[var(--text-muted)] px-1">
                Pin expressions like <code className="font-mono">[rsp+8]</code> or{' '}
                <code className="font-mono">*(u32*)msg</code>.
              </div>
            ) : (
              <div className="space-y-0.5 font-mono">
                {watchResults.map((w) => (
                  <div
                    key={w.id}
                    className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)]/40 px-1 py-1 hover:bg-[var(--bg-hover)]/40"
                  >
                    <span className="truncate text-[var(--syn-label)]">{w.expr}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {w.ok ? (
                        <span
                          className="text-[var(--text-primary)] tabular-nums"
                          title={`Signed decimal: ${w.valueDec}`}
                        >
                          {w.valueHex}
                          <span className="ml-1 text-[10px] text-[var(--text-muted)]">
                            ({w.valueDec})
                          </span>
                        </span>
                      ) : (
                        <span className="text-[10.5px] text-[var(--state-err)]" title={w.error}>
                          err
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveWatch(w.id)}
                        title="Remove watch"
                        className="text-[var(--text-muted)] hover:text-[var(--state-err)]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-2">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Breakpoints ({sortedBreakpoints.length})
            </div>
            {sortedBreakpoints.length === 0 ? (
              <div className="px-1 text-[11px] text-[var(--text-muted)]">
                Click the editor gutter to set a breakpoint, then add a condition here (e.g.{' '}
                <code className="font-mono">rdi == 3</code>).
              </div>
            ) : (
              <div className="space-y-1 font-mono text-[11px]">
                {sortedBreakpoints.map((line) => (
                  <div key={line} className="flex items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        breakpointConditions[line]?.trim() ? 'bg-amber-400' : 'bg-red-500'
                      }`}
                    />
                    <span className="w-10 shrink-0 text-[var(--text-secondary)] tabular-nums">
                      :{line}
                    </span>
                    <input
                      type="text"
                      value={breakpointConditions[line] ?? ''}
                      onChange={(e) => onSetBreakpointCondition(line, e.target.value)}
                      placeholder="condition (optional, e.g. rcx == 0)"
                      aria-label={`Breakpoint condition for line ${line}`}
                      className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => onRemoveBreakpoint(line)}
                      title="Remove breakpoint"
                      className="text-[var(--text-muted)] hover:text-[var(--state-err)]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="border-t border-[var(--border-hairline)] pt-2">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Data Watchpoints R/W ({watchpoints.length})
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!wpAddr.trim()) return;
                onAddWatchpoint(wpAddr.trim(), wpSize, wpMode);
                setWpAddr('');
              }}
              className="mb-1.5 flex items-center gap-1"
            >
              <input
                type="text"
                value={wpAddr}
                onChange={(e) => setWpAddr(e.target.value)}
                placeholder="0x402000, rsp+8, buf"
                aria-label="Data watchpoint address"
                className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
              <select
                value={wpSize}
                onChange={(e) => setWpSize(Number(e.target.value))}
                className="h-[22px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1 font-mono text-[10px] text-[var(--text-primary)] outline-none"
              >
                <option value={1}>1B</option>
                <option value={4}>4B</option>
                <option value={8}>8B</option>
                <option value={16}>16B</option>
              </select>
              <select
                value={wpMode}
                onChange={(e) => setWpMode(e.target.value as 'r' | 'w' | 'rw')}
                className="h-[22px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1 font-mono text-[10px] text-[var(--text-primary)] outline-none"
              >
                <option value="w">W</option>
                <option value="r">R</option>
                <option value="rw">RW</option>
              </select>
              <button
                type="submit"
                className="inline-flex h-[22px] items-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 text-[10.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Plus className="h-3 w-3" />
              </button>
            </form>
            {watchpoints.length > 0 && (
              <div className="space-y-0.5 font-mono text-[10.5px]">
                {watchpoints.map((wp) => (
                  <div key={wp.id} className="flex items-center justify-between gap-2 px-1 py-0.5">
                    <label className="flex min-w-0 items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={wp.enabled}
                        onChange={() => onToggleWatchpoint(wp.id)}
                        className="accent-[var(--accent)]"
                      />
                      <span className="truncate text-[var(--syn-label)]">{wp.addrExpr}</span>
                      <span className="text-[var(--text-muted)]">
                        {wp.size}B · {wp.mode.toUpperCase()}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => onRemoveWatchpoint(wp.id)}
                      className="text-[var(--text-muted)] hover:text-[var(--state-err)]"
                      title="Remove watchpoint"
                    >
                      <X className="h-3 w-3" />
                    </button>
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
