import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Download,
  FileCode2,
  Copy,
  Check,
  Flame,
  RotateCcw,
  Camera,
  X,
  Wand2,
} from 'lucide-react';
import {
  BenchmarkResult,
  CPUSnapshot,
  CompiledProgram,
  ElfInfo,
  MemoryHeatEntry,
  RegisterName,
  TestCase,
  TestResult,
  TraceEntry,
  VfsFile,
} from '../engine/types';
import { formatHex64 } from '../engine/emulator';
import { getOpcodeDoc } from '../engine/opcodes';
import { bytesToCArray, bytesToHexString, bytesToPythonBytes } from '../engine/shellcode';
import { CfgPanel } from './CfgPanel';
import { TestsPanel, VfsPanel } from './VfsTestsPanels';
import { EncodingPanel } from './EncodingPanel';
import { DisplayPanel } from './DisplayPanel';
import { BitfieldPanel } from './BitfieldPanel';
import { BenchmarkDiffPanel } from './BenchmarkDiffPanel';
import { CachePanel } from './CachePanel';
import { DecompilerPanel } from './DecompilerPanel';
import { FuzzerPanel } from './FuzzerPanel';
import { RemoteGdbPanel } from './RemoteGdbPanel';
import { BoardPanel } from './BoardPanel';
import { PipelinePanel } from './PipelinePanel';
import { ConcurrencyPanel } from './ConcurrencyPanel';
import { ChallengesPanel } from './ChallengesPanel';
import { AcademyPanel } from './AcademyPanel';
import { CallGraphPanel } from './CallGraphPanel';
import { LinkerMapPanel } from './LinkerMapPanel';
import { VirtualHardwareBus } from '../engine/peripherals';
import {
  disassembleX86_64,
  elfDisasmToRunnableProgram,
  extractElf64Symbols,
} from '../engine/elfDisasm';
import { MemAccessEvent, MemoryProtections } from '../engine/types';

export type InspectorTab =
  | 'disasm'
  | 'encode'
  | 'cfg'
  | 'callgraph'
  | 'sections'
  | 'memory'
  | 'stack'
  | 'display'
  | 'board'
  | 'cache'
  | 'decomp'
  | 'fuzz'
  | 'bits'
  | 'bench'
  | 'trace'
  | 'vfs'
  | 'tests'
  | 'macros'
  | 'pipe'
  | 'cores'
  | 'ctf'
  | 'learn'
  | 'elf'
  | 'remote';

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
  hasMemSnapshot: boolean;
  memSnapshotAddr: bigint | null;
  onSaveMemSnapshot: () => void;
  onClearMemSnapshot: () => void;
  getSnapshotByte: (addr: bigint) => number | undefined;
  onPatchByte: (addr: bigint, value: number) => void;
  onUndoPatch: () => void;
  breakpoints: Set<number>;
  breakpointConditions?: Record<number, string>;
  onToggleBreakpoint: (line: number) => void;
  onJumpToLine: (line: number) => void;
  vfsFiles: VfsFile[];
  onChangeVfsFiles: (files: VfsFile[]) => void;
  onSyncVfsFromRuntime: () => void;
  tests: TestCase[];
  testResults: TestResult[];
  onChangeTests: (tests: TestCase[]) => void;
  onRunTests: () => void;
  elfInfo: ElfInfo | null;
  onLoadElfFile: (file: File) => void;
  onExportElf: () => void;
  getFramebuffer: () => Uint8Array;
  getVgaText: () => Uint8Array;
  onClearDisplay: () => void;
  benchmarks: BenchmarkResult[];
  onCaptureBenchmark: (slotLabel: string) => void;
  onClearBenchmarks: () => void;
  liveTrace: TraceEntry[];
  baselineTrace: TraceEntry[];
  onPinBaselineTrace: () => void;
  onClearBaselineTrace: () => void;
  getMemAccessLog: () => MemAccessEvent[];
  onClearMemAccessLog: () => void;
  onSendKey: (code: number) => void;
  onLoadElfToEditor: (name: string, source: string) => void;
  protections: MemoryProtections;
  onLoadFuzzCase: (args: string, stdin: string) => void;
  isTauri: boolean;
  onGdbRemoteSend: (host: string, port: number, payload: string) => Promise<string>;
  hardware: VirtualHardwareBus;
  onSyncHardware: () => void;
  onStartGdbServer: (port: number) => Promise<string>;
  onStopGdbServer: () => Promise<string>;
  gdbServerRunning: boolean;
  gdbServerClients: number;
  gdbServerLog: string[];
  currentCode: string;
  onOpenMacroWizard: () => void;
  onLoadChallengeCode: (title: string, code: string) => void;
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

interface BranchArc {
  fromIdx: number;
  toIdx: number;
  lane: number;
  isBackward: boolean;
  isUncond: boolean;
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
  hasMemSnapshot,
  memSnapshotAddr,
  onSaveMemSnapshot,
  onClearMemSnapshot,
  getSnapshotByte,
  onPatchByte,
  onUndoPatch,
  breakpoints,
  breakpointConditions,
  onToggleBreakpoint,
  onJumpToLine,
  vfsFiles,
  onChangeVfsFiles,
  onSyncVfsFromRuntime,
  tests,
  testResults,
  onChangeTests,
  onRunTests,
  elfInfo,
  onLoadElfFile,
  onExportElf,
  getFramebuffer,
  getVgaText,
  onClearDisplay,
  benchmarks,
  onCaptureBenchmark,
  onClearBenchmarks,
  liveTrace,
  baselineTrace,
  onPinBaselineTrace,
  onClearBaselineTrace,
  getMemAccessLog,
  onClearMemAccessLog,
  onSendKey,
  onLoadElfToEditor,
  protections,
  onLoadFuzzCase,
  isTauri,
  onGdbRemoteSend,
  hardware,
  onSyncHardware,
  onStartGdbServer,
  onStopGdbServer,
  gdbServerRunning,
  gdbServerClients,
  gdbServerLog,
  currentCode,
  onOpenMacroWizard,
  onLoadChallengeCode,
}) => {
  const [addrInput, setAddrInput] = useState(formatHex64(memoryAddress, 6));
  const [selectedByteAddr, setSelectedByteAddr] = useState<bigint>(memoryAddress);
  const [editingByteAddr, setEditingByteAddr] = useState<bigint | null>(null);
  const [byteDraft, setByteDraft] = useState('');
  const [draggingElf, setDraggingElf] = useState(false);
  const [copiedDisasm, setCopiedDisasm] = useState(false);
  const [copiedShell, setCopiedShell] = useState<string | null>(null);
  const [copiedMacros, setCopiedMacros] = useState(false);
  const [hoveredMnemonic, setHoveredMnemonic] = useState<string | null>(null);
  const [stackAbi, setStackAbi] = useState<'sysv' | 'win64'>('sysv');
  const prevRspRef = useRef<bigint | null>(null);
  const prevStackValuesRef = useRef<Map<string, bigint>>(new Map());
  const [rspDelta, setRspDelta] = useState<bigint>(0n);
  const [stackAnimTick, setStackAnimTick] = useState(0);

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
        const mnem = ins.repPrefix ? `${ins.repPrefix} ${ins.mnemonic}` : ins.mnemonic;
        return `${formatHex64(ins.address, 6)}:  ${hx}  ${mnem} ${ins.operandsRaw}`.trimEnd();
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

  // Compute compact branch/jump-target arcs for Disassembly view
  const branchArcs = useMemo<BranchArc[]>(() => {
    if (!program?.instructions.length) return [];
    const addrToIdx = new Map<string, number>();
    program.instructions.forEach((ins, i) => addrToIdx.set(ins.address.toString(16), i));
    const arcs: BranchArc[] = [];
    let laneCounter = 0;

    program.instructions.forEach((ins, fromIdx) => {
      const m = ins.mnemonic.toLowerCase();
      if (!(m === 'jmp' || m === 'loop' || (m.startsWith('j') && m.length >= 2))) return;
      const targetOp = ins.operands[0];
      if (!targetOp) return;
      let targetAddr: bigint | undefined;
      if (targetOp.kind === 'label' && targetOp.label) {
        targetAddr = program.symbols.get(targetOp.label);
      } else if (targetOp.kind === 'imm' && targetOp.imm !== undefined) {
        targetAddr = targetOp.imm;
      }
      if (targetAddr === undefined) return;
      const toIdx = addrToIdx.get(targetAddr.toString(16));
      if (toIdx === undefined || toIdx === fromIdx) return;
      arcs.push({
        fromIdx,
        toIdx,
        lane: laneCounter++ % 4,
        isBackward: toIdx < fromIdx,
        isUncond: m === 'jmp',
      });
    });
    return arcs.slice(0, 18);
  }, [program]);

  const hoveredDoc = hoveredMnemonic ? getOpcodeDoc(hoveredMnemonic) : null;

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
      bytes: {
        addr: bigint;
        val: number;
        hex: string;
        heat?: MemoryHeatEntry;
        snapByte?: number;
        changedFromSnap: boolean;
      }[];
      ascii: string;
    }[] = [];
    for (let i = 0; i < total; i += 16) {
      const rowBytes = [];
      let ascii = '';
      for (let j = 0; j < 16; j++) {
        const b = data[i + j];
        const bAddr = aligned + BigInt(i + j);
        const snapByte = hasMemSnapshot ? getSnapshotByte(bAddr) : undefined;
        rowBytes.push({
          addr: bAddr,
          val: b,
          hex: b.toString(16).padStart(2, '0'),
          heat: getHeat(bAddr),
          snapByte,
          changedFromSnap: snapByte !== undefined && snapByte !== b,
        });
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      }
      rows.push({ addr: aligned + BigInt(i), bytes: rowBytes, ascii });
    }
    return rows;
  }, [
    activeTab,
    memoryAddress,
    readBytes,
    getHeat,
    getSnapshotByte,
    hasMemSnapshot,
    snapshot.instructionsExecuted,
    snapshot.patchCount,
    heatVersion,
  ]);

  const diffCount = useMemo(() => {
    if (!hasMemSnapshot) return 0;
    let c = 0;
    for (const r of memRows) {
      for (const b of r.bytes) if (b.changedFromSnap) c++;
    }
    return c;
  }, [hasMemSnapshot, memRows]);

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
    const snapByte = hasMemSnapshot ? getSnapshotByte(selectedByteAddr) : undefined;
    return { u8, i8, u16, u32, i32, u64, f32, ch, snapByte };
  }, [
    activeTab,
    selectedByteAddr,
    readBytes,
    hasMemSnapshot,
    getSnapshotByte,
    snapshot.instructionsExecuted,
  ]);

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
      if (addr === snapshot.regs.rbp) tags.push('RBP (saved)');
      else if (addr === snapshot.regs.rbp + 8n && snapshot.regs.rbp !== snapshot.regs.rsp) {
        tags.push('Saved RIP');
      } else if (
        stackAbi === 'win64' &&
        addr >= snapshot.regs.rsp &&
        addr < snapshot.regs.rsp + 32n &&
        snapshot.callStack.length > 0
      ) {
        tags.push('Shadow');
      } else if (addr < snapshot.regs.rbp) {
        tags.push(`Local [rbp-${Number(snapshot.regs.rbp - addr)}]`);
      }
      const sym = addrToSymbol.get(val.toString(16));
      slots.push({ offset: i * 8, addr, value: val, tag: tags.join(' / '), sym, preview });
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
    stackAbi,
    snapshot.callStack.length,
  ]);

  const expandedLines = useMemo(() => {
    if (!program?.expandedSource) return [];
    return program.expandedSource.split('\n');
  }, [program?.expandedSource]);

  const maxOpcodeCount = useMemo(
    () => (snapshot.hotOpcodes.length > 0 ? snapshot.hotOpcodes[0][1] : 1),
    [snapshot.hotOpcodes],
  );

  const elfSymbols = useMemo(
    () => (elfInfo?.isValid ? elfInfo.symbols ?? extractElf64Symbols(elfInfo) : []),
    [elfInfo],
  );

  const elfDisasm = useMemo(() => {
    if (!elfInfo?.isValid || activeTab !== 'elf') return [];
    const textSec = elfInfo.sections.find((s) => s.name === '.text') ?? null;
    const loadPh =
      elfInfo.programHeaders.find((p) => p.type === 1 && p.flags.includes('X')) ??
      elfInfo.programHeaders[0];
    const baseAddr = textSec ? textSec.addr : loadPh ? loadPh.vaddr : elfInfo.entryPoint;
    const offset = textSec ? textSec.offset : loadPh ? loadPh.offset : 0;
    const size = textSec
      ? textSec.size
      : loadPh
        ? Math.min(loadPh.filesz, 2048)
        : Math.min(elfInfo.rawBytes.length, 512);
    const slice = elfInfo.rawBytes.slice(offset, Math.min(elfInfo.rawBytes.length, offset + size));
    return disassembleX86_64(slice, baseAddr, elfSymbols, 120);
  }, [elfInfo, elfSymbols, activeTab]);

  const activeSourceLine = useMemo(() => {
    if (!program) return undefined;
    const ins = program.instructions.find((x) => x.address === snapshot.regs.rip);
    return ins?.sourceLine;
  }, [program, snapshot.regs.rip]);

  const tabs: { id: InspectorTab; label: string }[] = [
    { id: 'disasm', label: 'Disasm' },
    { id: 'encode', label: 'Encode' },
    { id: 'cfg', label: 'CFG' },
    { id: 'callgraph', label: 'Calls' },
    { id: 'sections', label: 'Map/Link' },
    { id: 'memory', label: 'Memory' },
    { id: 'stack', label: 'Stack' },
    { id: 'display', label: 'Display' },
    { id: 'board', label: 'Board' },
    { id: 'cache', label: 'Cache' },
    { id: 'decomp', label: 'Decomp' },
    { id: 'fuzz', label: 'Fuzz' },
    { id: 'bits', label: 'Bits' },
    { id: 'bench', label: 'Bench' },
    { id: 'trace', label: 'Trace' },
    { id: 'vfs', label: 'VFS' },
    { id: 'tests', label: 'Tests' },
    { id: 'macros', label: 'Macros' },
    { id: 'pipe', label: 'Pipeline' },
    { id: 'cores', label: 'Cores' },
    { id: 'ctf', label: 'CTF' },
    { id: 'learn', label: 'Academy' },
    { id: 'elf', label: 'ELF64' },
    { id: 'remote', label: 'GDB-R' },
  ];

  const handleCopyShellcode = async (mode: 'hex' | 'c' | 'py') => {
    if (!program?.textBytes.length) return;
    const text =
      mode === 'hex'
        ? bytesToHexString(program.textBytes, true)
        : mode === 'c'
          ? bytesToCArray(program.textBytes)
          : bytesToPythonBytes(program.textBytes);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShell(mode);
      setTimeout(() => setCopiedShell(null), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingElf(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onLoadElfFile(file);
  };

  const ROW_H = 23;

  // Track RSP delta & stack slot changes for smooth push/pop/mutation animations
  useEffect(() => {
    const curRsp = snapshot.regs.rsp;
    if (prevRspRef.current !== null && prevRspRef.current !== curRsp) {
      setRspDelta(curRsp - prevRspRef.current);
      setStackAnimTick((t) => t + 1);
    }
    prevRspRef.current = curRsp;
  }, [snapshot.regs.rsp, snapshot.instructionsExecuted]);

  const stackDeltaMap = useMemo(() => {
    const map = new Map<string, 'push' | 'mutated'>();
    const prev = prevStackValuesRef.current;
    for (const slot of stackSlots) {
      const k = slot.addr.toString();
      if (!prev.has(k) && prev.size > 0 && rspDelta < 0n) {
        map.set(k, 'push');
      } else if (prev.has(k) && prev.get(k) !== slot.value) {
        map.set(k, 'mutated');
      }
    }
    const next = new Map<string, bigint>();
    for (const slot of stackSlots) next.set(slot.addr.toString(), slot.value);
    prevStackValuesRef.current = next;
    return map;
  }, [stackSlots, rspDelta]);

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
            <div className="flex items-center gap-1">
              {(['hex', 'c', 'py'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => handleCopyShellcode(fmt)}
                  title={`Copy .text machine bytes as ${fmt === 'hex' ? '\\x.. shellcode' : fmt === 'c' ? 'C byte array' : 'Python bytes'}`}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {copiedShell === fmt ? 'OK' : fmt === 'c' ? 'C[]' : fmt}
                </button>
              ))}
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
            </div>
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

      {/* Disassembly tab with Jump-Target SVG Arrows & Offline Opcode Tooltip */}
      {activeTab === 'disasm' && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 overflow-auto p-1 font-mono text-[12px]">
            {!program || program.instructions.length === 0 ? (
              <div className="p-4 text-xs text-[var(--text-muted)]">
                Assemble your program to inspect machine instructions and addresses.
              </div>
            ) : (
              <div className="relative flex min-w-0">
                {/* Jump-target arrow gutter */}
                {branchArcs.length > 0 && (
                  <svg
                    width={34}
                    height={program.instructions.length * ROW_H}
                    className="shrink-0 select-none pointer-events-none"
                    aria-hidden="true"
                  >
                    {branchArcs.map((arc, idx) => {
                      const y1 = arc.fromIdx * ROW_H + ROW_H / 2;
                      const y2 = arc.toIdx * ROW_H + ROW_H / 2;
                      const xLane = 28 - arc.lane * 6;
                      const color = arc.isBackward
                        ? '#e0af68'
                        : arc.isUncond
                          ? '#7aa2d4'
                          : '#73b87e';
                      const d = `M 32 ${y1} L ${xLane} ${y1} L ${xLane} ${y2} L 30 ${y2}`;
                      return (
                        <g key={idx} opacity={0.75}>
                          <path d={d} fill="none" stroke={color} strokeWidth={1.15} />
                          <polygon
                            points={`33,${y2} 28,${y2 - 2.6} 28,${y2 + 2.6}`}
                            fill={color}
                          />
                        </g>
                      );
                    })}
                  </svg>
                )}

                <table className="flex-1 border-collapse min-w-0">
                  <tbody>
                    {program.instructions.map((ins, i) => {
                      const isRip = ins.address === snapshot.regs.rip;
                      const hasBp = breakpoints.has(ins.sourceLine);
                      const isCond = Boolean(breakpointConditions?.[ins.sourceLine]?.trim());
                      const hexBytes = Array.from(ins.bytes)
                        .map((b) => b.toString(16).padStart(2, '0'))
                        .join(' ');
                      const mnem = ins.repPrefix
                        ? `${ins.repPrefix} ${ins.mnemonic}`
                        : ins.mnemonic;
                      return (
                        <tr
                          key={`${ins.address}-${i}`}
                          style={{ height: ROW_H }}
                          onClick={() => onToggleBreakpoint(ins.sourceLine)}
                          onMouseEnter={() => setHoveredMnemonic(ins.mnemonic)}
                          onMouseLeave={() => setHoveredMnemonic(null)}
                          title="Click to toggle breakpoint · Hover for offline opcode reference"
                          className={`cursor-pointer border-b border-[var(--border-hairline)]/40 transition-colors hover:bg-[var(--bg-hover)] ${
                            isRip
                              ? 'bg-emerald-500/15 font-semibold text-emerald-500'
                              : hasBp
                                ? 'bg-red-500/10'
                                : 'text-[var(--text-primary)]'
                          }`}
                        >
                          <td className="w-5 pl-1 text-center">
                            {isRip ? (
                              '▸'
                            ) : hasBp ? (
                              <span
                                className={`inline-block h-2 w-2 rounded-full ${
                                  isCond ? 'bg-amber-400' : 'bg-red-500'
                                }`}
                              />
                            ) : (
                              ''
                            )}
                          </td>
                          <td className="whitespace-nowrap pr-2 text-[var(--text-muted)] tabular-nums">
                            {formatHex64(ins.address, 6)}
                          </td>
                          <td className="hidden xl:table-cell whitespace-nowrap pr-3 text-[11px] text-[var(--text-muted)]">
                            {hexBytes.padEnd(18, ' ')}
                          </td>
                          <td className="pr-2 whitespace-nowrap">
                            <span className="mr-2 font-medium text-[var(--syn-instr)]">
                              {mnem}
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
              </div>
            )}
          </div>

          {/* Offline Opcode Reference Hover Bar */}
          {hoveredDoc && (
            <div className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-[var(--syn-instr)] mr-1.5">
                    {hoveredDoc.syntax}
                  </span>
                  <span className="text-[var(--text-primary)] font-medium">{hoveredDoc.title}</span>
                </div>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {hoveredDoc.encoding} · Flags: {hoveredDoc.flags}
                </span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                {hoveredDoc.summary}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Interactive Encoding & Bitfield Breakdown tab */}
      {activeTab === 'encode' && (
        <EncodingPanel
          program={program}
          currentRip={snapshot.regs.rip}
          onJumpToLine={onJumpToLine}
        />
      )}

      {/* Control-Flow Graph (CFG) tab */}
      {activeTab === 'cfg' && (
        <CfgPanel
          program={program}
          coveredLines={snapshot.coveredLines}
          branchStats={snapshot.branchStats}
          currentRip={snapshot.regs.rip}
          onJumpToLine={onJumpToLine}
        />
      )}

      {/* Interactive Call Graph Visualizer tab */}
      {activeTab === 'callgraph' && (
        <CallGraphPanel
          program={program}
          currentLine={activeSourceLine ?? null}
          onJumpToLine={onJumpToLine}
        />
      )}

      {/* Multi-File Linker & ELF Section Map View tab */}
      {activeTab === 'sections' && (
        <LinkerMapPanel
          program={program}
          onJumpToLine={onJumpToLine}
        />
      )}

      {/* Virtual GUI Framebuffer & VGA Text Display tab */}
      {activeTab === 'display' && (
        <DisplayPanel
          getFramebuffer={getFramebuffer}
          getVgaText={getVgaText}
          fbVersion={snapshot.fbVersion}
          onClearDisplay={onClearDisplay}
          pitTicks={snapshot.pitTicks}
          keyQueueLen={snapshot.keyQueueLen}
          onSendKey={onSendKey}
        />
      )}

      {/* CPU Cache & TLB Simulator tab */}
      {activeTab === 'cache' && (
        <CachePanel
          getMemAccessLog={getMemAccessLog}
          accessVersion={snapshot.instructionsExecuted}
          onClearAccessLog={onClearMemAccessLog}
          onJumpToLine={onJumpToLine}
        />
      )}

      {/* Reverse-Engineering Decompiler / Pseudocode tab */}
      {activeTab === 'decomp' && (
        <DecompilerPanel
          program={program}
          activeLine={activeSourceLine}
          onJumpToLine={onJumpToLine}
        />
      )}

      {/* Multi-Input Fuzzer & Property Checks tab */}
      {activeTab === 'fuzz' && (
        <FuzzerPanel
          program={program}
          vfsFiles={vfsFiles}
          protections={protections}
          onLoadFuzzCase={onLoadFuzzCase}
        />
      )}

      {/* Virtual Hardware & Embedded Lab tab */}
      {activeTab === 'board' && (
        <BoardPanel
          hardware={hardware}
          hwVersion={snapshot.hwVersion}
          onSync={onSyncHardware}
        />
      )}

      {/* Remote GDB (Server / TCP Client / WebSocket) tab */}
      {activeTab === 'remote' && (
        <RemoteGdbPanel
          isTauri={isTauri}
          onGdbRemoteSend={onGdbRemoteSend}
          onStartGdbServer={onStartGdbServer}
          onStopGdbServer={onStopGdbServer}
          gdbServerRunning={gdbServerRunning}
          gdbServerClients={gdbServerClients}
          gdbServerLog={gdbServerLog}
        />
      )}

      {/* Bitfield & IEEE-754 Calculator tab */}
      {activeTab === 'bits' && <BitfieldPanel />}

      {/* Routine Benchmark & Trace Diff tab */}
      {activeTab === 'bench' && (
        <BenchmarkDiffPanel
          benchmarks={benchmarks}
          onCaptureBenchmark={onCaptureBenchmark}
          onClearBenchmarks={onClearBenchmarks}
          liveTrace={liveTrace}
          baselineTrace={baselineTrace}
          onPinBaselineTrace={onPinBaselineTrace}
          onClearBaselineTrace={onClearBaselineTrace}
        />
      )}

      {/* Memory Hex Dump + Live Heatmap + Snapshot Diff + Data Inspector */}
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

          {/* Heatmap + Memory Snapshot Diff toolbar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60 px-2.5 py-1 text-[10.5px]">
            <div className="flex items-center gap-1.5">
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
                Heat
              </button>
              <button
                type="button"
                onClick={onResetHeatmap}
                title="Clear recorded memory heat counts"
                className="inline-flex items-center gap-1 px-1 py-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-2.5 w-2.5" />
              </button>
              <span className="h-3 w-px bg-[var(--border-hairline)] mx-0.5" />
              <button
                type="button"
                onClick={onSaveMemSnapshot}
                title="Save 256-byte snapshot at current address for byte diffing"
                className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-medium whitespace-nowrap ${
                  hasMemSnapshot
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Camera className="h-3 w-3 text-[var(--state-ok)]" />
                {hasMemSnapshot
                  ? `Diff (${diffCount})`
                  : 'Snapshot'}
              </button>
              {hasMemSnapshot && (
                <button
                  type="button"
                  onClick={onClearMemSnapshot}
                  title={`Clear snapshot at ${memSnapshotAddr !== null ? formatHex64(memSnapshotAddr, 6) : ''}`}
                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--state-err)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
              {snapshot.patchCount > 0 && (
                <button
                  type="button"
                  onClick={onUndoPatch}
                  title="Undo last live memory byte patch"
                  className="inline-flex items-center gap-1 border border-rose-500/40 bg-rose-500/12 px-1.5 py-0.5 font-mono text-[10px] text-rose-400 hover:bg-rose-500/20 whitespace-nowrap"
                >
                  Undo Patch ({snapshot.patchCount})
                </button>
              )}
            </div>
            <div className="hidden sm:flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 bg-blue-500/60" />R
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 bg-amber-500/65" />W
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-2 bg-rose-600/70" />R/W
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-0.5 w-2.5 bg-emerald-400" />Δ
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
                          const diffNote = b.changedFromSnap
                            ? ` · Δ 0x${b.snapByte!.toString(16).padStart(2, '0')} → 0x${b.hex}`
                            : '';
                          const title = b.heat
                            ? `${formatHex64(b.addr, 6)} · 0x${b.hex} (${b.val}, '${asciiChar}') · R:${b.heat.reads} W:${b.heat.writes} · step #${b.heat.lastStep}${diffNote}`
                            : `${formatHex64(b.addr, 6)} · 0x${b.hex} (${b.val}, '${asciiChar}')${diffNote}`;
                          return (
                            <React.Fragment key={b.addr.toString()}>
                              {idx === 8 && (
                                <span className="mx-1 text-[var(--text-muted)]">·</span>
                              )}
                              {editingByteAddr === b.addr ? (
                                <input
                                  type="text"
                                  autoFocus
                                  maxLength={2}
                                  value={byteDraft}
                                  onChange={(e) => setByteDraft(e.target.value.replace(/[^0-9a-fA-F]/g, ''))}
                                  onBlur={() => {
                                    if (byteDraft.length > 0) {
                                      const parsed = parseInt(byteDraft, 16);
                                      if (!Number.isNaN(parsed)) onPatchByte(b.addr, parsed);
                                    }
                                    setEditingByteAddr(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      if (byteDraft.length > 0) {
                                        const parsed = parseInt(byteDraft, 16);
                                        if (!Number.isNaN(parsed)) onPatchByte(b.addr, parsed);
                                      }
                                      setEditingByteAddr(null);
                                    } else if (e.key === 'Escape') {
                                      setEditingByteAddr(null);
                                    }
                                  }}
                                  className="w-[22px] border border-[var(--accent)] bg-[var(--bg-terminal)] px-[1px] text-center font-mono text-[11px] text-[var(--text-primary)] outline-none"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setSelectedByteAddr(b.addr)}
                                  onDoubleClick={() => {
                                    setEditingByteAddr(b.addr);
                                    setByteDraft(b.hex);
                                  }}
                                  title={`${title} · Double-click to patch byte`}
                                  style={bg ? { backgroundColor: bg } : undefined}
                                  className={`px-[2.5px] text-[11px] tabular-nums transition-colors ${
                                    b.changedFromSnap
                                      ? 'border-b-2 border-emerald-400 font-semibold text-emerald-300'
                                      : ''
                                  } ${
                                    isSelected
                                      ? 'outline outline-1 outline-[var(--accent)] text-[var(--text-primary)] font-semibold'
                                      : b.val === 0 && !bg && !b.changedFromSnap
                                        ? 'text-[var(--text-muted)]/70'
                                        : 'text-[var(--text-primary)]'
                                  } hover:bg-[var(--bg-hover)]`}
                                >
                                  {b.hex}
                                </button>
                              )}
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

          {/* Data Conversion Inspector strip */}
          {inspectorValues && (
            <div className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[10.5px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-[var(--syn-label)] tabular-nums">
                  {formatHex64(selectedByteAddr, 6)}
                </span>
                {inspectorValues.snapByte !== undefined &&
                  inspectorValues.snapByte !== inspectorValues.u8 && (
                    <span className="text-[var(--state-ok)] font-semibold">
                      Δ 0x{inspectorValues.snapByte.toString(16).padStart(2, '0')}→0x
                      {inspectorValues.u8.toString(16).padStart(2, '0')}
                    </span>
                  )}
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

      {/* Stack & ABI Frame Visualizer tab */}
      {activeTab === 'stack' && (
        <div className="flex flex-1 flex-col overflow-hidden font-mono text-[12px]">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5 text-[10.5px]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setStackAbi('sysv')}
                className={`border px-1.5 py-0.5 ${stackAbi === 'sysv' ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'border-[var(--border-hairline)] text-[var(--text-muted)]'}`}
              >
                System V (Linux/macOS)
              </button>
              <button
                type="button"
                onClick={() => setStackAbi('win64')}
                className={`border px-1.5 py-0.5 ${stackAbi === 'win64' ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'border-[var(--border-hairline)] text-[var(--text-muted)]'}`}
              >
                Microsoft x64 (Win64)
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 text-[10px] text-[var(--text-muted)]">
              {rspDelta !== 0n && (
                <span
                  key={`delta-${stackAnimTick}`}
                  className={`anim-stack-delta inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold ${
                    rspDelta < 0n
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  }`}
                >
                  <svg width="10" height="10" viewBox="0 0 10 10" className="shrink-0">
                    {rspDelta < 0n ? (
                      <path d="M5 1v8M2 6l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    ) : (
                      <path d="M5 9V1M2 4l3-3 3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    )}
                  </svg>
                  {rspDelta < 0n ? `PUSH / ALLOC ${rspDelta.toString()}B` : `POP / FREE +${rspDelta.toString()}B`}
                </span>
              )}
              {(stackAbi === 'sysv'
                ? (['rdi', 'rsi', 'rdx', 'rcx', 'r8', 'r9'] as RegisterName[])
                : (['rcx', 'rdx', 'r8', 'r9'] as RegisterName[])
              ).map((r, idx) => (
                <span key={r}>
                  a{idx + 1}:<span className="ml-0.5 text-[var(--syn-reg)]">{r}</span>=
                  <span className="text-[var(--text-primary)]">
                    {formatHex64(snapshot.regs[r], 4).replace(/^0x0+/, '0x') || '0x0'}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-auto p-2">
            {stackSlots.length === 0 ? (
              <div className="p-3 text-xs text-[var(--text-muted)]">Stack frame is empty.</div>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-left text-[11px] text-[var(--text-muted)]">
                    <th className="pb-1.5 pr-2 font-medium">Offset</th>
                    <th className="pb-1.5 pr-2 font-medium">Address</th>
                    <th className="pb-1.5 pr-2 font-medium">Value (qword)</th>
                    <th className="pb-1.5 font-medium">Frame Slot</th>
                  </tr>
                </thead>
                <tbody>
                  {stackSlots.map((slot) => {
                    const anim = stackDeltaMap.get(slot.addr.toString());
                    const isRsp = slot.tag.includes('RSP');
                    return (
                      <tr
                        key={`${slot.addr.toString()}-${anim ? stackAnimTick : 0}`}
                        className={`border-b border-[var(--border-hairline)]/40 transition-colors duration-200 hover:bg-[var(--bg-hover)] ${
                          anim === 'push' ? 'anim-stack-push' : anim === 'mutated' ? 'anim-stack-mutate' : ''
                        } ${
                          isRsp || slot.tag.includes('RBP') || slot.tag.includes('RIP')
                            ? 'bg-blue-500/10'
                            : ''
                        }`}
                      >
                        <td className="whitespace-nowrap py-1 pr-2 text-[var(--text-muted)] tabular-nums">
                          {isRsp && (
                            <svg
                              width="10"
                              height="10"
                              viewBox="0 0 10 10"
                              className="anim-rsp-arrow mr-1 inline text-sky-400"
                            >
                              <path d="M1 5h7M5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          )}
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
                            <span className="mr-1.5 font-semibold text-blue-400">{slot.tag}</span>
                          )}
                          {slot.sym ? (
                            <span className="text-[var(--syn-label)]">&lt;{slot.sym}&gt;</span>
                          ) : (
                            <span className="text-[var(--text-muted)]">{slot.preview}</span>
                          )}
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

      {/* Trace tab */}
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
                          {targetSym ?? formatHex64(frame.targetAddr, 6)}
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
          <section>
            <div className="mb-1.5 flex items-center justify-between">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Branch &amp; Coverage Profiler
              </h4>
              <span className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
                {snapshot.coveredLines.length} line{snapshot.coveredLines.length === 1 ? '' : 's'} executed
              </span>
            </div>
            {snapshot.branchStats.length === 0 ? (
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 px-3 py-2 text-xs text-[var(--text-muted)]">
                No branch instructions executed yet.
              </div>
            ) : (
              <table className="w-full border-collapse font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-left text-[10px] text-[var(--text-muted)]">
                    <th className="py-1 pr-2 font-medium">Line</th>
                    <th className="py-1 pr-2 font-medium">Op</th>
                    <th className="py-1 pr-2 font-medium">Taken</th>
                    <th className="py-1 pr-2 font-medium">Fall</th>
                    <th className="py-1 font-medium">Ratio</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.branchStats.map((st) => {
                    const total = st.taken + st.notTaken;
                    const pct = total > 0 ? Math.round((st.taken / total) * 100) : 0;
                    return (
                      <tr
                        key={st.address.toString()}
                        onClick={() => onJumpToLine(st.line)}
                        className="cursor-pointer border-b border-[var(--border-hairline)]/40 hover:bg-[var(--bg-hover)]"
                      >
                        <td className="py-1 pr-2 text-[var(--text-muted)]">:{st.line}</td>
                        <td className="py-1 pr-2 text-[var(--syn-instr)]">{st.mnemonic}</td>
                        <td className="py-1 pr-2 text-emerald-400 tabular-nums">{st.taken}</td>
                        <td className="py-1 pr-2 text-rose-400 tabular-nums">{st.notTaken}</td>
                        <td className="py-1 w-28">
                          <div className="flex items-center gap-1.5">
                            <div className="h-1.5 flex-1 bg-rose-500/35">
                              <div className="h-full bg-emerald-400" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="w-8 text-right text-[10px] text-[var(--text-muted)] tabular-nums">
                              {pct}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}

      {/* Virtual Filesystem (VFS) tab */}
      {activeTab === 'vfs' && (
        <VfsPanel
          files={vfsFiles}
          onChangeFiles={onChangeVfsFiles}
          openFds={snapshot.openFds}
          heapBreak={snapshot.heapBreak}
          onSyncFromRuntime={onSyncVfsFromRuntime}
        />
      )}

      {/* Inline Test Runner tab */}
      {activeTab === 'tests' && (
        <TestsPanel
          tests={tests}
          results={testResults}
          onChangeTests={onChangeTests}
          onRunTests={onRunTests}
        />
      )}

      {/* Macros tab */}
      {activeTab === 'macros' && (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
            <span>Expanded Preprocessor Output</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenMacroWizard}
                className="inline-flex items-center gap-1 border border-[var(--accent)]/60 bg-[var(--accent)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--accent)]/25"
              >
                <Wand2 className="h-3 w-3 text-[var(--accent)]" />
                Macro Wizard
              </button>
              <span className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
                {program?.macroStats
                  ? `${program.macroStats.macros} macro(s) · ${program.macroStats.repExpansions} %rep expansion(s)`
                  : 'No macro stats'}
              </span>
            </div>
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

      {/* CPU Pipeline & Hazard Visualizer tab */}
      {activeTab === 'pipe' && (
        <PipelinePanel
          program={program}
          liveTrace={liveTrace}
          onJumpToLine={onJumpToLine}
        />
      )}

      {/* Multi-Core & Concurrency Lab tab */}
      {activeTab === 'cores' && <ConcurrencyPanel />}

      {/* Assembly Challenges & CTF Packs tab */}
      {activeTab === 'ctf' && (
        <ChallengesPanel
          currentCode={currentCode}
          onLoadChallengeCode={onLoadChallengeCode}
        />
      )}

      {/* Interactive NASM Start-to-Pro Academy */}
      {activeTab === 'learn' && (
        <AcademyPanel onOpenInEditor={(code) => onLoadChallengeCode('Academy Lab', code)} />
      )}

      {/* ELF64 tab */}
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

              {elfSymbols.length > 0 && (
                <div>
                  <h4 className="mb-1.5 font-semibold text-[var(--text-primary)]">
                    Symbols (.symtab / .dynsym — {elfSymbols.length})
                  </h4>
                  <table className="w-full border-collapse font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-left text-[var(--text-muted)]">
                        <th className="py-1 pr-2">Name</th>
                        <th className="py-1 pr-2">Bind/Type</th>
                        <th className="py-1 text-right">Address</th>
                      </tr>
                    </thead>
                    <tbody>
                      {elfSymbols.slice(0, 40).map((sym, i) => (
                        <tr key={`${sym.name}-${i}`} className="border-b border-[var(--border-hairline)]/40">
                          <td className="py-1 pr-2 text-[var(--syn-label)] truncate max-w-[160px]">{sym.name}</td>
                          <td className="py-1 pr-2 text-[var(--text-muted)]">
                            {sym.bindName}/{sym.typeName}
                          </td>
                          <td className="py-1 text-right tabular-nums">{formatHex64(sym.value, 6)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {elfDisasm.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <h4 className="font-semibold text-[var(--text-primary)]">
                      .text Disassembly ({elfDisasm.length} instr)
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        const res = elfDisasmToRunnableProgram(elfInfo);
                        const baseName = elfInfo.fileName.replace(/\.[^.]+$/, '') || 'binary';
                        onLoadElfToEditor(`${baseName}.disasm.asm`, res.source);
                      }}
                      className="bg-[var(--accent)] px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap"
                    >
                      Load &amp; Step in Emulator
                    </button>
                  </div>
                  <div className="max-h-60 overflow-auto border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1.5 font-mono text-[11px] leading-[17px]">
                    {elfDisasm.map((d, i) => (
                      <div key={`${d.address}-${i}`}>
                        {d.symbol && (
                          <div className="mt-1 text-[var(--syn-label)] font-semibold">
                            &lt;{d.symbol}&gt;:
                          </div>
                        )}
                        <div className="flex gap-2 whitespace-nowrap">
                          <span className="text-[var(--text-muted)] tabular-nums">
                            {formatHex64(d.address, 6)}:
                          </span>
                          <span className="w-28 truncate text-[10px] text-[var(--text-muted)]">
                            {Array.from(d.bytes).map((b) => b.toString(16).padStart(2, '0')).join(' ')}
                          </span>
                          <span className="font-medium text-[var(--syn-instr)]">{d.mnemonic}</span>
                          <span className="text-[var(--text-secondary)]">{d.operands}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
