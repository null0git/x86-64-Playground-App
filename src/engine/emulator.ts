import {
  BranchStat,
  CPUFlags,
  CPUSnapshot,
  CallFrame,
  CompiledProgram,
  CpuMode,
  GP_REGISTERS,
  MemoryHeatEntry,
  MemAccessEvent,
  MemoryProtections,
  MemoryWatchpoint,
  OpenFdInfo,
  Operand,
  RegisterName,
  RunStatus,
  TraceEntry,
  VfsFile,
  XMM_COUNT,
} from './types';
import { evalDebugExpr } from './expr';
import { HW_MMIO_BASE, HW_MMIO_END, VirtualHardwareBus } from './peripherals';

export const FB_BASE = 0x500000n;
export const FB_WIDTH = 160;
export const FB_HEIGHT = 100;
export const FB_BYTES = FB_WIDTH * FB_HEIGHT * 4; // 64 KB RGBA
export const VGA_BASE = 0xb8000n;
export const VGA_COLS = 80;
export const VGA_ROWS = 25;
export const VGA_BYTES = VGA_COLS * VGA_ROWS * 2; // 4 KB text+attr

const MASK_8 = 0xffn;
const MASK_16 = 0xffffn;
const MASK_32 = 0xffffffffn;
const MASK_64 = 0xffffffffffffffffn;

function maskFor(size: 8 | 16 | 32 | 64): bigint {
  return size === 8 ? MASK_8 : size === 16 ? MASK_16 : size === 32 ? MASK_32 : MASK_64;
}

function signBit(size: 8 | 16 | 32 | 64): bigint {
  return 1n << BigInt(size - 1);
}

function toSigned(val: bigint, size: 8 | 16 | 32 | 64): bigint {
  return BigInt.asIntN(size, val);
}

function computeParity(lowByte: bigint): boolean {
  let b = Number(lowByte & 0xffn);
  let ones = 0;
  while (b > 0) {
    ones += b & 1;
    b >>= 1;
  }
  return ones % 2 === 0;
}

function resolveRegAlias(alias: string): {
  base: RegisterName;
  size: 8 | 16 | 32 | 64;
  highByte?: boolean;
} | null {
  const r = alias.toLowerCase();
  const full: Record<string, RegisterName> = {
    rax: 'rax', rbx: 'rbx', rcx: 'rcx', rdx: 'rdx',
    rsi: 'rsi', rdi: 'rdi', rbp: 'rbp', rsp: 'rsp',
    r8: 'r8', r9: 'r9', r10: 'r10', r11: 'r11',
    r12: 'r12', r13: 'r13', r14: 'r14', r15: 'r15', rip: 'rip',
  };
  if (full[r]) return { base: full[r], size: 64 };

  const d32: Record<string, RegisterName> = {
    eax: 'rax', ebx: 'rbx', ecx: 'rcx', edx: 'rdx',
    esi: 'rsi', edi: 'rdi', ebp: 'rbp', esp: 'rsp',
    r8d: 'r8', r9d: 'r9', r10d: 'r10', r11d: 'r11',
    r12d: 'r12', r13d: 'r13', r14d: 'r14', r15d: 'r15',
  };
  if (d32[r]) return { base: d32[r], size: 32 };

  const w16: Record<string, RegisterName> = {
    ax: 'rax', bx: 'rbx', cx: 'rcx', dx: 'rdx',
    si: 'rsi', di: 'rdi', bp: 'rbp', sp: 'rsp',
    r8w: 'r8', r9w: 'r9', r10w: 'r10', r11w: 'r11',
    r12w: 'r12', r13w: 'r13', r14w: 'r14', r15w: 'r15',
  };
  if (w16[r]) return { base: w16[r], size: 16 };

  const b8l: Record<string, RegisterName> = {
    al: 'rax', bl: 'rbx', cl: 'rcx', dl: 'rdx',
    sil: 'rsi', dil: 'rdi', bpl: 'rbp', spl: 'rsp',
    r8b: 'r8', r9b: 'r9', r10b: 'r10', r11b: 'r11',
    r12b: 'r12', r13b: 'r13', r14b: 'r14', r15b: 'r15',
  };
  if (b8l[r]) return { base: b8l[r], size: 8 };

  const b8h: Record<string, RegisterName> = {
    ah: 'rax', bh: 'rbx', ch: 'rcx', dh: 'rdx',
  };
  if (b8h[r]) return { base: b8h[r], size: 8, highByte: true };

  return null;
}

function emptyRegs(): Record<RegisterName, bigint> {
  return {
    rax: 0n, rbx: 0n, rcx: 0n, rdx: 0n,
    rsi: 0n, rdi: 0n, rbp: 0n, rsp: 0n,
    r8: 0n, r9: 0n, r10: 0n, r11: 0n,
    r12: 0n, r13: 0n, r14: 0n, r15: 0n,
    rip: 0n,
  };
}

function emptyFlags(): CPUFlags {
  return { cf: false, pf: false, af: false, zf: false, sf: false, of: false, df: false };
}

function emptyXmm(): [bigint, bigint][] {
  return Array.from({ length: XMM_COUNT }, () => [0n, 0n] as [bigint, bigint]);
}

function cloneXmm(arr: [bigint, bigint][]): [bigint, bigint][] {
  return arr.map(([lo, hi]) => [lo, hi]);
}

function xmmIndex(reg?: string): number {
  const m = (reg ?? '').toLowerCase().match(/^[xy]mm(\d+)$/);
  if (!m) return -1;
  const idx = parseInt(m[1], 10);
  return idx >= 0 && idx < XMM_COUNT ? idx : -1;
}

function isYmmReg(reg?: string): boolean {
  return /^ymm(\d+)$/i.test(reg ?? '');
}

interface HistoryFrame {
  beforeRegs: Record<RegisterName, bigint>;
  beforePrevRegs: Record<RegisterName, bigint>;
  beforeXmm: [bigint, bigint][];
  beforePrevXmm: [bigint, bigint][];
  beforeFlags: CPUFlags;
  beforePrevFlags: CPUFlags;
  beforeStatus: RunStatus;
  beforeExitCode: number | null;
  beforeStdout: string;
  beforeSyscalls: number;
  beforeInstructions: number;
  afterRegs: Record<RegisterName, bigint>;
  afterPrevRegs: Record<RegisterName, bigint>;
  afterXmm: [bigint, bigint][];
  afterPrevXmm: [bigint, bigint][];
  afterFlags: CPUFlags;
  afterPrevFlags: CPUFlags;
  afterStatus: RunStatus;
  afterExitCode: number | null;
  afterStdout: string;
  afterSyscalls: number;
  afterInstructions: number;
  executedMnemonic: string;
  pushedCall: CallFrame | null;
  poppedCall: CallFrame | null;
  memDeltas: { addr: bigint; oldVal: number; newVal: number }[];
}

export class X64Emulator {
  private regs: Record<RegisterName, bigint> = emptyRegs();
  private prevRegs: Record<RegisterName, bigint> = emptyRegs();
  private xmm: [bigint, bigint][] = emptyXmm();
  private prevXmm: [bigint, bigint][] = emptyXmm();
  private ymmHi: [bigint, bigint][] = emptyXmm();
  private flags: CPUFlags = emptyFlags();
  private prevFlags: CPUFlags = emptyFlags();
  private program: CompiledProgram | null = null;
  private addrToIndex = new Map<bigint, number>();

  // Virtual memory segments mapped cleanly for minimal RAM overhead
  private memBase = 0x400000n;
  private memory: Uint8Array;
  private stackSize: number;
  private stackBase = 0x7fffffffe000n;
  private stackMemory: Uint8Array;
  private heapBreak = 0x404000n;
  private mmapCursor = 0x420000n;

  private status: RunStatus = 'idle';
  private exitCode: number | null = null;
  private lastError: string | null = null;
  private lastBreakpointNote: string | null = null;
  private lastWatchpointHit: string | null = null;
  private instructionsExecuted = 0;
  private syscallsExecuted = 0;
  private stdout = '';
  private stdinBytes: number[] = [];
  private stdinEof = false;
  private lowRamMode = true;

  // Virtual Hardware Timer (PIT) & Keyboard MMIO (0x510000..0x510018)
  private keyQueue: number[] = [];
  private pitStartMs = Date.now();
  private pitTicks = 0;

  // Full Virtual Hardware & Embedded Lab (MMIO 0x520000..0x5207FF + I/O ports)
  public readonly hardware = new VirtualHardwareBus();

  // Bounded memory access log for Cache & TLB simulation
  private memAccessLog: MemAccessEvent[] = [];
  private readonly maxMemAccessLog = 8192;
  private currentExecLine = 0;

  // Sparse live memory heatmap, coverage & branch profiler (bounded to stay low-RAM)
  private heatMap = new Map<string, MemoryHeatEntry>();
  private readonly maxHeatEntries = 2048;
  private trackingHeat = false;
  private callStack: CallFrame[] = [];
  private opcodeCounts = new Map<string, number>();
  private coveredLines = new Set<number>();
  private branchStats = new Map<string, BranchStat>();

  // Memory read/write watchpoints (data breakpoints)
  private watchpoints: { id: string; addr: bigint; size: number; mode: 'r' | 'w' | 'rw'; expr: string }[] = [];
  private rawWatchpoints: MemoryWatchpoint[] = [];
  private pendingWatchpointHit: string | null = null;

  // In-memory Virtual Filesystem (VFS) for offline open/read/write/lseek/close
  private vfsFiles = new Map<string, Uint8Array>();
  private openFds = new Map<number, { path: string; offset: number }>();
  private nextFd = 3;

  // Live byte patching undo stack
  private patchHistory: { addr: bigint; oldByte: number; newByte: number }[] = [];

  // Optional memory snapshot for byte-level diffing
  private memSnapshot: { baseAddr: bigint; data: Uint8Array } | null = null;

  // Bidirectional compact delta undo/redo timeline (capped at 128 frames for minimal RAM)
  private history: HistoryFrame[] = [];
  private historyCursor = 0; // 0 = start of buffer, history.length = live tip
  private activeDeltas: { addr: bigint; oldVal: number; newVal: number }[] | null = null;
  private maxHistory = 128;

  // CPU mode, virtual GUI framebuffer (0x500000), & VGA text mode (0xB8000)
  private cpuMode: CpuMode = 'x86-64';
  private framebuffer = new Uint8Array(FB_BYTES);
  private vgaText = new Uint8Array(VGA_BYTES);
  private vgaCursor = 0;
  private fbVersion = 0;

  // Memory protections & fault simulation
  private protections: MemoryProtections = {
    nx: true,
    roText: true,
    stackCanary: false,
    aslr: false,
    unalignedWarn: true,
  };
  private aslrOffset = 0n;
  private lastFault: string | null = null;
  private warnings: string[] = [];

  // Live ghost annotations, cycle estimator & trace recording
  private lastGhostAnnotation: { line: number; text: string } | null = null;
  private memReadBytes = 0;
  private memWriteBytes = 0;
  private stepMemReads = 0;
  private stepMemWrites = 0;
  private estCycles = 0;
  private recordTrace = true;
  private traceEntries: TraceEntry[] = [];
  private readonly maxTraceEntries = 2000;

  constructor(lowRamMode = true) {
    this.lowRamMode = lowRamMode;
    const arenaBytes = lowRamMode ? 256 * 1024 : 1024 * 1024;
    this.stackSize = lowRamMode ? 64 * 1024 : 256 * 1024;
    this.memory = new Uint8Array(arenaBytes);
    this.stackMemory = new Uint8Array(this.stackSize);
  }

  public setLowRamMode(enabled: boolean): void {
    if (this.lowRamMode === enabled) return;
    this.lowRamMode = enabled;
    const arenaBytes = enabled ? 256 * 1024 : 1024 * 1024;
    this.stackSize = enabled ? 64 * 1024 : 256 * 1024;
    this.memory = new Uint8Array(arenaBytes);
    this.stackMemory = new Uint8Array(this.stackSize);
    if (this.program) {
      this.loadProgram(this.program, '', '');
    }
  }

  public getAllocatedBytes(): number {
    return this.memory.byteLength + this.stackMemory.byteLength;
  }

  public loadProgram(program: CompiledProgram, argsStr = '', stdinStr = ''): void {
    this.program = program;
    this.memory.fill(0);
    this.stackMemory.fill(0);
    this.regs = emptyRegs();
    this.xmm = emptyXmm();
    this.prevXmm = emptyXmm();
    this.ymmHi = emptyXmm();
    this.flags = emptyFlags();
    this.addrToIndex.clear();
    this.stdout = '';
    this.stdinBytes = Array.from(new TextEncoder().encode(stdinStr));
    this.stdinEof = false;
    this.keyQueue = [];
    this.pitStartMs = Date.now();
    this.pitTicks = 0;
    this.hardware.reset();
    this.memAccessLog = [];
    this.currentExecLine = 0;
    this.exitCode = null;
    this.lastError = null;
    this.lastBreakpointNote = null;
    this.lastWatchpointHit = null;
    this.pendingWatchpointHit = null;
    this.instructionsExecuted = 0;
    this.syscallsExecuted = 0;
    this.history = [];
    this.historyCursor = 0;
    this.activeDeltas = null;
    this.heatMap.clear();
    this.callStack = [];
    this.opcodeCounts.clear();
    this.coveredLines.clear();
    this.branchStats.clear();
    this.openFds.clear();
    this.nextFd = 3;
    this.heapBreak = 0x404000n;
    this.mmapCursor = 0x420000n;
    this.trackingHeat = false;
    this.memSnapshot = null;
    this.patchHistory = [];
    this.cpuMode = program.cpuMode ?? 'x86-64';
    this.framebuffer.fill(0);
    this.vgaText.fill(0);
    this.vgaCursor = 0;
    this.fbVersion++;
    this.lastFault = null;
    this.warnings = [];
    this.lastGhostAnnotation = null;
    this.memReadBytes = 0;
    this.memWriteBytes = 0;
    this.estCycles = 0;
    this.traceEntries = [];
    this.aslrOffset = this.protections.aslr
      ? BigInt((Math.floor(Math.random() * 12) + 1) * 0x100)
      : 0n;
    this.stackBase = 0x7fffffffe000n - this.aslrOffset;

    // Load .text & .data into virtual arena (supports Real Mode org 0x7c00)
    this.writeBytesRaw(program.textBase, program.textBytes);
    if (program.dataBytes.length > 0) {
      this.writeBytesRaw(program.dataBase, program.dataBytes);
    }

    for (let i = 0; i < program.instructions.length; i++) {
      this.addrToIndex.set(program.instructions[i].address, i);
    }

    // Populate initial Linux process stack frame: [argc, argv0, argv1, ..., NULL, envp=NULL]
    const userArgs = argsStr.trim() ? argsStr.trim().split(/\s+/) : [];
    const argv = ['./program', ...userArgs];

    let sp = this.stackBase;
    const argPtrs: bigint[] = [];

    for (let i = argv.length - 1; i >= 0; i--) {
      const encoded = new TextEncoder().encode(argv[i] + '\0');
      sp -= BigInt(encoded.length);
      this.writeBytes(sp, encoded);
      argPtrs.unshift(sp);
    }

    // Align to 8 bytes
    sp &= ~7n;

    // envp = NULL
    sp -= 8n;
    this.writeMem(sp, 0n, 64);

    // argv NULL terminator
    sp -= 8n;
    this.writeMem(sp, 0n, 64);

    // argv pointers
    for (let i = argPtrs.length - 1; i >= 0; i--) {
      sp -= 8n;
      this.writeMem(sp, argPtrs[i], 64);
    }

    // argc
    sp -= 8n;
    this.writeMem(sp, BigInt(argv.length), 64);

    this.regs.rsp = sp;
    this.regs.rbp = sp;
    this.regs.rip = program.entryPoint;
    this.prevRegs = { ...this.regs };
    this.prevFlags = { ...this.flags };
    this.status = program.ok && program.instructions.length > 0 ? 'ready' : 'error';
    this.resolveWatchpoints();
  }

  public setVfsFiles(files: VfsFile[]): void {
    this.vfsFiles.clear();
    const enc = new TextEncoder();
    for (const f of files) {
      if (f.path.trim()) {
        this.vfsFiles.set(this.normalizeVfsPath(f.path), enc.encode(f.content));
      }
    }
  }

  public getVfsFiles(): VfsFile[] {
    const dec = new TextDecoder();
    const out: VfsFile[] = [];
    this.vfsFiles.forEach((bytes, path) => {
      out.push({ path, content: dec.decode(bytes) });
    });
    return out;
  }

  private normalizeVfsPath(p: string): string {
    const clean = p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    return clean.startsWith('/') ? clean : '/' + clean;
  }

  private readCString(addr: bigint, maxLen = 256): string {
    const bytes: number[] = [];
    for (let i = 0; i < maxLen; i++) {
      const loc = this.translateAddr(addr + BigInt(i));
      const b = loc ? loc.buf[loc.offset] : 0;
      if (b === 0) break;
      bytes.push(b);
    }
    return new TextDecoder().decode(new Uint8Array(bytes));
  }

  public setWatchpoints(wps: MemoryWatchpoint[]): void {
    this.rawWatchpoints = wps;
    this.resolveWatchpoints();
  }

  private resolveWatchpoints(): void {
    this.watchpoints = [];
    for (const wp of this.rawWatchpoints) {
      if (!wp.enabled || !wp.addrExpr.trim()) continue;
      const res = evalDebugExpr(wp.addrExpr, {
        regs: this.regs,
        flags: this.flags,
        symbols: this.program?.symbols,
        readBytes: (addr, count) => this.readBytes(addr, count),
      });
      if (res.ok) {
        this.watchpoints.push({
          id: wp.id,
          addr: BigInt.asUintN(64, res.value),
          size: Math.max(1, wp.size),
          mode: wp.mode,
          expr: wp.addrExpr,
        });
      }
    }
  }

  private checkWatchpoint(addr: bigint, kind: 'r' | 'w'): void {
    if (!this.trackingHeat || this.watchpoints.length === 0 || this.pendingWatchpointHit) return;
    for (const wp of this.watchpoints) {
      if (wp.mode !== 'rw' && wp.mode !== kind) continue;
      if (addr >= wp.addr && addr < wp.addr + BigInt(wp.size)) {
        const line = this.getCurrentLine();
        this.pendingWatchpointHit = `Watchpoint (${kind === 'r' ? 'READ' : 'WRITE'}) hit at ${formatHex64(addr, 6)} [${wp.expr}] on line ${line ?? '?'}`;
        return;
      }
    }
  }

  public patchByte(addr: bigint, value: number): boolean {
    const loc = this.translateAddr(addr);
    if (!loc) return false;
    const next = value & 0xff;
    this.patchHistory.push({ addr, oldByte: loc.buf[loc.offset], newByte: next });
    loc.buf[loc.offset] = next;
    return true;
  }

  public undoLastPatch(): boolean {
    const last = this.patchHistory.pop();
    if (!last) return false;
    const loc = this.translateAddr(last.addr);
    if (loc) loc.buf[loc.offset] = last.oldByte;
    return true;
  }

  public clearPatches(): void {
    while (this.undoLastPatch()) {
      // revert all
    }
  }

  public appendStdin(text: string): void {
    const encoded = new TextEncoder().encode(text);
    for (let i = 0; i < encoded.length; i++) this.stdinBytes.push(encoded[i]);
    this.stdinEof = false;
    if (this.status === 'waiting_input') {
      this.status = 'paused';
    }
  }

  public sendStdinEof(): void {
    this.stdinEof = true;
    if (this.status === 'waiting_input') {
      this.status = 'paused';
    }
  }

  public clearStdin(): void {
    this.stdinBytes = [];
    this.stdinEof = false;
  }

  public pushKey(code: number): void {
    const b = code & 0xff;
    if (this.keyQueue.length < 128) this.keyQueue.push(b);
    // Also feed BIOS int 0x16 / waiting stdin seamlessly
    if (this.status === 'waiting_input') {
      this.stdinBytes.push(b);
      this.status = 'paused';
    }
  }

  public getKeyQueueLen(): number {
    return this.keyQueue.length;
  }

  public getMemAccessLog(): MemAccessEvent[] {
    return this.memAccessLog;
  }

  public clearMemAccessLog(): void {
    this.memAccessLog = [];
  }

  private recordMemAccess(addr: bigint, size: number, kind: 'r' | 'w'): void {
    if (this.memAccessLog.length >= this.maxMemAccessLog) {
      this.memAccessLog.shift();
    }
    this.memAccessLog.push({ addr, size, kind, line: this.currentExecLine });
  }

  public setProtections(prot: MemoryProtections): void {
    this.protections = { ...prot };
  }

  public getProtections(): MemoryProtections {
    return { ...this.protections };
  }

  public setTraceRecording(enabled: boolean): void {
    this.recordTrace = enabled;
  }

  public getTrace(): TraceEntry[] {
    return this.traceEntries;
  }

  public clearTrace(): void {
    this.traceEntries = [];
  }

  public getFramebuffer(): Uint8Array {
    return this.framebuffer;
  }

  public getVgaText(): Uint8Array {
    return this.vgaText;
  }

  public clearDisplay(): void {
    this.framebuffer.fill(0);
    this.vgaText.fill(0);
    this.vgaCursor = 0;
    this.fbVersion++;
  }

  private putVgaChar(chCode: number): void {
    if (chCode === 10 || chCode === 13) {
      if (chCode === 10) {
        const row = Math.floor(this.vgaCursor / VGA_COLS);
        this.vgaCursor = Math.min(VGA_COLS * VGA_ROWS - 1, (row + 1) * VGA_COLS);
      }
      this.fbVersion++;
      return;
    }
    if (this.vgaCursor >= VGA_COLS * VGA_ROWS) {
      this.vgaText.copyWithin(0, VGA_COLS * 2);
      this.vgaText.fill(0, (VGA_ROWS - 1) * VGA_COLS * 2);
      this.vgaCursor = (VGA_ROWS - 1) * VGA_COLS;
    }
    const off = this.vgaCursor * 2;
    this.vgaText[off] = chCode & 0xff;
    this.vgaText[off + 1] = 0x0f;
    this.vgaCursor++;
    this.fbVersion++;
  }

  private writeBytesRaw(addr: bigint, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) {
      const loc = this.translateAddr(addr + BigInt(i));
      if (loc) loc.buf[loc.offset] = bytes[i];
    }
  }

  private translateAddr(addr: bigint): { buf: Uint8Array; offset: number; seg: 'mem' | 'stack' | 'fb' | 'vga' } | null {
    // 1. Virtual GUI Framebuffer (0x500000..0x50FA00)
    if (addr >= FB_BASE && addr < FB_BASE + BigInt(FB_BYTES)) {
      return { buf: this.framebuffer, offset: Number(addr - FB_BASE), seg: 'fb' };
    }
    // 2. VGA Text Console (0xB8000..0xB8FA0)
    if (addr >= VGA_BASE && addr < VGA_BASE + BigInt(VGA_BYTES)) {
      return { buf: this.vgaText, offset: Number(addr - VGA_BASE), seg: 'vga' };
    }
    // 3. Real Mode 16-bit low origin (e.g. 0x7c00)
    if (addr >= 0x7000n && addr < 0x10000n) {
      return { buf: this.memory, offset: Number(addr - 0x7000n), seg: 'mem' };
    }
    // 4. Main virtual arena (0x400000..)
    const lowStart = this.memBase;
    const lowEnd = lowStart + BigInt(this.memory.byteLength);
    if (addr >= lowStart && addr < lowEnd) {
      return { buf: this.memory, offset: Number(addr - lowStart), seg: 'mem' };
    }
    // 5. Stack segment
    const stkStart = this.stackBase - BigInt(this.stackSize);
    if (addr >= stkStart && addr < this.stackBase) {
      return { buf: this.stackMemory, offset: Number(addr - stkStart), seg: 'stack' };
    }
    return null;
  }

  private recordHeat(addr: bigint, kind: 'r' | 'w'): void {
    if (!this.trackingHeat) return;
    const key = addr.toString(16);
    let entry = this.heatMap.get(key);
    if (!entry) {
      if (this.heatMap.size >= this.maxHeatEntries) {
        const oldest = this.heatMap.keys().next().value;
        if (oldest !== undefined) this.heatMap.delete(oldest);
      }
      entry = { reads: 0, writes: 0, lastStep: this.instructionsExecuted };
      this.heatMap.set(key, entry);
    }
    if (kind === 'r') entry.reads++;
    else entry.writes++;
    entry.lastStep = this.instructionsExecuted;
    this.checkWatchpoint(addr, kind);
  }

  public getHeat(addr: bigint): MemoryHeatEntry | undefined {
    return this.heatMap.get(addr.toString(16));
  }

  public resetHeatmap(): void {
    this.heatMap.clear();
  }

  public saveMemorySnapshot(baseAddr: bigint, size = 256): void {
    const aligned = baseAddr & ~0xfn;
    const data = this.readBytes(aligned, size);
    this.memSnapshot = { baseAddr: aligned, data };
  }

  public clearMemorySnapshot(): void {
    this.memSnapshot = null;
  }

  public getMemorySnapshotInfo(): { baseAddr: bigint; size: number } | null {
    if (!this.memSnapshot) return null;
    return { baseAddr: this.memSnapshot.baseAddr, size: this.memSnapshot.data.length };
  }

  public getSnapshotByte(addr: bigint): number | undefined {
    if (!this.memSnapshot) return undefined;
    const diff = Number(addr - this.memSnapshot.baseAddr);
    if (diff < 0 || diff >= this.memSnapshot.data.length) return undefined;
    return this.memSnapshot.data[diff];
  }

  public readBytes(addr: bigint, count: number): Uint8Array {
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const loc = this.translateAddr(addr + BigInt(i));
      out[i] = loc ? loc.buf[loc.offset] : 0;
    }
    return out;
  }

  public writeBytes(addr: bigint, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) {
      const target = addr + BigInt(i);
      const loc = this.translateAddr(target);
      if (loc) {
        if (this.activeDeltas) {
          this.activeDeltas.push({ addr: target, oldVal: loc.buf[loc.offset], newVal: bytes[i] });
        }
        loc.buf[loc.offset] = bytes[i];
        this.recordHeat(target, 'w');
      }
    }
  }

  public readMem(addr: bigint, size: 8 | 16 | 32 | 64): bigint {
    // Hardware MMIO: PIT timer & Keyboard buffer (0x510000..0x510018)
    if (addr >= 0x510000n && addr < 0x510018n) {
      if (addr === 0x510000n) {
        return BigInt.asUintN(size, BigInt(Date.now() - this.pitStartMs));
      }
      if (addr === 0x510008n) {
        return this.keyQueue.length > 0 ? 1n : 0n;
      }
      if (addr === 0x510009n) {
        const k = this.keyQueue.shift() ?? 0;
        return BigInt(k);
      }
      if (addr === 0x510010n) {
        return BigInt.asUintN(size, BigInt(this.pitTicks));
      }
      return 0n;
    }
    // Virtual Hardware & Embedded Lab MMIO (0x520000..0x520FFF)
    if (addr >= HW_MMIO_BASE && addr < HW_MMIO_END) {
      const n = size / 8;
      this.memReadBytes += n;
      this.stepMemReads += n;
      this.recordMemAccess(addr, n, 'r');
      let val = 0n;
      for (let i = 0; i < n; i++) {
        val |= BigInt(this.hardware.readByte(addr + BigInt(i))) << BigInt(i * 8);
      }
      return val;
    }
    if (addr === 0n && this.protections.nx) {
      this.lastFault = 'SIGSEGV: Null pointer dereference on read (0x0).';
      throw new Error(this.lastFault);
    }
    const n = size / 8;
    if (this.protections.unalignedWarn && n > 1 && addr % BigInt(n) !== 0n && this.warnings.length < 20) {
      this.warnings.push(`Unaligned ${size}-bit read at 0x${addr.toString(16)}`);
    }
    this.memReadBytes += n;
    this.stepMemReads += n;
    this.recordMemAccess(addr, n, 'r');
    let val = 0n;
    for (let i = 0; i < n; i++) {
      const target = addr + BigInt(i);
      const loc = this.translateAddr(target);
      const b = loc ? BigInt(loc.buf[loc.offset]) : 0n;
      if (loc && loc.seg !== 'fb' && loc.seg !== 'vga') this.recordHeat(target, 'r');
      val |= b << BigInt(i * 8);
    }
    return val;
  }

  public writeMem(addr: bigint, val: bigint, size: 8 | 16 | 32 | 64): void {
    if (addr === 0n) {
      this.lastFault = 'SIGSEGV: Null pointer dereference on write (0x0).';
      throw new Error(this.lastFault);
    }
    if (
      this.protections.roText &&
      this.program &&
      this.program.textBytes.length > 0 &&
      addr >= this.program.textBase &&
      addr < this.program.textBase + BigInt(this.program.textBytes.length)
    ) {
      this.lastFault = `SIGSEGV: Write to read-only .text section at 0x${addr.toString(16)}.`;
      throw new Error(this.lastFault);
    }
    // Hardware MMIO writes (clear keyboard buffer or reset timer)
    if (addr >= 0x510000n && addr < 0x510018n) {
      if (addr === 0x510008n || addr === 0x510009n) this.keyQueue = [];
      else if (addr === 0x510010n) this.pitTicks = 0;
      return;
    }
    // Virtual Hardware & Embedded Lab MMIO (0x520000..0x520FFF)
    if (addr >= HW_MMIO_BASE && addr < HW_MMIO_END) {
      const n = size / 8;
      this.memWriteBytes += n;
      this.stepMemWrites += n;
      this.recordMemAccess(addr, n, 'w');
      let v = BigInt.asUintN(size, val);
      for (let i = 0; i < n; i++) {
        this.hardware.writeByte(addr + BigInt(i), Number(v & 0xffn));
        v >>= 8n;
      }
      return;
    }
    const n = size / 8;
    if (this.protections.unalignedWarn && n > 1 && addr % BigInt(n) !== 0n && this.warnings.length < 20) {
      this.warnings.push(`Unaligned ${size}-bit write at 0x${addr.toString(16)}`);
    }
    this.memWriteBytes += n;
    this.stepMemWrites += n;
    if (addr < FB_BASE || addr >= FB_BASE + BigInt(FB_BYTES)) {
      this.recordMemAccess(addr, n, 'w');
    }
    let v = BigInt.asUintN(size, val);
    let touchedDisplay = false;
    for (let i = 0; i < n; i++) {
      const target = addr + BigInt(i);
      const loc = this.translateAddr(target);
      const nextByte = Number(v & 0xffn);
      if (loc) {
        if (loc.seg === 'fb' || loc.seg === 'vga') {
          touchedDisplay = true;
        } else {
          if (this.activeDeltas) {
            this.activeDeltas.push({ addr: target, oldVal: loc.buf[loc.offset], newVal: nextByte });
          }
          this.recordHeat(target, 'w');
        }
        loc.buf[loc.offset] = nextByte;
      }
      v >>= 8n;
    }
    if (touchedDisplay) this.fbVersion++;
  }

  private readXmmOperand(op: Operand): [bigint, bigint] {
    if (op.kind === 'reg') {
      const idx = xmmIndex(op.reg);
      if (idx >= 0) return [this.xmm[idx][0], this.xmm[idx][1]];
      return [this.readOp(op, 64), 0n];
    }
    if (op.kind === 'mem') {
      const addr = this.evalMemAddr(op);
      return [this.readMem(addr, 64), this.readMem(addr + 8n, 64)];
    }
    return [this.readOp(op, 64), 0n];
  }

  private writeXmmOperand(op: Operand, lo: bigint, hi: bigint): void {
    if (op.kind === 'reg') {
      const idx = xmmIndex(op.reg);
      if (idx >= 0) this.xmm[idx] = [lo & MASK_64, hi & MASK_64];
      else this.setReg(op.reg ?? '', lo);
    } else if (op.kind === 'mem') {
      const addr = this.evalMemAddr(op);
      this.writeMem(addr, lo, 64);
      this.writeMem(addr + 8n, hi, 64);
    }
  }

  private packedF32Op(
    a: [bigint, bigint],
    b: [bigint, bigint],
    fn: (x: number, y: number) => number,
  ): [bigint, bigint] {
    const ab = new ArrayBuffer(16);
    const bb = new ArrayBuffer(16);
    const rb = new ArrayBuffer(16);
    const av = new DataView(ab);
    const bv = new DataView(bb);
    const rv = new DataView(rb);
    av.setBigUint64(0, a[0], true);
    av.setBigUint64(8, a[1], true);
    bv.setBigUint64(0, b[0], true);
    bv.setBigUint64(8, b[1], true);
    for (let i = 0; i < 4; i++) {
      rv.setFloat32(i * 4, fn(av.getFloat32(i * 4, true), bv.getFloat32(i * 4, true)), true);
    }
    return [rv.getBigUint64(0, true), rv.getBigUint64(8, true)];
  }

  private scalarF64Op(
    aLo: bigint,
    bLo: bigint,
    fn: (x: number, y: number) => number,
  ): bigint {
    const buf = new ArrayBuffer(16);
    const dv = new DataView(buf);
    dv.setBigUint64(0, aLo, true);
    dv.setBigUint64(8, bLo, true);
    dv.setFloat64(0, fn(dv.getFloat64(0, true), dv.getFloat64(8, true)), true);
    return dv.getBigUint64(0, true);
  }

  public setRegisterValue(reg: RegisterName, val: bigint): void {
    this.prevRegs = { ...this.regs };
    this.regs[reg] = BigInt.asUintN(64, val);
  }

  private getReg(alias: string): bigint {
    const info = resolveRegAlias(alias);
    if (!info) return 0n;
    const raw = this.regs[info.base];
    if (info.highByte) return (raw >> 8n) & 0xffn;
    return raw & maskFor(info.size);
  }

  private setReg(alias: string, val: bigint): void {
    const info = resolveRegAlias(alias);
    if (!info) return;
    if (info.highByte) {
      this.regs[info.base] = (this.regs[info.base] & ~0xff00n) | ((val & 0xffn) << 8n);
    } else if (info.size === 32) {
      // x86-64 architectural rule: writing 32-bit register zero-extends to 64 bits
      this.regs[info.base] = val & MASK_32;
    } else if (info.size === 64) {
      this.regs[info.base] = val & MASK_64;
    } else {
      const m = maskFor(info.size);
      this.regs[info.base] = (this.regs[info.base] & ~m) | (val & m);
    }
  }

  private evalMemAddr(op: Operand): bigint {
    let addr = op.disp ?? 0n;
    if (op.memLabel && this.program?.symbols.has(op.memLabel)) {
      addr += this.program.symbols.get(op.memLabel)!;
    }
    if (op.base) addr += this.getReg(op.base);
    if (op.index) addr += this.getReg(op.index) * BigInt(op.scale ?? 1);
    return addr & MASK_64;
  }

  private operandSize(op: Operand, fallback: 8 | 16 | 32 | 64 = 64): 8 | 16 | 32 | 64 {
    if (op.size && op.size !== 128 && op.size !== 256) return op.size;
    if (op.kind === 'reg' && op.reg) return resolveRegAlias(op.reg)?.size ?? fallback;
    return fallback;
  }

  private readOp(op: Operand, size?: 8 | 16 | 32 | 64): bigint {
    const sz = size ?? this.operandSize(op);
    if (op.kind === 'reg' && op.reg) return this.getReg(op.reg) & maskFor(sz);
    if (op.kind === 'imm') return (op.imm ?? 0n) & maskFor(sz);
    if (op.kind === 'label' && op.label) {
      return (this.program?.symbols.get(op.label) ?? 0n) & maskFor(sz);
    }
    if (op.kind === 'mem') return this.readMem(this.evalMemAddr(op), sz);
    return 0n;
  }

  private writeOp(op: Operand, val: bigint, size?: 8 | 16 | 32 | 64): void {
    const sz = size ?? this.operandSize(op);
    if (op.kind === 'reg' && op.reg) this.setReg(op.reg, val);
    else if (op.kind === 'mem') this.writeMem(this.evalMemAddr(op), val, sz);
  }

  private packRflags(): bigint {
    let r = 0x202n; // reserved bit 1 + IF bit 9
    if (this.flags.cf) r |= 1n << 0n;
    if (this.flags.pf) r |= 1n << 2n;
    if (this.flags.af) r |= 1n << 4n;
    if (this.flags.zf) r |= 1n << 6n;
    if (this.flags.sf) r |= 1n << 7n;
    if (this.flags.df) r |= 1n << 10n;
    if (this.flags.of) r |= 1n << 11n;
    return r;
  }

  private setLogicFlags(result: bigint, size: 8 | 16 | 32 | 64): void {
    const m = maskFor(size);
    const r = result & m;
    this.flags.cf = false;
    this.flags.of = false;
    this.flags.af = false;
    this.flags.zf = r === 0n;
    this.flags.sf = (r & signBit(size)) !== 0n;
    this.flags.pf = computeParity(r);
  }

  private setAddFlags(a: bigint, b: bigint, size: 8 | 16 | 32 | 64): bigint {
    const m = maskFor(size);
    const sb = signBit(size);
    const au = a & m;
    const bu = b & m;
    const raw = au + bu;
    const r = raw & m;
    this.flags.cf = raw > m;
    this.flags.of = ((~(au ^ bu) & (au ^ r)) & sb) !== 0n;
    this.flags.zf = r === 0n;
    this.flags.sf = (r & sb) !== 0n;
    this.flags.pf = computeParity(r);
    this.flags.af = ((au ^ bu ^ r) & 0x10n) !== 0n;
    return r;
  }

  private setSubFlags(a: bigint, b: bigint, size: 8 | 16 | 32 | 64): bigint {
    const m = maskFor(size);
    const sb = signBit(size);
    const au = a & m;
    const bu = b & m;
    const r = (au - bu) & m;
    this.flags.cf = au < bu;
    this.flags.of = (((au ^ bu) & (au ^ r)) & sb) !== 0n;
    this.flags.zf = r === 0n;
    this.flags.sf = (r & sb) !== 0n;
    this.flags.pf = computeParity(r);
    this.flags.af = ((au ^ bu ^ r) & 0x10n) !== 0n;
    return r;
  }

  private evalCondition(cond: string): boolean {
    const f = this.flags;
    switch (cond) {
      case 'e':
      case 'z':
        return f.zf;
      case 'ne':
      case 'nz':
        return !f.zf;
      case 'l':
      case 'nge':
        return f.sf !== f.of;
      case 'le':
      case 'ng':
        return f.zf || f.sf !== f.of;
      case 'g':
      case 'nle':
        return !f.zf && f.sf === f.of;
      case 'ge':
      case 'nl':
        return f.sf === f.of;
      case 'b':
      case 'c':
      case 'nae':
        return f.cf;
      case 'be':
      case 'na':
        return f.cf || f.zf;
      case 'a':
      case 'nbe':
        return !f.cf && !f.zf;
      case 'ae':
      case 'nc':
      case 'nb':
        return !f.cf;
      case 's':
        return f.sf;
      case 'ns':
        return !f.sf;
      case 'o':
        return f.of;
      case 'no':
        return !f.of;
      case 'p':
      case 'pe':
        return f.pf;
      case 'np':
      case 'po':
        return !f.pf;
      default:
        return false;
    }
  }

  private executeSyscall(isInt80 = false): void {
    this.syscallsExecuted++;
    const num = Number(this.regs.rax);

    if (isInt80) {
      if (num === 3) {
        // 32-bit read(ebx=fd, ecx=buf, edx=count)
        const count = Math.min(Number(this.regs.rdx), 65536);
        if (this.stdinBytes.length === 0) {
          if (this.stdinEof) {
            this.regs.rax = 0n;
            return;
          }
          this.status = 'waiting_input';
          return;
        }
        const slice = this.stdinBytes.splice(0, count);
        this.writeBytes(this.regs.rcx, new Uint8Array(slice));
        this.regs.rax = BigInt(slice.length);
      } else if (num === 4) {
        // 32-bit write(ebx, ecx, edx)
        const count = Math.min(Number(this.regs.rdx), 65536);
        const bytes = this.readBytes(this.regs.rcx, count);
        for (let i = 0; i < Math.min(count, 256); i++) this.recordHeat(this.regs.rcx + BigInt(i), 'r');
        this.stdout += new TextDecoder().decode(bytes);
        this.regs.rax = BigInt(count);
      } else if (num === 1) {
        this.exitCode = Number(this.regs.rbx & 0xffn);
        this.status = 'exited';
      }
      return;
    }

    switch (num) {
      case 0: {
        // sys_read(fd=rdi, buf=rsi, count=rdx)
        const fd = Number(this.regs.rdi);
        const count = Math.min(Number(this.regs.rdx), 65536);
        if (fd >= 3) {
          const handle = this.openFds.get(fd);
          if (!handle) {
            this.regs.rax = BigInt.asUintN(64, -9n); // EBADF
            break;
          }
          const data = this.vfsFiles.get(handle.path) ?? new Uint8Array(0);
          const end = Math.min(data.length, handle.offset + count);
          const slice = data.slice(handle.offset, end);
          handle.offset = end;
          this.writeBytes(this.regs.rsi, slice);
          this.regs.rax = BigInt(slice.length);
          break;
        }
        if (this.stdinBytes.length === 0) {
          if (this.stdinEof) {
            this.regs.rax = 0n;
            break;
          }
          this.status = 'waiting_input';
          return;
        }
        const slice = this.stdinBytes.splice(0, count);
        this.writeBytes(this.regs.rsi, new Uint8Array(slice));
        this.regs.rax = BigInt(slice.length);
        break;
      }
      case 1: {
        // sys_write(fd=rdi, buf=rsi, count=rdx)
        const fd = Number(this.regs.rdi);
        const count = Math.min(Number(this.regs.rdx), 65536);
        const bytes = this.readBytes(this.regs.rsi, count);
        for (let i = 0; i < Math.min(count, 256); i++) this.recordHeat(this.regs.rsi + BigInt(i), 'r');
        if (fd === 1 || fd === 2) {
          this.stdout += new TextDecoder().decode(bytes);
          this.regs.rax = BigInt(count);
        } else if (fd >= 3) {
          const handle = this.openFds.get(fd);
          if (!handle) {
            this.regs.rax = BigInt.asUintN(64, -9n); // EBADF
            break;
          }
          const prev = this.vfsFiles.get(handle.path) ?? new Uint8Array(0);
          const nextLen = Math.max(prev.length, handle.offset + bytes.length);
          const merged = new Uint8Array(nextLen);
          merged.set(prev, 0);
          merged.set(bytes, handle.offset);
          this.vfsFiles.set(handle.path, merged);
          handle.offset += bytes.length;
          this.regs.rax = BigInt(bytes.length);
        } else {
          this.regs.rax = BigInt(count);
        }
        break;
      }
      case 2:
      case 257: {
        // sys_open(pathname=rdi, flags=rsi) / sys_openat(dirfd=rdi, pathname=rsi, flags=rdx)
        const pathPtr = num === 257 ? this.regs.rsi : this.regs.rdi;
        const flags = Number(num === 257 ? this.regs.rdx : this.regs.rsi);
        const path = this.normalizeVfsPath(this.readCString(pathPtr));
        const O_CREAT = 0x40;
        const O_TRUNC = 0x200;
        if (!this.vfsFiles.has(path)) {
          if ((flags & O_CREAT) !== 0) {
            this.vfsFiles.set(path, new Uint8Array(0));
          } else {
            this.regs.rax = BigInt.asUintN(64, -2n); // ENOENT
            break;
          }
        } else if ((flags & O_TRUNC) !== 0) {
          this.vfsFiles.set(path, new Uint8Array(0));
        }
        const fd = this.nextFd++;
        this.openFds.set(fd, { path, offset: 0 });
        this.regs.rax = BigInt(fd);
        break;
      }
      case 3: {
        // sys_close(fd=rdi)
        const fd = Number(this.regs.rdi);
        if (this.openFds.delete(fd) || fd <= 2) this.regs.rax = 0n;
        else this.regs.rax = BigInt.asUintN(64, -9n);
        break;
      }
      case 8: {
        // sys_lseek(fd=rdi, offset=rsi, whence=rdx)
        const fd = Number(this.regs.rdi);
        const off = Number(BigInt.asIntN(64, this.regs.rsi));
        const whence = Number(this.regs.rdx);
        const handle = this.openFds.get(fd);
        if (!handle) {
          this.regs.rax = BigInt.asUintN(64, -9n);
          break;
        }
        const dataLen = this.vfsFiles.get(handle.path)?.length ?? 0;
        const nextOff = whence === 0 ? off : whence === 1 ? handle.offset + off : dataLen + off;
        handle.offset = Math.max(0, nextOff);
        this.regs.rax = BigInt(handle.offset);
        break;
      }
      case 9: {
        // sys_mmap(addr=rdi, length=rsi, ...) — simple page-aligned arena allocator
        const rawLen = Math.max(4096, Number(this.regs.rsi));
        const alignedLen = (rawLen + 0xfff) & ~0xfff;
        const limit = this.memBase + BigInt(this.memory.byteLength);
        if (this.mmapCursor + BigInt(alignedLen) > limit) {
          this.regs.rax = BigInt.asUintN(64, -12n); // ENOMEM
          break;
        }
        const base = this.mmapCursor;
        this.mmapCursor += BigInt(alignedLen);
        this.regs.rax = base;
        break;
      }
      case 11: {
        // sys_munmap
        this.regs.rax = 0n;
        break;
      }
      case 12: {
        // sys_brk
        const req = this.regs.rdi;
        if (req >= 0x404000n && req < this.mmapCursor) {
          this.heapBreak = req;
        }
        this.regs.rax = this.heapBreak;
        break;
      }
      case 39: {
        // sys_getpid
        this.regs.rax = 1337n;
        break;
      }
      case 60:
      case 231: {
        // sys_exit / sys_exit_group
        this.exitCode = Number(this.regs.rdi & 0xffn);
        this.status = 'exited';
        break;
      }
      case 201: {
        // sys_time
        const t = BigInt(Math.floor(Date.now() / 1000));
        if (this.regs.rdi !== 0n) this.writeMem(this.regs.rdi, t, 64);
        this.regs.rax = t;
        break;
      }
      default: {
        this.regs.rax = 0n;
        break;
      }
    }
  }

  public step(): boolean {
    if (!this.program || this.status === 'exited' || this.status === 'error' || this.status === 'waiting_input') {
      return false;
    }

    const idx = this.addrToIndex.get(this.regs.rip);
    if (idx === undefined) {
      this.status = 'exited';
      this.exitCode = this.exitCode ?? 0;
      return false;
    }

    const instr = this.program.instructions[idx];
    const m = instr.mnemonic.toLowerCase();
    this.currentExecLine = instr.sourceLine;

    // Truncate redo tail if executing a new step from an earlier scrubbed frame
    if (this.historyCursor < this.history.length) {
      this.history.length = this.historyCursor;
    }

    const beforeRegs = { ...this.regs };
    const beforePrevRegs = { ...this.prevRegs };
    const beforeXmm = cloneXmm(this.xmm);
    const beforePrevXmm = cloneXmm(this.prevXmm);
    const beforeFlags = { ...this.flags };
    const beforePrevFlags = { ...this.prevFlags };
    const beforeStatus = this.status;
    const beforeExitCode = this.exitCode;
    const beforeStdout = this.stdout;
    const beforeSyscalls = this.syscallsExecuted;
    const beforeInstructions = this.instructionsExecuted;
    const memDeltas: { addr: bigint; oldVal: number; newVal: number }[] = [];
    let pushedCall: CallFrame | null = null;
    let poppedCall: CallFrame | null = null;

    this.activeDeltas = memDeltas;
    this.trackingHeat = true;
    this.lastBreakpointNote = null;
    this.pendingWatchpointHit = null;
    this.lastWatchpointHit = null;

    this.prevRegs = { ...this.regs };
    this.prevXmm = cloneXmm(this.xmm);
    this.prevFlags = { ...this.flags };

    const nextAddr =
      idx + 1 < this.program.instructions.length
        ? this.program.instructions[idx + 1].address
        : instr.address + BigInt(instr.bytes.length);

    let branched = false;
    const [d, s, t] = instr.operands;
    const rep = instr.repPrefix;

    try {
      switch (m) {
        case 'nop':
          break;
        case 'hlt':
        case 'int3':
          this.status = 'paused';
          break;
        case 'mov':
        case 'movabs': {
          const sz =
            d.kind === 'reg'
              ? this.operandSize(d)
              : this.operandSize(s, d.size && d.size !== 128 && d.size !== 256 ? d.size : 64);
          this.writeOp(d, this.readOp(s, sz), sz);
          break;
        }
        case 'movzx': {
          const dstSz = this.operandSize(d, 64);
          const srcSz = this.operandSize(s, 8);
          this.writeOp(d, this.readOp(s, srcSz), dstSz);
          break;
        }
        case 'movsx':
        case 'movsxd': {
          const dstSz = this.operandSize(d, 64);
          const srcSz = this.operandSize(s, 32);
          const signed = toSigned(this.readOp(s, srcSz), srcSz);
          this.writeOp(d, BigInt.asUintN(dstSz, signed), dstSz);
          break;
        }
        case 'lea': {
          const addr = s.kind === 'mem' ? this.evalMemAddr(s) : this.readOp(s, 64);
          this.writeOp(d, addr, 64);
          break;
        }
        case 'xchg': {
          const sz = this.operandSize(d, 64);
          const a = this.readOp(d, sz);
          const b = this.readOp(s, sz);
          this.writeOp(d, b, sz);
          this.writeOp(s, a, sz);
          break;
        }
        case 'push': {
          const val = this.readOp(d, 64);
          this.regs.rsp = (this.regs.rsp - 8n) & MASK_64;
          this.writeMem(this.regs.rsp, val, 64);
          break;
        }
        case 'pop': {
          const val = this.readMem(this.regs.rsp, 64);
          this.regs.rsp = (this.regs.rsp + 8n) & MASK_64;
          this.writeOp(d, val, 64);
          break;
        }
        case 'pushfq': {
          this.regs.rsp = (this.regs.rsp - 8n) & MASK_64;
          this.writeMem(this.regs.rsp, this.packRflags(), 64);
          break;
        }
        case 'popfq': {
          const rf = this.readMem(this.regs.rsp, 64);
          this.regs.rsp = (this.regs.rsp + 8n) & MASK_64;
          this.flags.cf = (rf & (1n << 0n)) !== 0n;
          this.flags.pf = (rf & (1n << 2n)) !== 0n;
          this.flags.af = (rf & (1n << 4n)) !== 0n;
          this.flags.zf = (rf & (1n << 6n)) !== 0n;
          this.flags.sf = (rf & (1n << 7n)) !== 0n;
          this.flags.df = (rf & (1n << 10n)) !== 0n;
          this.flags.of = (rf & (1n << 11n)) !== 0n;
          break;
        }
        case 'add': {
          const sz = this.operandSize(d, 64);
          this.writeOp(d, this.setAddFlags(this.readOp(d, sz), this.readOp(s, sz), sz), sz);
          break;
        }
        case 'sub': {
          const sz = this.operandSize(d, 64);
          this.writeOp(d, this.setSubFlags(this.readOp(d, sz), this.readOp(s, sz), sz), sz);
          break;
        }
        case 'cmp': {
          const sz =
            d.kind === 'reg'
              ? this.operandSize(d)
              : d.size && d.size !== 128 && d.size !== 256
                ? d.size
                : this.operandSize(s, 64);
          this.setSubFlags(this.readOp(d, sz), this.readOp(s, sz), sz);
          break;
        }
        case 'inc': {
          const sz = this.operandSize(d, 64);
          const prevCf = this.flags.cf;
          this.writeOp(d, this.setAddFlags(this.readOp(d, sz), 1n, sz), sz);
          this.flags.cf = prevCf;
          break;
        }
        case 'dec': {
          const sz = this.operandSize(d, 64);
          const prevCf = this.flags.cf;
          this.writeOp(d, this.setSubFlags(this.readOp(d, sz), 1n, sz), sz);
          this.flags.cf = prevCf;
          break;
        }
        case 'neg': {
          const sz = this.operandSize(d, 64);
          this.writeOp(d, this.setSubFlags(0n, this.readOp(d, sz), sz), sz);
          break;
        }
        case 'not': {
          const sz = this.operandSize(d, 64);
          this.writeOp(d, ~this.readOp(d, sz) & maskFor(sz), sz);
          break;
        }
        case 'and': {
          const sz = this.operandSize(d, 64);
          const r = this.readOp(d, sz) & this.readOp(s, sz);
          this.setLogicFlags(r, sz);
          this.writeOp(d, r, sz);
          break;
        }
        case 'or': {
          const sz = this.operandSize(d, 64);
          const r = this.readOp(d, sz) | this.readOp(s, sz);
          this.setLogicFlags(r, sz);
          this.writeOp(d, r, sz);
          break;
        }
        case 'xor': {
          const sz = this.operandSize(d, 64);
          const r = this.readOp(d, sz) ^ this.readOp(s, sz);
          this.setLogicFlags(r, sz);
          this.writeOp(d, r, sz);
          break;
        }
        case 'test': {
          const sz = this.operandSize(d, 64);
          this.setLogicFlags(this.readOp(d, sz) & this.readOp(s, sz), sz);
          break;
        }
        case 'shl':
        case 'sal': {
          const sz = this.operandSize(d, 64);
          const cnt = this.readOp(s, 8) & 63n;
          const r = (this.readOp(d, sz) << cnt) & maskFor(sz);
          if (cnt > 0n) {
            this.flags.cf = ((this.readOp(d, sz) >> (BigInt(sz) - cnt)) & 1n) !== 0n;
            this.flags.zf = r === 0n;
            this.flags.sf = (r & signBit(sz)) !== 0n;
            this.flags.pf = computeParity(r);
          }
          this.writeOp(d, r, sz);
          break;
        }
        case 'shr': {
          const sz = this.operandSize(d, 64);
          const cnt = this.readOp(s, 8) & 63n;
          const r = (this.readOp(d, sz) >> cnt) & maskFor(sz);
          if (cnt > 0n) {
            this.flags.cf = ((this.readOp(d, sz) >> (cnt - 1n)) & 1n) !== 0n;
            this.flags.zf = r === 0n;
            this.flags.sf = (r & signBit(sz)) !== 0n;
            this.flags.pf = computeParity(r);
          }
          this.writeOp(d, r, sz);
          break;
        }
        case 'sar': {
          const sz = this.operandSize(d, 64);
          const cnt = this.readOp(s, 8) & 63n;
          const r = BigInt.asUintN(sz, toSigned(this.readOp(d, sz), sz) >> cnt);
          if (cnt > 0n) {
            this.flags.zf = r === 0n;
            this.flags.sf = (r & signBit(sz)) !== 0n;
            this.flags.pf = computeParity(r);
          }
          this.writeOp(d, r, sz);
          break;
        }
        case 'rol': {
          const sz = this.operandSize(d, 64);
          const mask = maskFor(sz);
          const countMask = sz === 64 ? 63 : 31;
          const rawCnt = Number(this.readOp(s, 8) & BigInt(countMask));
          let r = this.readOp(d, sz);
          if (rawCnt > 0) {
            const rot = rawCnt % sz;
            if (rot > 0) {
              r = ((r << BigInt(rot)) | (r >> BigInt(sz - rot))) & mask;
            }
            this.flags.cf = (r & 1n) !== 0n;
            if (rawCnt === 1) {
              const msb = (r & signBit(sz)) !== 0n;
              this.flags.of = msb !== this.flags.cf;
            }
            this.writeOp(d, r, sz);
          }
          break;
        }
        case 'ror': {
          const sz = this.operandSize(d, 64);
          const mask = maskFor(sz);
          const countMask = sz === 64 ? 63 : 31;
          const rawCnt = Number(this.readOp(s, 8) & BigInt(countMask));
          let r = this.readOp(d, sz);
          if (rawCnt > 0) {
            const rot = rawCnt % sz;
            if (rot > 0) {
              r = ((r >> BigInt(rot)) | (r << BigInt(sz - rot))) & mask;
            }
            const msb = (r & signBit(sz)) !== 0n;
            this.flags.cf = msb;
            if (rawCnt === 1) {
              const msb2 = (r & (1n << BigInt(sz - 2))) !== 0n;
              this.flags.of = msb !== msb2;
            }
            this.writeOp(d, r, sz);
          }
          break;
        }
        case 'rcl': {
          const sz = this.operandSize(d, 64);
          const mask = maskFor(sz);
          const countMask = sz === 64 ? 63 : 31;
          const rawCnt = Number(this.readOp(s, 8) & BigInt(countMask));
          let r = this.readOp(d, sz);
          let cf = this.flags.cf ? 1n : 0n;
          const steps = rawCnt % (sz + 1);
          for (let i = 0; i < steps; i++) {
            const oldMsb = (r >> BigInt(sz - 1)) & 1n;
            r = ((r << 1n) | cf) & mask;
            cf = oldMsb;
          }
          if (rawCnt > 0) {
            this.flags.cf = cf === 1n;
            if (rawCnt === 1) {
              const msb = (r & signBit(sz)) !== 0n;
              this.flags.of = msb !== this.flags.cf;
            }
            this.writeOp(d, r, sz);
          }
          break;
        }
        case 'rcr': {
          const sz = this.operandSize(d, 64);
          const mask = maskFor(sz);
          const countMask = sz === 64 ? 63 : 31;
          const rawCnt = Number(this.readOp(s, 8) & BigInt(countMask));
          let r = this.readOp(d, sz);
          let cf = this.flags.cf ? 1n : 0n;
          const steps = rawCnt % (sz + 1);
          for (let i = 0; i < steps; i++) {
            const oldLsb = r & 1n;
            r = ((r >> 1n) | (cf << BigInt(sz - 1))) & mask;
            cf = oldLsb;
          }
          if (rawCnt > 0) {
            this.flags.cf = cf === 1n;
            if (rawCnt === 1) {
              const msb = (r & signBit(sz)) !== 0n;
              const msb2 = (r & (1n << BigInt(sz - 2))) !== 0n;
              this.flags.of = msb !== msb2;
            }
            this.writeOp(d, r, sz);
          }
          break;
        }
        case 'imul': {
          const sz = this.operandSize(d, 64);
          const a = toSigned(this.readOp(d, sz), sz);
          const b = toSigned(this.readOp(s, sz), sz);
          const prod = a * b;
          const res = BigInt.asUintN(sz, prod);
          this.writeOp(d, res, sz);
          const fits = toSigned(res, sz) === prod;
          this.flags.cf = !fits;
          this.flags.of = !fits;
          break;
        }
        case 'mul': {
          const prod = this.regs.rax * this.readOp(d, 64);
          this.regs.rax = prod & MASK_64;
          this.regs.rdx = (prod >> 64n) & MASK_64;
          this.flags.cf = this.regs.rdx !== 0n;
          this.flags.of = this.regs.rdx !== 0n;
          break;
        }
        case 'div': {
          const divisor = this.readOp(d, 64);
          if (divisor === 0n) {
            throw new Error('Division by zero (#DE)');
          }
          const dividend = (this.regs.rdx << 64n) | this.regs.rax;
          this.regs.rax = (dividend / divisor) & MASK_64;
          this.regs.rdx = (dividend % divisor) & MASK_64;
          break;
        }
        case 'idiv': {
          const divisor = toSigned(this.readOp(d, 64), 64);
          if (divisor === 0n) {
            throw new Error('Division by zero (#DE)');
          }
          const dividend = toSigned((this.regs.rdx << 64n) | this.regs.rax, 64);
          this.regs.rax = BigInt.asUintN(64, dividend / divisor);
          this.regs.rdx = BigInt.asUintN(64, dividend % divisor);
          break;
        }
        case 'cdq':
          this.regs.rdx = (this.regs.rax & signBit(32)) !== 0n ? MASK_32 : 0n;
          break;
        case 'cqo':
          this.regs.rdx = (this.regs.rax & signBit(64)) !== 0n ? MASK_64 : 0n;
          break;
        case 'cdqe':
          this.regs.rax = BigInt.asUintN(64, toSigned(this.regs.rax, 32));
          break;
        case 'jmp': {
          this.regs.rip = this.readOp(d, 64);
          branched = true;
          break;
        }
        case 'call': {
          const target = this.readOp(d, 64);
          const spAtCall = this.regs.rsp;
          this.regs.rsp = (this.regs.rsp - 8n) & MASK_64;
          this.writeMem(this.regs.rsp, nextAddr, 64);
          if (this.callStack.length < 128) {
            const cf: CallFrame = {
              returnAddr: nextAddr,
              targetAddr: target,
              callerLine: instr.sourceLine,
              spAtCall,
            };
            this.callStack.push(cf);
            pushedCall = cf;
          }
          this.regs.rip = target;
          branched = true;
          break;
        }
        case 'ret': {
          const retAddr = this.readMem(this.regs.rsp, 64);
          this.regs.rsp = (this.regs.rsp + 8n) & MASK_64;
          if (this.callStack.length > 0) {
            poppedCall = this.callStack.pop() ?? null;
          }
          this.regs.rip = retAddr;
          branched = true;
          break;
        }
        case 'leave': {
          this.regs.rsp = this.regs.rbp;
          this.regs.rbp = this.readMem(this.regs.rsp, 64);
          this.regs.rsp = (this.regs.rsp + 8n) & MASK_64;
          break;
        }
        case 'loop': {
          this.regs.rcx = (this.regs.rcx - 1n) & MASK_64;
          if (this.regs.rcx !== 0n) {
            this.regs.rip = this.readOp(d, 64);
            branched = true;
          }
          break;
        }
        case 'cld':
          this.flags.df = false;
          break;
        case 'std':
          this.flags.df = true;
          break;
        case 'movsb':
        case 'movsw':
        case 'movsq': {
          const unit: 8 | 16 | 64 = m === 'movsb' ? 8 : m === 'movsw' ? 16 : 64;
          const stepBytes = BigInt(unit / 8) * (this.flags.df ? -1n : 1n);
          const count = rep ? Math.min(Number(this.regs.rcx), 65536) : 1;
          for (let i = 0; i < count; i++) {
            const v = this.readMem(this.regs.rsi, unit);
            this.writeMem(this.regs.rdi, v, unit);
            this.regs.rsi = (this.regs.rsi + stepBytes) & MASK_64;
            this.regs.rdi = (this.regs.rdi + stepBytes) & MASK_64;
            if (rep) this.regs.rcx = (this.regs.rcx - 1n) & MASK_64;
          }
          break;
        }
        case 'stosb':
        case 'stosw':
        case 'stosd':
        case 'stosq': {
          const unit: 8 | 16 | 32 | 64 =
            m === 'stosb' ? 8 : m === 'stosw' ? 16 : m === 'stosd' ? 32 : 64;
          const stepBytes = BigInt(unit / 8) * (this.flags.df ? -1n : 1n);
          const count = rep ? Math.min(Number(this.regs.rcx), 65536) : 1;
          const fillVal = this.regs.rax & maskFor(unit);
          for (let i = 0; i < count; i++) {
            this.writeMem(this.regs.rdi, fillVal, unit);
            this.regs.rdi = (this.regs.rdi + stepBytes) & MASK_64;
            if (rep) this.regs.rcx = (this.regs.rcx - 1n) & MASK_64;
          }
          break;
        }
        case 'cmpsb': {
          const stepBytes = this.flags.df ? -1n : 1n;
          const count = rep ? Math.min(Number(this.regs.rcx), 65536) : 1;
          for (let i = 0; i < count; i++) {
            const a = this.readMem(this.regs.rsi, 8);
            const b = this.readMem(this.regs.rdi, 8);
            this.setSubFlags(a, b, 8);
            this.regs.rsi = (this.regs.rsi + stepBytes) & MASK_64;
            this.regs.rdi = (this.regs.rdi + stepBytes) & MASK_64;
            if (rep) {
              this.regs.rcx = (this.regs.rcx - 1n) & MASK_64;
              if ((rep === 'repe' || rep === 'repz') && !this.flags.zf) break;
              if ((rep === 'repne' || rep === 'repnz') && this.flags.zf) break;
            }
          }
          break;
        }
        case 'scasb': {
          const stepBytes = this.flags.df ? -1n : 1n;
          const count = rep ? Math.min(Number(this.regs.rcx), 65536) : 1;
          const al = this.regs.rax & 0xffn;
          for (let i = 0; i < count; i++) {
            const b = this.readMem(this.regs.rdi, 8);
            this.setSubFlags(al, b, 8);
            this.regs.rdi = (this.regs.rdi + stepBytes) & MASK_64;
            if (rep) {
              this.regs.rcx = (this.regs.rcx - 1n) & MASK_64;
              if ((rep === 'repe' || rep === 'repz') && !this.flags.zf) break;
              if ((rep === 'repne' || rep === 'repnz') && this.flags.zf) break;
            }
          }
          break;
        }
        case 'bswap': {
          const sz = this.operandSize(d, 32);
          const v = this.readOp(d, sz);
          const byteCount = sz === 64 ? 8 : 4;
          let swapped = 0n;
          for (let i = 0; i < byteCount; i++) {
            swapped = (swapped << 8n) | ((v >> BigInt(i * 8)) & 0xffn);
          }
          this.writeOp(d, swapped, sz);
          break;
        }
        case 'popcnt': {
          const sz = this.operandSize(d, 64);
          let v = this.readOp(s, sz);
          let ones = 0n;
          while (v > 0n) {
            ones += v & 1n;
            v >>= 1n;
          }
          this.flags.zf = ones === 0n;
          this.flags.cf = false;
          this.flags.of = false;
          this.flags.sf = false;
          this.flags.pf = false;
          this.flags.af = false;
          this.writeOp(d, ones, sz);
          break;
        }
        case 'tzcnt': {
          const sz = this.operandSize(d, 64);
          const v = this.readOp(s, sz);
          let count = 0;
          if (v === 0n) {
            count = sz;
            this.flags.cf = true;
            this.flags.zf = false;
          } else {
            let tmp = v;
            while ((tmp & 1n) === 0n && count < sz) {
              count++;
              tmp >>= 1n;
            }
            this.flags.cf = false;
            this.flags.zf = count === 0;
          }
          this.writeOp(d, BigInt(count), sz);
          break;
        }
        case 'lzcnt': {
          const sz = this.operandSize(d, 64);
          const v = this.readOp(s, sz);
          let count = 0;
          if (v === 0n) {
            count = sz;
            this.flags.cf = true;
            this.flags.zf = false;
          } else {
            for (let bit = sz - 1; bit >= 0; bit--) {
              if ((v & (1n << BigInt(bit))) !== 0n) break;
              count++;
            }
            this.flags.cf = false;
            this.flags.zf = count === 0;
          }
          this.writeOp(d, BigInt(count), sz);
          break;
        }
        case 'cmpxchg': {
          const sz = this.operandSize(d, 64);
          const acc = this.regs.rax & maskFor(sz);
          const dstVal = this.readOp(d, sz);
          this.setSubFlags(acc, dstVal, sz);
          if (acc === dstVal) {
            this.writeOp(d, this.readOp(s, sz), sz);
          } else {
            this.setReg(sz === 8 ? 'al' : sz === 16 ? 'ax' : sz === 32 ? 'eax' : 'rax', dstVal);
          }
          break;
        }
        case 'movaps':
        case 'movups':
        case 'movdqa':
        case 'movdqu': {
          const [lo, hi] = this.readXmmOperand(s);
          this.writeXmmOperand(d, lo, hi);
          break;
        }
        case 'movq': {
          if (d?.kind === 'reg' && xmmIndex(d.reg) >= 0) {
            const val = s.kind === 'mem' ? this.readMem(this.evalMemAddr(s), 64) : this.readXmmOperand(s)[0];
            this.writeXmmOperand(d, val, 0n);
          } else if (s?.kind === 'reg' && xmmIndex(s.reg) >= 0) {
            const [lo] = this.readXmmOperand(s);
            this.writeOp(d, lo, 64);
          } else {
            this.writeOp(d, this.readOp(s, 64), 64);
          }
          break;
        }
        case 'addps':
        case 'subps':
        case 'mulps':
        case 'divps': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          const opFn =
            m === 'addps'
              ? (x: number, y: number) => x + y
              : m === 'subps'
                ? (x: number, y: number) => x - y
                : m === 'mulps'
                  ? (x: number, y: number) => x * y
                  : (x: number, y: number) => x / y;
          const [lo, hi] = this.packedF32Op(a, b, opFn);
          this.writeXmmOperand(d, lo, hi);
          break;
        }
        case 'movsd': {
          if (!d && !s) {
            // 0-operand string op: MOVSD (32-bit dword)
            const stepBytes = 4n * (this.flags.df ? -1n : 1n);
            const count = rep ? Math.min(Number(this.regs.rcx), 65536) : 1;
            for (let i = 0; i < count; i++) {
              const v = this.readMem(this.regs.rsi, 32);
              this.writeMem(this.regs.rdi, v, 32);
              this.regs.rsi = (this.regs.rsi + stepBytes) & MASK_64;
              this.regs.rdi = (this.regs.rdi + stepBytes) & MASK_64;
              if (rep) this.regs.rcx = (this.regs.rcx - 1n) & MASK_64;
            }
          } else if (d.kind === 'reg' && xmmIndex(d.reg) >= 0) {
            const [lo] = this.readXmmOperand(s);
            const prevHi = s.kind === 'mem' ? 0n : this.xmm[xmmIndex(d.reg)][1];
            this.writeXmmOperand(d, lo, prevHi);
          } else if (s.kind === 'reg' && xmmIndex(s.reg) >= 0) {
            const [lo] = this.readXmmOperand(s);
            this.writeOp(d, lo, 64);
          }
          break;
        }
        case 'addsd':
        case 'subsd':
        case 'mulsd':
        case 'divsd': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          const opFn =
            m === 'addsd'
              ? (x: number, y: number) => x + y
              : m === 'subsd'
                ? (x: number, y: number) => x - y
                : m === 'mulsd'
                  ? (x: number, y: number) => x * y
                  : (x: number, y: number) => x / y;
          this.writeXmmOperand(d, this.scalarF64Op(a[0], b[0], opFn), a[1]);
          break;
        }
        case 'pxor':
        case 'xorps': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          this.writeXmmOperand(d, a[0] ^ b[0], a[1] ^ b[1]);
          break;
        }
        case 'por': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          this.writeXmmOperand(d, a[0] | b[0], a[1] | b[1]);
          break;
        }
        case 'pand': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          this.writeXmmOperand(d, a[0] & b[0], a[1] & b[1]);
          break;
        }
        case 'paddd':
        case 'psubd':
        case 'pcmpeqd': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          const applyPair = (x: bigint, y: bigint): bigint => {
            const a0 = x & 0xffffffffn;
            const a1 = (x >> 32n) & 0xffffffffn;
            const b0 = y & 0xffffffffn;
            const b1 = (y >> 32n) & 0xffffffffn;
            const lane = (u: bigint, v: bigint): bigint => {
              if (m === 'paddd') return (u + v) & 0xffffffffn;
              if (m === 'psubd') return (u - v) & 0xffffffffn;
              return u === v ? 0xffffffffn : 0n;
            };
            return lane(a0, b0) | (lane(a1, b1) << 32n);
          };
          this.writeXmmOperand(d, applyPair(a[0], b[0]), applyPair(a[1], b[1]));
          break;
        }
        case 'movss': {
          if (d.kind === 'reg' && xmmIndex(d.reg) >= 0) {
            const idxD = xmmIndex(d.reg);
            const srcLo = s.kind === 'mem' ? this.readMem(this.evalMemAddr(s), 32) : this.readXmmOperand(s)[0] & MASK_32;
            const prevLo = this.xmm[idxD][0];
            this.xmm[idxD] = [s.kind === 'mem' ? srcLo : (prevLo & ~MASK_32) | srcLo, s.kind === 'mem' ? 0n : this.xmm[idxD][1]];
          } else {
            this.writeOp(d, this.readXmmOperand(s)[0] & MASK_32, 32);
          }
          break;
        }
        case 'addss':
        case 'subss':
        case 'mulss':
        case 'divss': {
          const idxD = xmmIndex(d.reg);
          if (idxD >= 0) {
            const a = this.readXmmOperand(d);
            const b = s.kind === 'mem' ? [this.readMem(this.evalMemAddr(s), 32), 0n] as [bigint, bigint] : this.readXmmOperand(s);
            const buf = new ArrayBuffer(16);
            const dv = new DataView(buf);
            dv.setBigUint64(0, a[0], true);
            dv.setBigUint64(8, b[0], true);
            const x = dv.getFloat32(0, true);
            const y = dv.getFloat32(8, true);
            const r = m === 'addss' ? x + y : m === 'subss' ? x - y : m === 'mulss' ? x * y : x / y;
            dv.setFloat32(0, r, true);
            this.xmm[idxD] = [dv.getBigUint64(0, true), a[1]];
          }
          break;
        }
        case 'comiss':
        case 'ucomiss': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          const buf = new ArrayBuffer(16);
          const dv = new DataView(buf);
          dv.setBigUint64(0, a[0], true);
          dv.setBigUint64(8, b[0], true);
          const x = dv.getFloat32(0, true);
          const y = dv.getFloat32(8, true);
          this.flags.of = false; this.flags.af = false; this.flags.sf = false;
          if (Number.isNaN(x) || Number.isNaN(y)) { this.flags.zf = true; this.flags.pf = true; this.flags.cf = true; }
          else if (x > y) { this.flags.zf = false; this.flags.pf = false; this.flags.cf = false; }
          else if (x < y) { this.flags.zf = false; this.flags.pf = false; this.flags.cf = true; }
          else { this.flags.zf = true; this.flags.pf = false; this.flags.cf = false; }
          break;
        }
        case 'comisd':
        case 'ucomisd': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          const buf = new ArrayBuffer(16);
          const dv = new DataView(buf);
          dv.setBigUint64(0, a[0], true);
          dv.setBigUint64(8, b[0], true);
          const x = dv.getFloat64(0, true);
          const y = dv.getFloat64(8, true);
          this.flags.of = false; this.flags.af = false; this.flags.sf = false;
          if (Number.isNaN(x) || Number.isNaN(y)) { this.flags.zf = true; this.flags.pf = true; this.flags.cf = true; }
          else if (x > y) { this.flags.zf = false; this.flags.pf = false; this.flags.cf = false; }
          else if (x < y) { this.flags.zf = false; this.flags.pf = false; this.flags.cf = true; }
          else { this.flags.zf = true; this.flags.pf = false; this.flags.cf = false; }
          break;
        }
        case 'cmpps': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          const pred = Number((t?.imm ?? 0n) & 7n);
          const ab = new ArrayBuffer(16); const bb = new ArrayBuffer(16); const rb = new ArrayBuffer(16);
          const av = new DataView(ab); const bv = new DataView(bb); const rv = new DataView(rb);
          av.setBigUint64(0, a[0], true); av.setBigUint64(8, a[1], true);
          bv.setBigUint64(0, b[0], true); bv.setBigUint64(8, b[1], true);
          for (let i = 0; i < 4; i++) {
            const x = av.getFloat32(i * 4, true);
            const y = bv.getFloat32(i * 4, true);
            const hit =
              pred === 0 ? x === y :
              pred === 1 ? x < y :
              pred === 2 ? x <= y :
              pred === 3 ? Number.isNaN(x) || Number.isNaN(y) :
              pred === 4 ? x !== y :
              pred === 5 ? !(x < y) :
              pred === 6 ? !(x <= y) :
              !Number.isNaN(x) && !Number.isNaN(y);
            rv.setUint32(i * 4, hit ? 0xffffffff : 0, true);
          }
          this.writeXmmOperand(d, rv.getBigUint64(0, true), rv.getBigUint64(8, true));
          break;
        }
        case 'shufps': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          const imm = Number((t?.imm ?? 0n) & 0xffn);
          const ab = new ArrayBuffer(16); const bb = new ArrayBuffer(16); const rb = new ArrayBuffer(16);
          const av = new DataView(ab); const bv = new DataView(bb); const rv = new DataView(rb);
          av.setBigUint64(0, a[0], true); av.setBigUint64(8, a[1], true);
          bv.setBigUint64(0, b[0], true); bv.setBigUint64(8, b[1], true);
          rv.setUint32(0, av.getUint32(((imm >> 0) & 3) * 4, true), true);
          rv.setUint32(4, av.getUint32(((imm >> 2) & 3) * 4, true), true);
          rv.setUint32(8, bv.getUint32(((imm >> 4) & 3) * 4, true), true);
          rv.setUint32(12, bv.getUint32(((imm >> 6) & 3) * 4, true), true);
          this.writeXmmOperand(d, rv.getBigUint64(0, true), rv.getBigUint64(8, true));
          break;
        }
        case 'sqrtps': {
          const b = this.readXmmOperand(s);
          const [lo, hi] = this.packedF32Op(b, b, (x) => Math.sqrt(x));
          this.writeXmmOperand(d, lo, hi);
          break;
        }
        case 'sqrtsd': {
          const a = this.readXmmOperand(d);
          const b = this.readXmmOperand(s);
          this.writeXmmOperand(d, this.scalarF64Op(b[0], b[0], (x) => Math.sqrt(x)), a[1]);
          break;
        }
        case 'cvtsi2sd': {
          const idxD = xmmIndex(d.reg);
          if (idxD >= 0) {
            const sz = this.operandSize(s, 64);
            const iv = Number(toSigned(this.readOp(s, sz), sz));
            const buf = new ArrayBuffer(8);
            const dv = new DataView(buf);
            dv.setFloat64(0, iv, true);
            this.xmm[idxD] = [dv.getBigUint64(0, true), this.xmm[idxD][1]];
          }
          break;
        }
        case 'cvttsd2si': {
          const b = this.readXmmOperand(s);
          const buf = new ArrayBuffer(8);
          const dv = new DataView(buf);
          dv.setBigUint64(0, b[0], true);
          const fv = Math.trunc(dv.getFloat64(0, true));
          const sz = this.operandSize(d, 64);
          this.writeOp(d, Number.isFinite(fv) ? BigInt.asUintN(sz, BigInt(fv)) : 0n, sz);
          break;
        }
        case 'vmovaps': {
          const dIdx = xmmIndex(d.reg);
          if (s.kind === 'mem') {
            const addr = this.evalMemAddr(s);
            const lo0 = this.readMem(addr, 64);
            const lo1 = this.readMem(addr + 8n, 64);
            if (dIdx >= 0) {
              this.xmm[dIdx] = [lo0, lo1];
              this.ymmHi[dIdx] = isYmmReg(d.reg) ? [this.readMem(addr + 16n, 64), this.readMem(addr + 24n, 64)] : [0n, 0n];
            }
          } else if (d.kind === 'mem') {
            const addr = this.evalMemAddr(d);
            const sIdx = xmmIndex(s.reg);
            if (sIdx >= 0) {
              this.writeMem(addr, this.xmm[sIdx][0], 64);
              this.writeMem(addr + 8n, this.xmm[sIdx][1], 64);
              if (isYmmReg(s.reg)) {
                this.writeMem(addr + 16n, this.ymmHi[sIdx][0], 64);
                this.writeMem(addr + 24n, this.ymmHi[sIdx][1], 64);
              }
            }
          } else {
            const sIdx = xmmIndex(s.reg);
            if (dIdx >= 0 && sIdx >= 0) {
              this.xmm[dIdx] = [this.xmm[sIdx][0], this.xmm[sIdx][1]];
              this.ymmHi[dIdx] = isYmmReg(d.reg) ? [this.ymmHi[sIdx][0], this.ymmHi[sIdx][1]] : [0n, 0n];
            }
          }
          break;
        }
        case 'vaddps':
        case 'vsubps':
        case 'vmulps':
        case 'vdivps': {
          const dIdx = xmmIndex(d.reg);
          const aOp = t ? s : d;
          const bOp = t ?? s;
          if (dIdx >= 0 && aOp && bOp) {
            const aIdx = xmmIndex(aOp.reg);
            const bIdx = xmmIndex(bOp.reg);
            const aLo = this.readXmmOperand(aOp);
            const bLo = this.readXmmOperand(bOp);
            const opFn =
              m === 'vaddps' ? (x: number, y: number) => x + y :
              m === 'vsubps' ? (x: number, y: number) => x - y :
              m === 'vmulps' ? (x: number, y: number) => x * y :
              (x: number, y: number) => x / y;
            this.xmm[dIdx] = this.packedF32Op(aLo, bLo, opFn);
            if (isYmmReg(d.reg)) {
              const aHi = aIdx >= 0 ? this.ymmHi[aIdx] : [0n, 0n] as [bigint, bigint];
              const bHi = bIdx >= 0 ? this.ymmHi[bIdx] : [0n, 0n] as [bigint, bigint];
              this.ymmHi[dIdx] = this.packedF32Op(aHi, bHi, opFn);
            } else {
              this.ymmHi[dIdx] = [0n, 0n];
            }
          }
          break;
        }
        case 'vpxor':
        case 'vxorps': {
          const dIdx = xmmIndex(d.reg);
          const aOp = t ? s : d;
          const bOp = t ?? s;
          if (dIdx >= 0 && aOp && bOp) {
            const aIdx = xmmIndex(aOp.reg);
            const bIdx = xmmIndex(bOp.reg);
            const aLo = this.readXmmOperand(aOp);
            const bLo = this.readXmmOperand(bOp);
            this.xmm[dIdx] = [(aLo[0] ^ bLo[0]) & MASK_64, (aLo[1] ^ bLo[1]) & MASK_64];
            if (isYmmReg(d.reg)) {
              const aHi = aIdx >= 0 ? this.ymmHi[aIdx] : [0n, 0n] as [bigint, bigint];
              const bHi = bIdx >= 0 ? this.ymmHi[bIdx] : [0n, 0n] as [bigint, bigint];
              this.ymmHi[dIdx] = [(aHi[0] ^ bHi[0]) & MASK_64, (aHi[1] ^ bHi[1]) & MASK_64];
            } else {
              this.ymmHi[dIdx] = [0n, 0n];
            }
          }
          break;
        }
        case 'cli':
        case 'sti': {
          break;
        }
        case 'in': {
          const port = Number(this.readOp(s, 16) & 0xffffn);
          const dstSz = this.operandSize(d, 8);
          let v = 0n;
          for (let i = 0; i < dstSz / 8; i++) {
            v |= BigInt(this.hardware.readPort(port + i)) << BigInt(i * 8);
          }
          this.writeOp(d, v, dstSz);
          break;
        }
        case 'out': {
          const port = Number(this.readOp(d, 16) & 0xffffn);
          const srcSz = this.operandSize(s, 8);
          let v = BigInt.asUintN(srcSz, this.readOp(s, srcSz));
          for (let i = 0; i < srcSz / 8; i++) {
            this.hardware.writePort(port + i, Number(v & 0xffn));
            v >>= 8n;
          }
          break;
        }
        case 'lodsb':
        case 'lodsw':
        case 'lodsd':
        case 'lodsq': {
          const unit: 8 | 16 | 32 | 64 = m === 'lodsb' ? 8 : m === 'lodsw' ? 16 : m === 'lodsd' ? 32 : 64;
          const stepSz = BigInt(unit / 8) * (this.flags.df ? -1n : 1n);
          const v = this.readMem(this.regs.rsi, unit);
          const regTarget = unit === 8 ? 'al' : unit === 16 ? 'ax' : unit === 32 ? 'eax' : 'rax';
          this.setReg(regTarget, v);
          this.regs.rsi = (this.regs.rsi + stepSz) & MASK_64;
          break;
        }
        case 'syscall': {
          this.executeSyscall(false);
          if ((this.status as RunStatus) === 'waiting_input') {
            this.activeDeltas = null;
            this.trackingHeat = false;
            return false;
          }
          break;
        }
        case 'int': {
          if (d?.imm === 0x80n) {
            this.executeSyscall(true);
            if ((this.status as RunStatus) === 'waiting_input') {
              this.activeDeltas = null;
              this.trackingHeat = false;
              return false;
            }
          } else if (d?.imm === 0x10n) {
            // BIOS video teletype interrupt (ah = 0x0E prints al)
            const ah = (this.regs.rax >> 8n) & 0xffn;
            const al = Number(this.regs.rax & 0xffn);
            if (ah === 0x0en) {
              const ch = String.fromCharCode(al);
              this.stdout += ch;
              this.putVgaChar(al);
            } else if (ah === 0x00n) {
              this.clearDisplay();
            }
            this.syscallsExecuted++;
          } else if (d?.imm === 0x16n) {
            const ah = (this.regs.rax >> 8n) & 0xffn;
            if (ah === 0x01n) {
              // Non-blocking keyboard status check: ZF=1 if no key, ZF=0 & AL=key if waiting
              if (this.keyQueue.length > 0) {
                this.flags.zf = false;
                this.regs.rax = (this.regs.rax & ~0xffn) | BigInt(this.keyQueue[0]);
              } else {
                this.flags.zf = true;
              }
            } else {
              // Blocking BIOS keyboard wait (ah=0x00)
              const k = this.keyQueue.length > 0 ? this.keyQueue.shift()! : this.stdinBytes.shift();
              if (k === undefined) {
                if (this.stdinEof) {
                  this.regs.rax = this.regs.rax & ~0xffn;
                } else {
                  this.status = 'waiting_input';
                  this.activeDeltas = null;
                  this.trackingHeat = false;
                  return false;
                }
              } else {
                this.regs.rax = (this.regs.rax & ~0xffn) | BigInt(k & 0xff);
              }
            }
          } else if (d?.imm === 0x1an) {
            // BIOS Real-Time / PIT timer ticks (ah=0x00 -> cx:dx)
            const t = BigInt(this.pitTicks);
            this.regs.rcx = (this.regs.rcx & ~0xffffn) | ((t >> 16n) & 0xffffn);
            this.regs.rdx = (this.regs.rdx & ~0xffffn) | (t & 0xffffn);
          } else if (d?.imm === 3n) {
            this.status = 'paused';
          }
          break;
        }
        default: {
          const validConds = new Set([
            'e', 'z', 'ne', 'nz', 'l', 'nge', 'le', 'ng', 'g', 'nle', 'ge', 'nl',
            'b', 'c', 'nae', 'be', 'na', 'a', 'nbe', 'ae', 'nc', 'nb',
            's', 'ns', 'o', 'no', 'p', 'pe', 'np', 'po',
          ]);
          if (m.startsWith('j') && validConds.has(m.slice(1))) {
            if (this.evalCondition(m.slice(1))) {
              this.regs.rip = this.readOp(d, 64);
              branched = true;
            }
          } else if (m.startsWith('cmov') && validConds.has(m.slice(4))) {
            if (this.evalCondition(m.slice(4))) {
              const sz = this.operandSize(d, 64);
              this.writeOp(d, this.readOp(s, sz), sz);
            }
          } else if (m.startsWith('set') && validConds.has(m.slice(3))) {
            this.writeOp(d, this.evalCondition(m.slice(3)) ? 1n : 0n, 8);
          } else {
            throw new Error(`Invalid or unsupported instruction "${m}" on line ${instr.sourceLine}.`);
          }
          break;
        }
      }

      // Track line coverage & branch statistics
      this.coveredLines.add(instr.sourceLine);
      if (m === 'jmp' || m === 'loop' || /^j(?!mp$)[a-z]+$/.test(m)) {
        const key = instr.address.toString(16);
        let st = this.branchStats.get(key);
        if (!st) {
          const tgt = d?.kind === 'label' && d.label && this.program.symbols.has(d.label)
            ? this.program.symbols.get(d.label)!
            : d?.kind === 'imm' && d.imm !== undefined
              ? d.imm
              : null;
          st = { address: instr.address, line: instr.sourceLine, mnemonic: m, target: tgt, taken: 0, notTaken: 0 };
          this.branchStats.set(key, st);
        }
        if (branched) st.taken++;
        else st.notTaken++;
      }

      if (!branched && (this.status as RunStatus) !== 'exited') {
        this.regs.rip = nextAddr;
      }

      if (poppedCall && this.protections.stackCanary && this.regs.rip !== poppedCall.returnAddr) {
        this.lastFault = `SIGABRT: Stack smashing detected — saved return address corrupted (expected 0x${poppedCall.returnAddr.toString(16)}, got 0x${this.regs.rip.toString(16)}).`;
        throw new Error(this.lastFault);
      }

      if (branched && this.protections.nx && this.program) {
        const tgt = this.regs.rip;
        const inText =
          tgt >= this.program.textBase &&
          tgt < this.program.textBase + BigInt(Math.max(1, this.program.textBytes.length));
        if (!inText && (this.status as RunStatus) !== 'exited') {
          this.lastFault = `SIGSEGV: NX violation — attempted to execute non-executable address 0x${tgt.toString(16)}.`;
          throw new Error(this.lastFault);
        }
      }

      this.instructionsExecuted++;
      const tickRes = this.hardware.tick(this.instructionsExecuted);
      if (tickRes.pitFired) {
        this.pitTicks++;
      }
      if (tickRes.wdtFired) {
        this.warnings.push('Watchdog Timer (WDT) expired — IRQ3 latched! Write 0xA5 to 0x5200C2 to kick.');
        this.status = 'paused';
      }
      this.estCycles += instr.estCycles ?? 1;
      this.opcodeCounts.set(m, (this.opcodeCounts.get(m) ?? 0) + 1);
      if (this.status === 'ready') this.status = 'paused';
      if (this.pendingWatchpointHit) {
        this.lastWatchpointHit = this.pendingWatchpointHit;
        this.pendingWatchpointHit = null;
      }

      // Compute compact inline ghost annotation & optional trace entry
      const changedMap: Record<string, string> = {};
      const parts: string[] = [];
      for (const r of GP_REGISTERS) {
        if (r !== 'rip' && this.regs[r] !== beforeRegs[r]) {
          const hex = '0x' + this.regs[r].toString(16);
          changedMap[r] = hex;
          if (parts.length < 3) parts.push(`${r} → ${hex}`);
        }
      }
      const flagDiff: string[] = [];
      if (this.flags.zf !== beforeFlags.zf) flagDiff.push(`ZF=${+this.flags.zf}`);
      if (this.flags.cf !== beforeFlags.cf) flagDiff.push(`CF=${+this.flags.cf}`);
      if (this.flags.sf !== beforeFlags.sf) flagDiff.push(`SF=${+this.flags.sf}`);
      if (this.flags.of !== beforeFlags.of) flagDiff.push(`OF=${+this.flags.of}`);
      const ghostText = [...parts, ...flagDiff].join('  ');
      if (ghostText) {
        this.lastGhostAnnotation = { line: instr.sourceLine, text: ghostText };
      }

      if (this.recordTrace && this.traceEntries.length < this.maxTraceEntries) {
        const flStr =
          (this.flags.cf ? 'C' : '') +
          (this.flags.zf ? 'Z' : '') +
          (this.flags.sf ? 'S' : '') +
          (this.flags.of ? 'O' : '') || '-';
        this.traceEntries.push({
          step: this.instructionsExecuted,
          address: '0x' + instr.address.toString(16),
          line: instr.sourceLine,
          mnemonic: m,
          operandsRaw: instr.operandsRaw,
          changedRegs: changedMap,
          flags: flStr,
          memReads: this.stepMemReads,
          memWrites: this.stepMemWrites,
        });
      }
      this.stepMemReads = 0;
      this.stepMemWrites = 0;

      this.activeDeltas = null;
      this.trackingHeat = false;

      const frame: HistoryFrame = {
        beforeRegs,
        beforePrevRegs,
        beforeXmm,
        beforePrevXmm,
        beforeFlags,
        beforePrevFlags,
        beforeStatus,
        beforeExitCode,
        beforeStdout,
        beforeSyscalls,
        beforeInstructions,
        afterRegs: { ...this.regs },
        afterPrevRegs: { ...this.prevRegs },
        afterXmm: cloneXmm(this.xmm),
        afterPrevXmm: cloneXmm(this.prevXmm),
        afterFlags: { ...this.flags },
        afterPrevFlags: { ...this.prevFlags },
        afterStatus: this.status,
        afterExitCode: this.exitCode,
        afterStdout: this.stdout,
        afterSyscalls: this.syscallsExecuted,
        afterInstructions: this.instructionsExecuted,
        executedMnemonic: m,
        pushedCall,
        poppedCall,
        memDeltas,
      };
      this.history.push(frame);
      if (this.history.length > this.maxHistory) {
        this.history.shift();
      }
      this.historyCursor = this.history.length;
      return true;
    } catch (err) {
      this.activeDeltas = null;
      this.trackingHeat = false;
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : String(err);
      return false;
    }
  }

  public stepBack(): boolean {
    if (this.historyCursor <= 0) return false;
    const frame = this.history[this.historyCursor - 1];
    this.historyCursor--;

    for (let i = frame.memDeltas.length - 1; i >= 0; i--) {
      const { addr, oldVal } = frame.memDeltas[i];
      const loc = this.translateAddr(addr);
      if (loc) loc.buf[loc.offset] = oldVal;
    }
    if (frame.pushedCall && this.callStack.length > 0) this.callStack.pop();
    if (frame.poppedCall) this.callStack.push(frame.poppedCall);

    const prevOpCount = this.opcodeCounts.get(frame.executedMnemonic) ?? 0;
    if (prevOpCount <= 1) this.opcodeCounts.delete(frame.executedMnemonic);
    else this.opcodeCounts.set(frame.executedMnemonic, prevOpCount - 1);

    this.regs = { ...frame.beforeRegs };
    this.prevRegs = { ...frame.beforePrevRegs };
    this.xmm = cloneXmm(frame.beforeXmm);
    this.prevXmm = cloneXmm(frame.beforePrevXmm);
    this.flags = { ...frame.beforeFlags };
    this.prevFlags = { ...frame.beforePrevFlags };
    this.status = frame.beforeStatus === 'exited' ? 'paused' : frame.beforeStatus;
    this.exitCode = frame.beforeExitCode;
    this.stdout = frame.beforeStdout;
    this.syscallsExecuted = frame.beforeSyscalls;
    this.instructionsExecuted = frame.beforeInstructions;
    this.lastError = null;
    this.lastBreakpointNote = null;
    return true;
  }

  public stepForward(): boolean {
    if (this.historyCursor >= this.history.length) return false;
    const frame = this.history[this.historyCursor];
    this.historyCursor++;

    for (let i = 0; i < frame.memDeltas.length; i++) {
      const { addr, newVal } = frame.memDeltas[i];
      const loc = this.translateAddr(addr);
      if (loc) loc.buf[loc.offset] = newVal;
    }
    if (frame.pushedCall) this.callStack.push(frame.pushedCall);
    if (frame.poppedCall && this.callStack.length > 0) this.callStack.pop();

    this.opcodeCounts.set(
      frame.executedMnemonic,
      (this.opcodeCounts.get(frame.executedMnemonic) ?? 0) + 1,
    );

    this.regs = { ...frame.afterRegs };
    this.prevRegs = { ...frame.afterPrevRegs };
    this.xmm = cloneXmm(frame.afterXmm);
    this.prevXmm = cloneXmm(frame.afterPrevXmm);
    this.flags = { ...frame.afterFlags };
    this.prevFlags = { ...frame.afterPrevFlags };
    this.status = frame.afterStatus;
    this.exitCode = frame.afterExitCode;
    this.stdout = frame.afterStdout;
    this.syscallsExecuted = frame.afterSyscalls;
    this.instructionsExecuted = frame.afterInstructions;
    this.lastError = null;
    return true;
  }

  public scrubTo(targetIndex: number): void {
    const clamped = Math.max(0, Math.min(this.history.length, Math.round(targetIndex)));
    while (this.historyCursor > clamped) {
      if (!this.stepBack()) break;
    }
    while (this.historyCursor < clamped) {
      if (!this.stepForward()) break;
    }
  }

  private checkBreakpointHit(
    line: number | null,
    breakpoints: Set<number>,
    conditions?: Record<number, string>,
  ): string | null {
    if (line === null || !breakpoints.has(line)) return null;
    const cond = conditions?.[line]?.trim();
    if (!cond) return `Breakpoint hit at line ${line}`;
    const res = evalDebugExpr(cond, {
      regs: this.regs,
      flags: this.flags,
      symbols: this.program?.symbols,
      readBytes: (addr, count) => this.readBytes(addr, count),
    });
    if (res.ok && res.value !== 0n) {
      return `Conditional breakpoint hit at line ${line} (${cond})`;
    }
    return null;
  }

  public stepOver(breakpoints: Set<number>, conditions?: Record<number, string>): void {
    if (!this.program) return;
    const idx = this.addrToIndex.get(this.regs.rip);
    if (idx === undefined) return;
    const instr = this.program.instructions[idx];
    if (instr.mnemonic === 'call') {
      const targetSp = this.regs.rsp;
      const maxSteps = 50000;
      this.step();
      let count = 0;
      while (
        count < maxSteps &&
        this.regs.rsp < targetSp &&
        this.status !== 'exited' &&
        this.status !== 'error' &&
        this.status !== 'waiting_input'
      ) {
        const hit = this.checkBreakpointHit(this.getCurrentLine(), breakpoints, conditions);
        if (hit) {
          this.status = 'paused';
          this.lastBreakpointNote = hit;
          break;
        }
        if (!this.step()) break;
        count++;
      }
      return;
    }
    this.step();
  }

  public runToLine(
    targetLine: number,
    breakpoints: Set<number>,
    conditions?: Record<number, string>,
    maxSteps = 100000,
  ): void {
    const temp = new Set(breakpoints);
    temp.add(targetLine);
    const tempConds = { ...(conditions ?? {}) };
    delete tempConds[targetLine];
    this.run(temp, maxSteps, tempConds);
  }

  public run(
    breakpoints: Set<number>,
    maxSteps = 100000,
    conditions?: Record<number, string>,
  ): void {
    let steps = 0;
    this.lastBreakpointNote = null;
    this.lastWatchpointHit = null;
    this.pendingWatchpointHit = null;
    while (
      steps < maxSteps &&
      this.status !== 'exited' &&
      this.status !== 'error' &&
      this.status !== 'waiting_input'
    ) {
      if (steps > 0) {
        const hit = this.checkBreakpointHit(this.getCurrentLine(), breakpoints, conditions);
        if (hit) {
          this.status = 'paused';
          this.lastBreakpointNote = hit;
          break;
        }
      }
      if (!this.step()) break;
      steps++;
      if (this.lastWatchpointHit) {
        this.status = 'paused';
        this.lastBreakpointNote = this.lastWatchpointHit;
        break;
      }
    }
    if (steps >= maxSteps && this.status !== 'exited' && this.status !== 'error') {
      this.status = 'paused';
      this.lastError = `Paused after ${maxSteps.toLocaleString()} instructions (possible infinite loop).`;
    }
  }

  public getCurrentLine(): number | null {
    if (!this.program) return null;
    const idx = this.addrToIndex.get(this.regs.rip);
    return idx !== undefined ? this.program.instructions[idx].sourceLine : null;
  }

  public getSnapshot(): CPUSnapshot {
    const hotOpcodes = Array.from(this.opcodeCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
    const openFds: OpenFdInfo[] = [];
    this.openFds.forEach((v, fd) => openFds.push({ fd, path: v.path, offset: v.offset }));

    return {
      regs: { ...this.regs },
      prevRegs: { ...this.prevRegs },
      xmm: cloneXmm(this.xmm),
      prevXmm: cloneXmm(this.prevXmm),
      ymmHi: cloneXmm(this.ymmHi),
      flags: { ...this.flags },
      prevFlags: { ...this.prevFlags },
      rflagsValue: this.packRflags(),
      status: this.status,
      exitCode: this.exitCode,
      lastError: this.lastError,
      lastBreakpointNote: this.lastBreakpointNote,
      lastWatchpointHit: this.lastWatchpointHit,
      instructionsExecuted: this.instructionsExecuted,
      syscallsExecuted: this.syscallsExecuted,
      currentLine: this.getCurrentLine(),
      memorySize: this.getAllocatedBytes(),
      heapBreak: this.heapBreak,
      openFds,
      stackTop: this.regs.rsp,
      stackBase: this.stackBase,
      stdout: this.stdout,
      canStepBack: this.historyCursor > 0,
      canStepForward: this.historyCursor < this.history.length,
      historyDepth: this.historyCursor,
      historyIndex: this.historyCursor,
      historyTotal: this.history.length,
      callStack: [...this.callStack],
      hotOpcodes,
      coveredLines: Array.from(this.coveredLines),
      branchStats: Array.from(this.branchStats.values()),
      patchCount: this.patchHistory.length,
      cpuMode: this.cpuMode,
      lastFault: this.lastFault,
      lastGhostAnnotation: this.lastGhostAnnotation,
      warnings: [...this.warnings],
      aslrOffset: this.aslrOffset,
      memReadBytes: this.memReadBytes,
      memWriteBytes: this.memWriteBytes,
      estCycles: this.estCycles,
      traceCount: this.traceEntries.length,
      fbVersion: this.fbVersion,
      stdinQueuedBytes: this.stdinBytes.length,
      stdinEof: this.stdinEof,
      pitTicks: this.pitTicks,
      keyQueueLen: this.keyQueue.length,
      hwVersion: this.hardware.version,
      irqPending: this.hardware.irqPending,
    };
  }
}

export function formatXmmHex(pair: [bigint, bigint]): string {
  return pair[1].toString(16).padStart(16, '0') + pair[0].toString(16).padStart(16, '0');
}

export function xmmToF32x4(pair: [bigint, bigint]): number[] {
  const buf = new ArrayBuffer(16);
  const dv = new DataView(buf);
  dv.setBigUint64(0, pair[0], true);
  dv.setBigUint64(8, pair[1], true);
  return [
    dv.getFloat32(0, true),
    dv.getFloat32(4, true),
    dv.getFloat32(8, true),
    dv.getFloat32(12, true),
  ];
}

export function formatHex64(val: bigint, pad = 16): string {
  return '0x' + BigInt.asUintN(64, val).toString(16).padStart(pad, '0');
}

export function getChangedRegisters(snapshot: CPUSnapshot): Set<RegisterName> {
  const changed = new Set<RegisterName>();
  for (const r of GP_REGISTERS) {
    if (snapshot.regs[r] !== snapshot.prevRegs[r]) changed.add(r);
  }
  return changed;
}
