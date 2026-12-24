import React, { useMemo, useState } from 'react';
import { FileCode, Layers, Search } from 'lucide-react';
import { CompiledProgram, LinkerSymbol } from '../engine/types';

interface LinkerMapPanelProps {
  program: CompiledProgram | null;
  onJumpToLine?: (line: number) => void;
}

interface MemoryRegionRow {
  name: string;
  base: bigint;
  end: bigint;
  sizeLabel: string;
  flags: string;
  type: string;
  color: string;
  barWeight: number;
}

function nmCode(sym: LinkerSymbol): string {
  const isGlobal = sym.bind === 'global';
  if (sym.section === 'extern') return 'U';
  if (sym.section === 'abs') return isGlobal ? 'A' : 'a';
  if (sym.section === 'text') return isGlobal ? 'T' : 't';
  if (sym.section === 'rodata') return isGlobal ? 'R' : 'r';
  if (sym.section === 'data') return isGlobal ? 'D' : 'd';
  return isGlobal ? 'B' : 'b';
}

function fmtHex(v: bigint): string {
  return '0x' + v.toString(16).padStart(6, '0');
}

export const LinkerMapPanel: React.FC<LinkerMapPanelProps> = ({ program, onJumpToLine }) => {
  const [symQuery, setSymQuery] = useState('');
  const [secFilter, setSecFilter] = useState<'all' | 'text' | 'rodata' | 'data' | 'bss' | 'abs' | 'extern'>('all');

  const linker = program?.linker;

  const regions = useMemo<MemoryRegionRow[]>(() => {
    if (!program) return [];
    const secs = linker?.sections ?? [
      { name: '.text' as const, base: program.textBase, size: program.textBytes.length, flags: 'RX', type: 'PROGBITS' as const },
      { name: '.data' as const, base: program.dataBase, size: program.dataBytes.length, flags: 'RW', type: 'PROGBITS' as const },
      { name: '.bss' as const, base: program.bssBase, size: program.bssSize, flags: 'RW', type: 'NOBITS' as const },
    ];
    const colorMap: Record<string, string> = {
      '.text': 'bg-sky-500/80',
      '.rodata': 'bg-indigo-500/80',
      '.data': 'bg-emerald-500/80',
      '.bss': 'bg-amber-500/80',
    };
    const rows: MemoryRegionRow[] = secs.map((s) => ({
      name: s.name,
      base: s.base,
      end: s.base + BigInt(Math.max(0, s.size)),
      sizeLabel: `${s.size} B`,
      flags: s.flags,
      type: s.type,
      color: colorMap[s.name] ?? 'bg-slate-500/80',
      barWeight: Math.max(s.size > 0 ? 12 : 4, Math.min(40, Math.round(Math.log2(s.size + 2) * 4))),
    }));
    rows.push(
      {
        name: 'heap',
        base: 0x410000n,
        end: 0x440000n,
        sizeLabel: '192 KB',
        flags: 'RW',
        type: 'ALLOC',
        color: 'bg-teal-500/70',
        barWeight: 14,
      },
      {
        name: 'VGA / FB',
        base: 0x0b8000n,
        end: 0x510000n,
        sizeLabel: 'mapped',
        flags: 'RW',
        type: 'MMIO',
        color: 'bg-fuchsia-500/70',
        barWeight: 10,
      },
      {
        name: 'MMIO Bus',
        base: 0x520000n,
        end: 0x521000n,
        sizeLabel: '4 KB',
        flags: 'RW',
        type: 'MMIO',
        color: 'bg-rose-500/70',
        barWeight: 10,
      },
      {
        name: 'stack',
        base: 0x700000n,
        end: 0x7fffffn,
        sizeLabel: '1 MB',
        flags: 'RW',
        type: 'STACK',
        color: 'bg-violet-500/70',
        barWeight: 14,
      },
    );
    return rows;
  }, [program, linker]);

  const filteredSymbols = useMemo(() => {
    const syms = linker?.symbolTable ?? [];
    const q = symQuery.trim().toLowerCase();
    return syms.filter((s) => {
      if (secFilter !== 'all' && s.section !== secFilter) return false;
      if (q && !s.name.toLowerCase().includes(q) && !(s.sourceFile ?? '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [linker, symQuery, secFilter]);

  if (!program) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-[var(--bg-surface)] p-6 text-center text-xs text-[var(--text-muted)]">
        <Layers className="h-6 w-6 opacity-40" />
        <div>Assemble a program to inspect its ELF section map, multi-file link graph, and symbol table.</div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-auto bg-[var(--bg-surface)] p-2.5 text-xs space-y-3">
      {/* Multi-file link summary */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <FileCode className="h-3.5 w-3.5 text-[var(--accent)]" />
            Multi-File Linker
          </span>
          <span className="font-mono text-[10px] text-[var(--text-muted)]">
            entry: <strong className="text-sky-400">{linker?.entrySymbol ?? '_start'}</strong> ({fmtHex(program.entryPoint)})
          </span>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10.5px] text-[var(--text-muted)]">
          <span>
            globals: <strong className="text-[var(--text-primary)]">{linker?.globals.length ?? 0}</strong>
          </span>
          <span>
            externs: <strong className="text-emerald-400">{linker?.resolvedExterns.length ?? 0}</strong> resolved
            {(linker?.unresolvedExterns.length ?? 0) > 0 && (
              <span className="ml-1 text-rose-400">/ {linker!.unresolvedExterns.length} unresolved</span>
            )}
          </span>
          <span>
            linked files: <strong className="text-[var(--text-primary)]">{linker?.includedFiles.length ?? 0}</strong>
          </span>
        </div>

        {linker && linker.includedFiles.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {linker.includedFiles.map((f, i) => (
              <span
                key={`${f.name}-${i}`}
                className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
              >
                {f.name} <span className="text-[var(--text-muted)]">({f.via === 'include' ? '%include' : 'extern'})</span>
              </span>
            ))}
          </div>
        )}

        {linker && linker.unresolvedExterns.length > 0 && (
          <div className="border border-rose-500/30 bg-rose-500/10 px-2 py-1 font-mono text-[10px] text-rose-300">
            Unresolved extern(s): {linker.unresolvedExterns.join(', ')} — open a tab defining them or add <code>%include</code>.
          </div>
        )}
      </div>

      {/* Visual proportional memory layout bar (readelf -S style) */}
      <div className="space-y-1.5">
        <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          Virtual Address Space (readelf -S)
        </div>
        <div className="flex h-6 w-full overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-terminal)]">
          {regions.map((r) => (
            <div
              key={r.name}
              style={{ flexGrow: r.barWeight }}
              title={`${r.name}: ${fmtHex(r.base)}–${fmtHex(r.end)} (${r.sizeLabel}, ${r.flags})`}
              className={`${r.color} flex items-center justify-center border-r border-black/30 px-1 font-mono text-[9.5px] font-semibold text-white/95 truncate`}
            >
              {r.name}
            </div>
          ))}
        </div>
        <div className="overflow-x-auto border border-[var(--border-hairline)]">
          <table className="w-full border-collapse font-mono text-[10.5px]">
            <thead className="bg-[var(--bg-elevated)] text-[9.5px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-2 py-1 text-left">Section</th>
                <th className="px-2 py-1 text-left">Type</th>
                <th className="px-2 py-1 text-right">Start</th>
                <th className="px-2 py-1 text-right">End</th>
                <th className="px-2 py-1 text-right">Size</th>
                <th className="px-2 py-1 text-center">Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {regions.map((r) => (
                <tr key={r.name} className="hover:bg-[var(--bg-hover)]/40">
                  <td className="px-2 py-1 font-semibold text-[var(--text-primary)]">{r.name}</td>
                  <td className="px-2 py-1 text-[var(--text-muted)]">{r.type}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-sky-400">{fmtHex(r.base)}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-[var(--text-secondary)]">{fmtHex(r.end)}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-[var(--text-primary)]">{r.sizeLabel}</td>
                  <td className="px-2 py-1 text-center text-amber-300">{r.flags}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* nm-style Symbol Table */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Symbol Table (nm) · {filteredSymbols.length}
          </span>
          <div className="flex items-center gap-1.5">
            <select
              value={secFilter}
              onChange={(e) => setSecFilter(e.target.value as typeof secFilter)}
              className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)] outline-none"
            >
              <option value="all">All</option>
              <option value="text">.text</option>
              <option value="rodata">.rodata</option>
              <option value="data">.data</option>
              <option value="bss">.bss</option>
              <option value="abs">equ/abs</option>
              <option value="extern">extern</option>
            </select>
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-1.5 h-3 w-3 text-[var(--text-muted)]" />
              <input
                type="text"
                value={symQuery}
                onChange={(e) => setSymQuery(e.target.value)}
                placeholder="Filter symbols…"
                className="w-32 border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-0.5 pl-6 pr-1.5 font-mono text-[10px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>
        </div>
        <div className="overflow-x-auto border border-[var(--border-hairline)] max-h-64 overflow-y-auto">
          <table className="w-full border-collapse font-mono text-[10.5px]">
            <thead className="sticky top-0 bg-[var(--bg-elevated)] text-[9.5px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-2 py-1 text-right">Value</th>
                <th className="px-2 py-1 text-center">T</th>
                <th className="px-2 py-1 text-left">Symbol</th>
                <th className="px-2 py-1 text-right">Size</th>
                <th className="px-2 py-1 text-left">Origin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filteredSymbols.map((s) => {
                const code = nmCode(s);
                const codeColor =
                  code === 'U'
                    ? 'text-rose-400'
                    : code === 'T' || code === 't'
                      ? 'text-sky-400'
                      : code === 'A' || code === 'a'
                        ? 'text-amber-300'
                        : code === 'R' || code === 'r'
                          ? 'text-indigo-300'
                          : 'text-emerald-400';
                return (
                  <tr
                    key={`${s.name}-${s.section}`}
                    onClick={() => s.sourceLine > 0 && !s.sourceFile && onJumpToLine?.(s.sourceLine)}
                    className={`hover:bg-[var(--bg-hover)]/40 ${!s.sourceFile ? 'cursor-pointer' : ''}`}
                  >
                    <td className="px-2 py-1 text-right tabular-nums text-[var(--text-secondary)]">
                      {s.section === 'extern' ? '        ' : fmtHex(s.address)}
                    </td>
                    <td className={`px-2 py-1 text-center font-bold ${codeColor}`}>{code}</td>
                    <td className="px-2 py-1 text-[var(--text-primary)]">{s.name}</td>
                    <td className="px-2 py-1 text-right tabular-nums text-[var(--text-muted)]">
                      {s.size > 0 ? `${s.size}B` : '—'}
                    </td>
                    <td className="px-2 py-1 text-[var(--text-muted)]">
                      {s.sourceFile ? `${s.sourceFile}:${s.sourceLine}` : s.section === 'extern' ? 'unresolved' : `L${s.sourceLine}`}
                    </td>
                  </tr>
                );
              })}
              {filteredSymbols.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-2 py-3 text-center text-[var(--text-muted)]">
                    No matching symbols.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
