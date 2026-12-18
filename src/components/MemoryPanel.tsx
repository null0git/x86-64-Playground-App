import React, { useEffect, useMemo, useState } from 'react';
import { Upload, Download, FileCode2, Copy, Check, Flame, RotateCcw } from 'lucide-react';
import {
  CPUSnapshot,
  CompiledProgram,
  ElfInfo,
  MemoryHeatEntry,
  RegisterName,
} from '../engine/types';
import { formatHex64 } from '../engine/emulator';

export type InspectorTab = 'disasm' | 'memory' | 'stack' | 'trace' | 'macros' | 'elf';

interface MemoryPanelProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  program: CompiledProgram | null;
  snapshot: CPUSnapshot;
  memoryAddress: bigint;
  onMemoryAddressChange: (addr: bigint) => void;
  readBytes: (addr: bigint, count: number) => Uint8Array;
  getHeat: (addr: bigint) => MemoryHeatEntry | undefined;
  heatmapEnabled: boolean;
  onToggleHeatmap: () => void;
  onResetHeatmap: () => void;
  heatVersion: number;
  breakpoints: Set<number>;
  onToggleBreakpoint: (line: number) => void;
  elfInfo: ElfInfo | null;
  onLoadElfFile: (file: File) => void;
  onExportElf: () => void;
}

function getHeatBackground(
  heat: MemoryHeatEntry | undefined,
  currentStep: number,
  enabled: boolean,
): string | undefined {
  if (!enabled || !heat) return undefined;
  const total = heat.reads + heat.writes;
  if (total === 0) return undefined;
  const recentBoost = currentStep - heat.lastStep <= 16 ? 0.14 : 0;
  const alpha = Math.min(0.62, 0.14 + Math.log2(total + 1) * 0.12 + recentBoost);
  if (heat.reads > 0 && heat.writes > 0) {
    return `rgba(225, 29, 72, ${alpha.toFixed(2)})`;
  }
  if (heat.writes > 0) {
    return `rgba(217, 119, 6, ${alpha.toFixed(2)})`;
  }
  return `rgba(59, 130, 246, ${alpha.toFixed(2)})`;
}

export const MemoryPanel: React.FC<MemoryPanelProps> = ({
  activeTab,
  onTabChange,
  program,
  snapshot,
  memoryAddress,
  onMemoryAddressChange,
  readBytes,
  getHeat,
  heatmapEnabled,
  onToggleHeatmap,
  onResetHeatmap,
  heatVersion,
  breakpoints,
  onToggleBreakpoint,
  elfInfo,
  onLoadElfFile,
  onExportElf,
}) => {
  const [addrInput, setAddrInput] = useState(formatHex64(memoryAddress, 6));
  const [selectedByteAddr, setSelectedByteAddr] = useState<bigint>(memoryAddress);
  const [draggingElf, setDraggingElf] = useState(false);
  const [copiedDisasm, setCopiedDisasm] = useState(false);
  const [copiedMacros, setCopiedMacros] = useState(false);

  useEffect(() => {
    setAddrInput(formatHex64(memoryAddress, 6));
    setSelectedByteAddr(memoryAddress);
  }, [memoryAddress]);

  const handleCopyText = async (text: string, setFlag: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setFlag(true);
      setTimeout(() => setFlag(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const handleCopyDisasm = () => {
    if (!program?.instructions.length) return;
    const text = program.instructions
      .map((ins) => {
        const hx = Array.from(ins.bytes)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join(' ')
          .padEnd(20, ' ');
        return `${formatHex64(ins.address, 6)}:  ${hx}  ${ins.mnemonic} ${ins.operandsRaw}`.trimEnd();
      })
      .join('\n');
    handleCopyText(text, setCopiedDisasm);
  };

  const handleDumpMemory = () => {
    const aligned = memoryAddress & ~0xfn;
    const raw = readBytes(aligned, 256);
    const copy = new Uint8Array(raw.length);
    copy.set(raw);
    const blob = new Blob([copy], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mem_${formatHex64(aligned, 6)}.bin`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const addrToSymbol = useMemo(() => {
    const map = new Map<string, string>();
    if (!program) return map;
    program.symbols.forEach((addr, name) => {
      if (addr >= 0x400000n) {
        map.set(addr.toString(16), name);
      }
    });
    return map;
  }, [program]);

  const resolveAddrInput = (raw: string) => {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) return;
    if (trimmed in snapshot.regs) {
      const a = snapshot.regs[trimmed as RegisterName];
      onMemoryAddressChange(a);
      setAddrInput(formatHex64(a, 6));
      return;
    }
    if (program?.symbols.has(raw.trim())) {
      const a = program.symbols.get(raw.trim())!;
      onMemoryAddressChange(a);
      setAddrInput(formatHex64(a, 6));
      return;
    }
    try {
      const parsed = trimmed.startsWith('0x') ? BigInt(trimmed) : BigInt('0x' + trimmed);
      onMemoryAddressChange(parsed);
      setAddrInput(formatHex64(parsed, 6));
    } catch {
      // Ignore malformed input
    }
  };

  const memRows = useMemo(() => {
    if (activeTab !== 'memory') return [];
    const total = 192; // 12 rows x 16 bytes
    const aligned = memoryAddress & ~0xfn;
    const data = readBytes(aligned, total);
    const rows: {
      addr: bigint;
      bytes: { addr: bigint; val: number; hex: string; heat?: MemoryHeatEntry }[];
      ascii: string;
    }[] = [];
    for (let i = 0; i < total; i += 16) {
      const rowBytes: { addr: bigint; val: number; hex: string; heat?: MemoryHeatEntry }[] = [];
      let ascii = '';
      for (let j = 0; j < 16; j++) {
        const b = data[i + j];
        const bAddr = aligned + BigInt(i + j);
        rowBytes.push({
          addr: bAddr,
          val: b,
          hex: b.toString(16).padStart(2, '0'),
          heat: getHeat(bAddr),
        });
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      }
      rows.push({ addr: aligned + BigInt(i), bytes: rowBytes, ascii });
    }
    return rows;
  }, [activeTab, memoryAddress, readBytes, getHeat, snapshot.instructionsExecuted, heatVersion]);

  const inspectorValues = useMemo(() => {
    if (activeTab !== 'memory') return null;
    const bytes = readBytes(selectedByteAddr, 8);
    const view = new DataView(bytes.buffer, bytes.byteOffset, 8);
    const u8 = view.getUint8(0);
    const i8 = view.getInt8(0);
    const u16 = view.getUint16(0, true);
    const u32 = view.getUint32(0, true);
    const i32 = view.getInt32(0, true);
    const u64 = view.getBigUint64(0, true);
    const f32Raw = view.getFloat32(0, true);
    const f32 = Number.isFinite(f32Raw) ? f32Raw.toPrecision(5) : String(f32Raw);
    const ch = u8 >= 32 && u8 <= 126 ? `'${String.fromCharCode(u8)}'` : '.';
    return { u8, i8, u16, u32, i32, u64, f32, ch };
  }, [activeTab, selectedByteAddr, readBytes, snapshot.instructionsExecuted]);

  const stackSlots = useMemo(() => {
    if (activeTab !== 'stack') return [];
    const slots: {
      offset: number;
      addr: bigint;
      value: bigint;
      tag: string;
      sym?: string;
      preview: string;
    }[] = [];
    const count = 20;
    const base = snapshot.regs.rsp;
    for (let i = 0; i < count; i++) {
      const addr = base + BigInt(i * 8);
      if (addr >= snapshot.stackBase) break;
      const bytes = readBytes(addr, 8);
      let val = 0n;
      let preview = '';
      for (let b = 0; b < 8; b++) {
        val |= BigInt(bytes[b]) << BigInt(b * 8);
        preview += bytes[b] >= 32 && bytes[b] <= 126 ? String.fromCharCode(bytes[b]) : '.';
      }
      const tags: string[] = [];
      if (addr === snapshot.regs.rsp) tags.push('RSP');
      if (addr === snapshot.regs.rbp) tags.push('RBP');
      const sym = addrToSymbol.get(val.toString(16));
      slots.push({
        offset: i * 8,
        addr,
        value: val,
        tag: tags.join(' / '),
        sym,
        preview,
      });
    }
    return slots;
  }, [
    activeTab,
    snapshot.regs.rsp,
    snapshot.regs.rbp,
    snapshot.stackBase,
    snapshot.instructionsExecuted,
    readBytes,
    addrToSymbol,
  ]);

  const expandedLines = useMemo(() => {
    if (!program?.expandedSource) return [];
    return program.expandedSource.split('\n');
  }, [program?.expandedSource]);

  const maxOpcodeCount = useMemo(() => {
    return snapshot.hotOpcodes.length > 0 ? snapshot.hotOpcodes[0][1] : 1;
  }, [snapshot.hotOpcodes]);

  const tabs: { id: InspectorTab; label: string }[] = [
    { id: 'disasm', label: 'Disasm' },
    { id: 'memory', label: 'Memory' },
    { id: 'stack', label: 'Stack' },
    { id: 'trace', label: 'Trace' },
    { id: 'macros', label: 'Macros' },
    { id: 'elf', label: 'ELF64' },
  ];

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingElf(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onLoadElfFile(file);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-surface)]">
      {/* Compact desktop tab bar */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 overflow-x-auto">
        <div className="flex items-center gap-0.5 shrink-0">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`border-b-2 px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide transition-colors whitespace-nowrap shrink-0 ${
                activeTab === t.id
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
              {t.id === 'trace' && snapshot.callStack.length > 0 && (
                <span className="ml-1 font-mono text-[9.5px] text-[var(--accent)]">
                  {snapshot.callStack.length}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 shrink-0 pl-2">
          {activeTab === 'disasm' && program?.instructions.length ? (
            <button
              type="button"
              onClick={handleCopyDisasm}
              title="Copy disassembly listing"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {copiedDisasm ? (
                <Check className="h-3 w-3 text-[var(--state-ok)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {copiedDisasm ? 'Copied' : 'Copy'}
            </button>
          ) : activeTab === 'memory' ? (
            <button
              type="button"
              onClick={handleDumpMemory}
              title="Dump 256 bytes at current address as .bin"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3 w-3" />
              Dump
            </button>
          ) : activeTab === 'macros' && program?.expandedSource ? (
            <button
              type="button"
              onClick={() => handleCopyText(program.expandedSource!, setCopiedMacros)}
              title="Copy expanded macro assembly"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {copiedMacros ? (
                <Check className="h-3 w-3 text-[var(--state-ok)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {copiedMacros ? 'Copied' : 'Copy'}
            </button>
          ) : null}
        </div>
      </div>

      {/* Disassembly tab */}
      {activeTab === 'disasm' && (
        <div className="flex-1 overflow-auto p-1 font-mono text-[12px]">
          {!program || program.instructions.length === 0 ? (
            <div className="p-4 text-xs text-[var(--text-muted)]">
              Assemble your program to inspect machine instructions and addresses.
            </div>
          ) : (
            <table className="w-full border-collapse">
              <tbody>
                {program.instructions.map((ins, i) => {
                  const isRip = ins.address === snapshot.regs.rip;
                  const hasBp = breakpoints.has(ins.sourceLine);
                  const hexBytes = Array.from(ins.bytes)
                    .map((b) => b.toString(16).padStart(2, '0'))
                    .join(' ');
                  return (
                    <tr
                      key={`${ins.address}-${i}`}
                      onClick={() => onToggleBreakpoint(ins.sourceLine)}
                      title="Click to toggle breakpoint"
                      className={`cursor-pointer border-b border-[var(--border-hairline)]/40 transition-colors hover:bg-[var(--bg-hover)] ${
                        isRip
                          ? 'bg-emerald-500/15 font-semibold text-emerald-500'
                          : hasBp
                            ? 'bg-red-500/10'
                            : 'text-[var(--text-primary)]'
                      }`}
                    >
                      <td className="w-5 pl-1.5 text-center">
                        {isRip ? (
                          '▸'
                        ) : hasBp ? (
                          <span className="inline-block h-2 w-2 rounded-full bg-red-500" />
                        ) : (
                          ''
                        )}
                      </td>
                      <td className="whitespace-nowrap py-1 pr-2 text-[var(--text-muted)] tabular-nums">
                        {formatHex64(ins.address, 6)}
                      </td>
                      <td className="hidden xl:table-cell whitespace-nowrap py-1 pr-3 text-[11px] text-[var(--text-muted)]">
                        {hexBytes.padEnd(18, ' ')}
                      </td>
                      <td className="py-1 pr-2">
                        <span className="mr-2 font-medium text-[var(--syn-instr)]">
                          {ins.mnemonic}
                        </span>
                        <span className="text-[var(--text-secondary)]">{ins.operandsRaw}</span>
                      </td>
                      <td className="pr-2 text-right text-[11px] text-[var(--text-muted)] tabular-nums">
                        :{ins.sourceLine}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Memory Hex Dump + Live Heatmap + Data Inspector tab */}
      {activeTab === 'memory' && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5">
            <input
              type="text"
              value={addrInput}
              onChange={(e) => setAddrInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && resolveAddrInput(addrInput)}
              placeholder="0x402000, rsp, msg..."
              aria-label="Memory address or symbol"
              className="min-w-[120px] flex-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={() => resolveAddrInput(addrInput)}
              className="bg-[var(--accent)] px-2 py-0.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap"
            >
              Go
            </button>
            <div className="flex items-center gap-1 text-[10.5px]">
              {[
                { label: '.text', val: program?.textBase ?? 0x401000n },
                { label: '.data', val: program?.dataBase ?? 0x402000n },
                { label: '.bss', val: program?.bssBase ?? 0x403000n },
                { label: 'RSP', val: snapshot.regs.rsp },
              ].map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => {
                    onMemoryAddressChange(s.val);
                    setAddrInput(formatHex64(s.val, 6));
                  }}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] whitespace-nowrap"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Compact Heatmap Control Row */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60 px-2.5 py-1 text-[10.5px]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleHeatmap}
                title="Toggle live read/write memory heatmap"
                className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-medium transition-colors whitespace-nowrap ${
                  heatmapEnabled
                    ? 'border-amber-500/50 bg-amber-500/15 text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Flame className={`h-3 w-3 ${heatmapEnabled ? 'text-amber-500' : ''}`} />
                Heatmap
              </button>
              <button
                type="button"
                onClick={onResetHeatmap}
                title="Clear recorded memory heat counts"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                Reset
              </button>
            </div>
            <div className="hidden sm:flex items-center gap-2.5 text-[10px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 bg-blue-500/60" />
                Read
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 bg-amber-500/65" />
                Write
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 bg-rose-600/70" />
                R/W
              </span>
            </div>
          </div>

          <div className="flex-1 overflow-auto p-2 font-mono text-[11.5px] leading-[19px]">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-left text-[10.5px] text-[var(--text-muted)]">
                  <th className="pb-1 pr-2 font-medium">Address</th>
                  <th className="pb-1 pr-2 font-medium">Hex Bytes (Little-Endian)</th>
                  <th className="pb-1 font-medium">ASCII</th>
                </tr>
              </thead>
              <tbody>
                {memRows.map((row) => (
                  <tr key={row.addr.toString()} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="whitespace-nowrap pr-2.5 text-[var(--syn-label)] tabular-nums">
                      {formatHex64(row.addr, 8)}
                    </td>
                    <td className="whitespace-nowrap pr-2.5">
                      <span className="inline-flex items-center">
                        {row.bytes.map((b, idx) => {
                          const bg = getHeatBackground(
                            b.heat,
                            snapshot.instructionsExecuted,
                            heatmapEnabled,
                          );
                          const isSelected = b.addr === selectedByteAddr;
                          const asciiChar =
                            b.val >= 32 && b.val <= 126 ? String.fromCharCode(b.val) : '.';
                          const title = b.heat
                            ? `${formatHex64(b.addr, 6)} · 0x${b.hex} (${b.val}, '${asciiChar}') · R:${b.heat.reads} W:${b.heat.writes} · step #${b.heat.lastStep}`
                            : `${formatHex64(b.addr, 6)} · 0x${b.hex} (${b.val}, '${asciiChar}')`;
                          return (
                            <React.Fragment key={b.addr.toString()}>
                              {idx === 8 && (
                                <span className="mx-1 text-[var(--text-muted)]">·</span>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedByteAddr(b.addr)}
                                title={title}
                                style={bg ? { backgroundColor: bg } : undefined}
                                className={`px-[2.5px] text-[11px] tabular-nums transition-colors ${
                                  isSelected
                                    ? 'outline outline-1 outline-[var(--accent)] text-[var(--text-primary)] font-semibold'
                                    : b.val === 0 && !bg
                                      ? 'text-[var(--text-muted)]/70'
                                      : 'text-[var(--text-primary)]'
                                } hover:bg-[var(--bg-hover)]`}
                              >
                                {b.hex}
                              </button>
                            </React.Fragment>
                          );
                        })}
                      </span>
                    </td>
                    <td className="whitespace-nowrap text-[var(--text-secondary)]">
                      {row.ascii}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Data Conversion Inspector strip (x64dbg / HxD style) */}
          {inspectorValues && (
            <div className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[10.5px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[var(--syn-label)] tabular-nums">
                  {formatHex64(selectedByteAddr, 6)}
                </span>
                <span className="text-[var(--text-muted)]">
                  u8:<span className="ml-1 text-[var(--text-primary)] tabular-nums">{inspectorValues.u8}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  i8:<span className="ml-1 text-[var(--text-primary)] tabular-nums">{inspectorValues.i8}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  u16:<span className="ml-1 text-[var(--text-primary)] tabular-nums">{inspectorValues.u16}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  i32:<span className="ml-1 text-[var(--text-primary)] tabular-nums">{inspectorValues.i32}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  u32:<span className="ml-1 text-[var(--text-primary)] tabular-nums">{inspectorValues.u32}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  f32:<span className="ml-1 text-[var(--text-primary)] tabular-nums">{inspectorValues.f32}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  u64:<span className="ml-1 text-[var(--text-primary)] tabular-nums">{formatHex64(inspectorValues.u64)}</span>
                </span>
                <span className="text-[var(--text-muted)]">
                  chr:<span className="ml-1 text-[var(--syn-str)]">{inspectorValues.ch}</span>
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Stack tab */}
      {activeTab === 'stack' && (
        <div className="flex-1 overflow-auto p-2 font-mono text-[12px]">
          {stackSlots.length === 0 ? (
            <div className="p-3 text-xs text-[var(--text-muted)]">Stack frame is empty.</div>
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-left text-[11px] text-[var(--text-muted)]">
                  <th className="pb-1.5 pr-2 font-medium">Offset</th>
                  <th className="pb-1.5 pr-2 font-medium">Address</th>
                  <th className="pb-1.5 pr-2 font-medium">Value (qword)</th>
                  <th className="pb-1.5 font-medium">Info</th>
                </tr>
              </thead>
              <tbody>
                {stackSlots.map((slot) => (
                  <tr
                    key={slot.addr.toString()}
                    className={`border-b border-[var(--border-hairline)]/40 hover:bg-[var(--bg-hover)] ${
                      slot.tag ? 'bg-blue-500/10' : ''
                    }`}
                  >
                    <td className="whitespace-nowrap py-1 pr-2 text-[var(--text-muted)] tabular-nums">
                      +{slot.offset.toString().padStart(2, '0')}
                    </td>
                    <td className="whitespace-nowrap py-1 pr-2 text-[var(--text-secondary)] tabular-nums">
                      {formatHex64(slot.addr, 12)}
                    </td>
                    <td className="whitespace-nowrap py-1 pr-2 text-[var(--text-primary)] tabular-nums">
                      {formatHex64(slot.value)}
                    </td>
                    <td className="whitespace-nowrap py-1 text-[11px]">
                      {slot.tag && (
                        <span className="mr-1.5 font-semibold text-blue-500">{slot.tag}</span>
                      )}
                      {slot.sym ? (
                        <span className="text-[var(--syn-label)]">&lt;{slot.sym}&gt;</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">{slot.preview}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Trace tab: Call Stack + Hot Opcodes profiler */}
      {activeTab === 'trace' && (
        <div className="flex-1 overflow-auto p-3 space-y-4">
          <section>
            <div className="mb-1.5 flex items-center justify-between">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Call Stack ({snapshot.callStack.length})
              </h4>
              <span className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
                Steps: {snapshot.instructionsExecuted.toLocaleString()} · Syscalls:{' '}
                {snapshot.syscallsExecuted}
              </span>
            </div>
            {snapshot.callStack.length === 0 ? (
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 px-3 py-2 text-xs text-[var(--text-muted)]">
                No active call frames. Step into a <code className="font-mono">call</code>{' '}
                instruction to inspect the stack trace.
              </div>
            ) : (
              <table className="w-full border-collapse font-mono text-[11.5px]">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-left text-[10.5px] text-[var(--text-muted)]">
                    <th className="py-1 pr-2 font-medium">#</th>
                    <th className="py-1 pr-2 font-medium">Target</th>
                    <th className="py-1 pr-2 font-medium">Return</th>
                    <th className="py-1 text-right font-medium">Caller</th>
                  </tr>
                </thead>
                <tbody>
                  {[...snapshot.callStack].reverse().map((frame, i) => {
                    const targetSym = addrToSymbol.get(frame.targetAddr.toString(16));
                    return (
                      <tr
                        key={`${frame.spAtCall}-${i}`}
                        className="border-b border-[var(--border-hairline)]/40 hover:bg-[var(--bg-hover)]"
                      >
                        <td className="py-1 pr-2 text-[var(--text-muted)] tabular-nums">#{i}</td>
                        <td className="py-1 pr-2 text-[var(--syn-label)]">
                          {targetSym ? `${targetSym}` : formatHex64(frame.targetAddr, 6)}
                        </td>
                        <td className="py-1 pr-2 text-[var(--text-secondary)] tabular-nums">
                          {formatHex64(frame.returnAddr, 6)}
                        </td>
                        <td className="py-1 text-right text-[var(--text-muted)] tabular-nums">
                          :{frame.callerLine}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>

          <section>
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Hot Instructions
            </h4>
            {snapshot.hotOpcodes.length === 0 ? (
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 px-3 py-2 text-xs text-[var(--text-muted)]">
                Run or step your program to collect opcode frequency metrics.
              </div>
            ) : (
              <div className="space-y-1.5 font-mono text-[11.5px]">
                {snapshot.hotOpcodes.map(([op, count]) => {
                  const pct =
                    snapshot.instructionsExecuted > 0
                      ? ((count / snapshot.instructionsExecuted) * 100).toFixed(1)
                      : '0.0';
                  const widthPct = Math.max(4, (count / maxOpcodeCount) * 100);
                  return (
                    <div key={op} className="grid grid-cols-[64px_1fr_76px] items-center gap-2">
                      <span className="truncate font-medium text-[var(--syn-instr)]">{op}</span>
                      <div className="h-2.5 w-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)]/60">
                        <div
                          className="h-full bg-[var(--accent)]/75 transition-all"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                      <span className="text-right text-[10.5px] text-[var(--text-secondary)] tabular-nums">
                        {count} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Macros tab: NASM Preprocessor Expanded Output */}
      {activeTab === 'macros' && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
            <span>Expanded Preprocessor Output</span>
            <span className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
              {program?.macroStats
                ? `${program.macroStats.macros} macro(s) · ${program.macroStats.repExpansions} %rep expansion(s)`
                : 'No macro stats'}
            </span>
          </div>
          <div className="flex-1 overflow-auto bg-[var(--bg-terminal)] p-2 font-mono text-[11.5px] leading-[19px]">
            {!program?.expandedSource ? (
              <div className="p-2 text-xs text-[var(--text-muted)]">
                Assemble your program to inspect expanded <code className="font-mono">%macro</code>,{' '}
                <code className="font-mono">%rep</code>, and{' '}
                <code className="font-mono">%define</code> output.
              </div>
            ) : (
              <table className="w-full border-collapse">
                <tbody>
                  {expandedLines.map((line, i) => {
                    const isLocalLabel = line.trim().startsWith('..@');
                    const isComment = line.trim().startsWith(';');
                    return (
                      <tr key={i} className="hover:bg-[var(--bg-hover)]/40">
                        <td className="w-8 select-none pr-3 text-right text-[var(--text-muted)] tabular-nums">
                          {i + 1}
                        </td>
                        <td
                          className={`whitespace-pre ${
                            isComment
                              ? 'text-[var(--syn-comment)]'
                              : isLocalLabel
                                ? 'text-[var(--syn-label)]'
                                : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {line}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ELF64 Inspector & Drag-and-Drop Loader tab */}
      {activeTab === 'elf' && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingElf(true);
          }}
          onDragLeave={() => setDraggingElf(false)}
          onDrop={handleDrop}
          className={`flex-1 overflow-auto p-3 transition-colors ${
            draggingElf ? 'bg-blue-500/10' : ''
          }`}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border border-dashed border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
            <div className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
              <FileCode2 className="h-4 w-4 text-[var(--accent)] shrink-0" />
              <span>Drop any static Linux ELF64 binary here to inspect its headers offline.</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="cursor-pointer border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] whitespace-nowrap inline-flex items-center gap-1.5">
                <Upload className="h-3.5 w-3.5" />
                Load ELF
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onLoadElfFile(f);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                onClick={onExportElf}
                disabled={!program?.ok}
                className="bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 whitespace-nowrap inline-flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                Export ELF64
              </button>
            </div>
          </div>

          {!elfInfo ? (
            <div className="text-xs text-[var(--text-muted)]">
              Assemble your current code or drop an existing Linux executable to view ELF64
              metadata, program headers, and sections.
            </div>
          ) : !elfInfo.isValid ? (
            <div className="border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-500">
              {elfInfo.fileName}: {elfInfo.error}
            </div>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-b border-[var(--border-hairline)] pb-3 font-mono">
                <div className="text-[var(--text-muted)]">File</div>
                <div className="truncate text-[var(--text-primary)]">{elfInfo.fileName}</div>
                <div className="text-[var(--text-muted)]">Size</div>
                <div className="tabular-nums">{elfInfo.fileSize.toLocaleString()} bytes</div>
                <div className="text-[var(--text-muted)]">Format</div>
                <div>
                  {elfInfo.elfClass} · {elfInfo.endianness}
                </div>
                <div className="text-[var(--text-muted)]">Machine</div>
                <div>{elfInfo.machine}</div>
                <div className="text-[var(--text-muted)]">Type</div>
                <div>{elfInfo.elfType}</div>
                <div className="text-[var(--text-muted)]">Entry Point</div>
                <div className="text-[var(--syn-label)] tabular-nums">
                  {formatHex64(elfInfo.entryPoint)}
                </div>
              </div>

              {elfInfo.programHeaders.length > 0 && (
                <div>
                  <h4 className="mb-1.5 font-semibold text-[var(--text-primary)]">
                    Program Headers ({elfInfo.programHeaders.length})
                  </h4>
                  <table className="w-full border-collapse font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-left text-[var(--text-muted)]">
                        <th className="py-1 pr-2">Type</th>
                        <th className="py-1 pr-2">Flags</th>
                        <th className="py-1 pr-2">VAddr</th>
                        <th className="py-1 text-right">MemSz</th>
                      </tr>
                    </thead>
                    <tbody>
                      {elfInfo.programHeaders.map((ph, i) => (
                        <tr key={i} className="border-b border-[var(--border-hairline)]/40">
                          <td className="py-1 pr-2 text-[var(--syn-instr)]">{ph.typeName}</td>
                          <td className="py-1 pr-2 text-[var(--syn-reg)]">{ph.flags}</td>
                          <td className="py-1 pr-2 tabular-nums">{formatHex64(ph.vaddr, 8)}</td>
                          <td className="py-1 text-right tabular-nums">{ph.memsz}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {elfInfo.sections.length > 0 && (
                <div>
                  <h4 className="mb-1.5 font-semibold text-[var(--text-primary)]">
                    Sections ({elfInfo.sections.length})
                  </h4>
                  <table className="w-full border-collapse font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-left text-[var(--text-muted)]">
                        <th className="py-1 pr-2">Name</th>
                        <th className="py-1 pr-2">Type</th>
                        <th className="py-1 text-right">Size</th>
                      </tr>
                    </thead>
                    <tbody>
                      {elfInfo.sections.map((sec, i) => (
                        <tr key={i} className="border-b border-[var(--border-hairline)]/40">
                          <td className="py-1 pr-2 text-[var(--syn-label)]">{sec.name}</td>
                          <td className="py-1 pr-2 text-[var(--text-muted)]">{sec.typeName}</td>
                          <td className="py-1 text-right tabular-nums">{sec.size}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
