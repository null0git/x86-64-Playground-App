import {
  CPUFlags,
  CPUSnapshot,
  CallFrame,
  CompiledProgram,
  GP_REGISTERS,
  MemoryHeatEntry,
  Operand,
  RegisterName,
  RunStatus,
} from './types';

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

export class X64Emulator {
  private regs: Record<RegisterName, bigint> = emptyRegs();
  private prevRegs: Record<RegisterName, bigint> = emptyRegs();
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

  private status: RunStatus = 'idle';
  private exitCode: number | null = null;
  private lastError: string | null = null;
  private instructionsExecuted = 0;
  private syscallsExecuted = 0;
  private stdout = '';
  private stdinBuffer = '';
  private lowRamMode = true;

  // Sparse live memory heatmap & execution profiler (bounded to stay low-RAM)
  private heatMap = new Map<string, MemoryHeatEntry>();
  private readonly maxHeatEntries = 2048;
  private trackingHeat = false;
  private callStack: CallFrame[] = [];
  private opcodeCounts = new Map<string, number>();

  // Compact delta undo buffer (stores only changed bytes, capped at 128 frames for minimal RAM)
  private history: {
    regs: Record<RegisterName, bigint>;
    prevRegs: Record<RegisterName, bigint>;
    flags: CPUFlags;
    prevFlags: CPUFlags;
    status: RunStatus;
    exitCode: number | null;
    stdoutLen: number;
    syscallsExecuted: number;
    instructionsExecuted: number;
    executedMnemonic: string;
    pushedCall: boolean;
    poppedCall: CallFrame | null;
    memDeltas: { addr: bigint; oldVal: number }[];
  }[] = [];
  private activeDeltas: { addr: bigint; oldVal: number }[] | null = null;
  private maxHistory = 128;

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
    this.flags = emptyFlags();
    this.addrToIndex.clear();
    this.stdout = '';
    this.stdinBuffer = stdinStr;
    this.exitCode = null;
    this.lastError = null;
    this.instructionsExecuted = 0;
    this.syscallsExecuted = 0;
    this.history = [];
    this.activeDeltas = null;
    this.heatMap.clear();
    this.callStack = [];
    this.opcodeCounts.clear();
    this.trackingHeat = false;

    // Load .text & .data into virtual arena
    this.writeBytes(program.textBase, program.textBytes);
    if (program.dataBytes.length > 0) {
      this.writeBytes(program.dataBase, program.dataBytes);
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
  }

  public appendStdin(text: string): void {
    this.stdinBuffer += text;
    if (this.status === 'waiting_input') {
      this.status = 'paused';
    }
  }

  private translateAddr(addr: bigint): { buf: Uint8Array; offset: number } | null {
    const lowStart = this.memBase;
    const lowEnd = lowStart + BigInt(this.memory.byteLength);
    if (addr >= lowStart && addr < lowEnd) {
      return { buf: this.memory, offset: Number(addr - lowStart) };
    }
    const stkStart = this.stackBase - BigInt(this.stackSize);
    if (addr >= stkStart && addr < this.stackBase) {
      return { buf: this.stackMemory, offset: Number(addr - stkStart) };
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
  }

  public getHeat(addr: bigint): MemoryHeatEntry | undefined {
    return this.heatMap.get(addr.toString(16));
  }

  public resetHeatmap(): void {
    this.heatMap.clear();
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
        if (this.activeDeltas) this.activeDeltas.push({ addr: target, oldVal: loc.buf[loc.offset] });
        loc.buf[loc.offset] = bytes[i];
        this.recordHeat(target, 'w');
      }
    }
  }

  public readMem(addr: bigint, size: 8 | 16 | 32 | 64): bigint {
    const n = size / 8;
    let val = 0n;
    for (let i = 0; i < n; i++) {
      const target = addr + BigInt(i);
      const loc = this.translateAddr(target);
      const b = loc ? BigInt(loc.buf[loc.offset]) : 0n;
      if (loc) this.recordHeat(target, 'r');
      val |= b << BigInt(i * 8);
    }
    return val;
  }

  public writeMem(addr: bigint, val: bigint, size: 8 | 16 | 32 | 64): void {
    const n = size / 8;
    let v = BigInt.asUintN(size, val);
    for (let i = 0; i < n; i++) {
      const target = addr + BigInt(i);
      const loc = this.translateAddr(target);
      if (loc) {
        if (this.activeDeltas) this.activeDeltas.push({ addr: target, oldVal: loc.buf[loc.offset] });
        loc.buf[loc.offset] = Number(v & 0xffn);
        this.recordHeat(target, 'w');
      }
      v >>= 8n;
    }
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
    if (op.size) return op.size;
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
      if (num === 4) {
        // 32-bit write(ebx, ecx, edx)
        const count = Math.min(Number(this.regs.rdx), 65536);
        const bytes = this.readBytes(this.regs.rcx, count);
        for (let i = 0; i < Math.min(count, 256); i++) this.recordHeat(this.regs.rcx + BigInt(i), 'r');
        this.stdout += new TextDecoder().decode(bytes);
        this.regs.rax = this.regs.rdx;
      } else if (num === 1) {
        this.exitCode = Number(this.regs.rbx & 0xffn);
        this.status = 'exited';
      }
      return;
    }

    switch (num) {
      case 0: {
        // sys_read(fd=rdi, buf=rsi, count=rdx)
        const count = Number(this.regs.rdx);
        if (this.stdinBuffer.length === 0) {
          this.status = 'waiting_input';
          return;
        }
        const chunk = this.stdinBuffer.slice(0, count);
        this.stdinBuffer = this.stdinBuffer.slice(count);
        const bytes = new TextEncoder().encode(chunk);
        this.writeBytes(this.regs.rsi, bytes);
        this.regs.rax = BigInt(bytes.length);
        break;
      }
      case 1: {
        // sys_write(fd=rdi, buf=rsi, count=rdx)
        const fd = Number(this.regs.rdi);
        const count = Math.min(Number(this.regs.rdx), 65536);
        const bytes = this.readBytes(this.regs.rsi, count);
        for (let i = 0; i < Math.min(count, 256); i++) this.recordHeat(this.regs.rsi + BigInt(i), 'r');
        const text = new TextDecoder().decode(bytes);
        if (fd === 1 || fd === 2) {
          this.stdout += text;
        }
        this.regs.rax = BigInt(count);
        break;
      }
      case 12: {
        // sys_brk
        const req = this.regs.rdi;
        if (req >= this.heapBreak && req < this.memBase + BigInt(this.memory.byteLength)) {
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
    const frame = {
      regs: { ...this.regs },
      prevRegs: { ...this.prevRegs },
      flags: { ...this.flags },
      prevFlags: { ...this.prevFlags },
      status: this.status,
      exitCode: this.exitCode,
      stdoutLen: this.stdout.length,
      syscallsExecuted: this.syscallsExecuted,
      instructionsExecuted: this.instructionsExecuted,
      executedMnemonic: m,
      pushedCall: false,
      poppedCall: null as CallFrame | null,
      memDeltas: [] as { addr: bigint; oldVal: number }[],
    };
    this.activeDeltas = frame.memDeltas;
    this.trackingHeat = true;

    this.prevRegs = { ...this.regs };
    this.prevFlags = { ...this.flags };

    const nextAddr =
      idx + 1 < this.program.instructions.length
        ? this.program.instructions[idx + 1].address
        : instr.address + BigInt(instr.bytes.length);

    let branched = false;
    const [d, s] = instr.operands;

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
          const sz = d.kind === 'reg' ? this.operandSize(d) : this.operandSize(s, d.size ?? 64);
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
          const sz = d.kind === 'reg' ? this.operandSize(d) : d.size ?? this.operandSize(s, 64);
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
            this.callStack.push({
              returnAddr: nextAddr,
              targetAddr: target,
              callerLine: instr.sourceLine,
              spAtCall,
            });
            frame.pushedCall = true;
          }
          this.regs.rip = target;
          branched = true;
          break;
        }
        case 'ret': {
          const retAddr = this.readMem(this.regs.rsp, 64);
          this.regs.rsp = (this.regs.rsp + 8n) & MASK_64;
          if (this.callStack.length > 0) {
            frame.poppedCall = this.callStack.pop() ?? null;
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
          if (d?.imm === 0x80n) this.executeSyscall(true);
          else if (d?.imm === 3n) this.status = 'paused';
          break;
        }
        default: {
          if (m.startsWith('j') && this.evalCondition(m.slice(1))) {
            this.regs.rip = this.readOp(d, 64);
            branched = true;
          } else if (m.startsWith('cmov') && this.evalCondition(m.slice(4))) {
            const sz = this.operandSize(d, 64);
            this.writeOp(d, this.readOp(s, sz), sz);
          } else if (m.startsWith('set')) {
            this.writeOp(d, this.evalCondition(m.slice(3)) ? 1n : 0n, 8);
          }
          break;
        }
      }

      if (!branched && (this.status as RunStatus) !== 'exited') {
        this.regs.rip = nextAddr;
      }

      this.instructionsExecuted++;
      this.opcodeCounts.set(m, (this.opcodeCounts.get(m) ?? 0) + 1);
      if (this.status === 'ready') this.status = 'paused';
      this.activeDeltas = null;
      this.trackingHeat = false;
      this.history.push(frame);
      if (this.history.length > this.maxHistory) this.history.shift();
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
    const frame = this.history.pop();
    if (!frame) return false;
    // Revert byte writes in reverse order
    for (let i = frame.memDeltas.length - 1; i >= 0; i--) {
      const { addr, oldVal } = frame.memDeltas[i];
      const loc = this.translateAddr(addr);
      if (loc) loc.buf[loc.offset] = oldVal;
    }
    if (frame.pushedCall && this.callStack.length > 0) {
      this.callStack.pop();
    }
    if (frame.poppedCall) {
      this.callStack.push(frame.poppedCall);
    }
    const prevOpCount = this.opcodeCounts.get(frame.executedMnemonic) ?? 0;
    if (prevOpCount <= 1) this.opcodeCounts.delete(frame.executedMnemonic);
    else this.opcodeCounts.set(frame.executedMnemonic, prevOpCount - 1);

    this.regs = frame.regs;
    this.prevRegs = frame.prevRegs;
    this.flags = frame.flags;
    this.prevFlags = frame.prevFlags;
    this.status = frame.status === 'exited' ? 'paused' : frame.status;
    this.exitCode = frame.exitCode;
    this.stdout = this.stdout.slice(0, frame.stdoutLen);
    this.syscallsExecuted = frame.syscallsExecuted;
    this.instructionsExecuted = frame.instructionsExecuted;
    this.lastError = null;
    return true;
  }

  public stepOver(breakpoints: Set<number>): void {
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
        const curLine = this.getCurrentLine();
        if (curLine && breakpoints.has(curLine)) {
          this.status = 'paused';
          break;
        }
        if (!this.step()) break;
        count++;
      }
      return;
    }
    this.step();
  }

  public run(breakpoints: Set<number>, maxSteps = 100000): void {
    let steps = 0;
    while (
      steps < maxSteps &&
      this.status !== 'exited' &&
      this.status !== 'error' &&
      this.status !== 'waiting_input'
    ) {
      if (steps > 0) {
        const line = this.getCurrentLine();
        if (line !== null && breakpoints.has(line)) {
          this.status = 'paused';
          break;
        }
      }
      if (!this.step()) break;
      steps++;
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

    return {
      regs: { ...this.regs },
      prevRegs: { ...this.prevRegs },
      flags: { ...this.flags },
      prevFlags: { ...this.prevFlags },
      rflagsValue: this.packRflags(),
      status: this.status,
      exitCode: this.exitCode,
      lastError: this.lastError,
      instructionsExecuted: this.instructionsExecuted,
      syscallsExecuted: this.syscallsExecuted,
      currentLine: this.getCurrentLine(),
      memorySize: this.getAllocatedBytes(),
      stackTop: this.regs.rsp,
      stackBase: this.stackBase,
      stdout: this.stdout,
      canStepBack: this.history.length > 0,
      historyDepth: this.history.length,
      callStack: [...this.callStack],
      hotOpcodes,
    };
  }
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
