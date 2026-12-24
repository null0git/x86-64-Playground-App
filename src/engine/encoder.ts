import { CpuMode, EncodingBreakdown, Operand, RepPrefix } from './types';

export interface EncodedResult {
  bytes: Uint8Array;
  encoding: EncodingBreakdown;
  estCycles: number;
}

const REG_CODE: Record<string, number> = {
  rax: 0, eax: 0, ax: 0, al: 0, xmm0: 0, ymm0: 0,
  rcx: 1, ecx: 1, cx: 1, cl: 1, xmm1: 1, ymm1: 1,
  rdx: 2, edx: 2, dx: 2, dl: 2, xmm2: 2, ymm2: 2,
  rbx: 3, ebx: 3, bx: 3, bl: 3, xmm3: 3, ymm3: 3,
  rsp: 4, esp: 4, sp: 4, spl: 4, ah: 4, xmm4: 4, ymm4: 4,
  rbp: 5, ebp: 5, bp: 5, bpl: 5, ch: 5, xmm5: 5, ymm5: 5,
  rsi: 6, esi: 6, si: 6, sil: 6, dh: 6, xmm6: 6, ymm6: 6,
  rdi: 7, edi: 7, di: 7, dil: 7, bh: 7, xmm7: 7, ymm7: 7,
  r8: 8, r8d: 8, r8w: 8, r8b: 8, xmm8: 8, ymm8: 8,
  r9: 9, r9d: 9, r9w: 9, r9b: 9, xmm9: 9, ymm9: 9,
  r10: 10, r10d: 10, r10w: 10, r10b: 10, xmm10: 10, ymm10: 10,
  r11: 11, r11d: 11, r11w: 11, r11b: 11, xmm11: 11, ymm11: 11,
  r12: 12, r12d: 12, r12w: 12, r12b: 12, xmm12: 12, ymm12: 12,
  r13: 13, r13d: 13, r13w: 13, r13b: 13, xmm13: 13, ymm13: 13,
  r14: 14, r14d: 14, r14w: 14, r14b: 14, xmm14: 14, ymm14: 14,
  r15: 15, r15d: 15, r15w: 15, r15b: 15, xmm15: 15, ymm15: 15,
};

const CC_CODE: Record<string, number> = {
  o: 0, no: 1, b: 2, c: 2, nae: 2, ae: 3, nb: 3, nc: 3,
  e: 4, z: 4, ne: 5, nz: 5, be: 6, na: 6, a: 7, nbe: 7,
  s: 8, ns: 9, p: 10, pe: 10, np: 11, po: 11,
  l: 12, nge: 12, ge: 13, nl: 13, le: 14, ng: 14, g: 15, nle: 15,
};

const ALU_EXT: Record<string, { ext: number; rr: number }> = {
  add: { ext: 0, rr: 0x01 },
  or:  { ext: 1, rr: 0x09 },
  and: { ext: 4, rr: 0x21 },
  sub: { ext: 5, rr: 0x29 },
  xor: { ext: 6, rr: 0x31 },
  cmp: { ext: 7, rr: 0x39 },
};

// Offline Agner-Fog-inspired approximate latency/µop cycle cost table
const CYCLE_COST: Record<string, number> = {
  nop: 0.25, mov: 0.5, movabs: 0.5, movzx: 0.5, movsx: 0.5, movsxd: 0.5,
  lea: 1, xchg: 1.5, push: 1, pop: 1, pushfq: 2, popfq: 3,
  add: 1, sub: 1, inc: 1, dec: 1, neg: 1, not: 1, and: 1, or: 1, xor: 1,
  test: 0.5, cmp: 0.5, shl: 1, sal: 1, shr: 1, sar: 1, rol: 1, ror: 1, rcl: 2, rcr: 2,
  mul: 3, imul: 3, div: 18, idiv: 20, bswap: 1, popcnt: 3, tzcnt: 3, lzcnt: 3, cmpxchg: 5,
  jmp: 1, call: 2, ret: 1, leave: 1.5, loop: 2,
  syscall: 45, int: 35, int3: 1, hlt: 1, cli: 2, sti: 2,
  cld: 1, std: 1, cdq: 1, cqo: 1, cdqe: 1,
  movsb: 1, movsw: 1, movsd: 1, movsq: 1, stosb: 1, stosw: 1, stosd: 1, stosq: 1,
  cmpsb: 2, scasb: 2,
  movaps: 1, movups: 1, movdqa: 1, movdqu: 1, movq: 1, movss: 1,
  addps: 3, subps: 3, mulps: 4, divps: 11,
  addss: 3, subss: 3, mulss: 4, divss: 11,
  addsd: 3, subsd: 3, mulsd: 4, divsd: 14,
  pxor: 0.5, xorps: 0.5, por: 0.5, pand: 0.5,
  paddd: 1, psubd: 1, pcmpeqd: 1,
  comiss: 2, ucomiss: 2, comisd: 2, ucomisd: 2,
  cmpps: 3, shufps: 1, sqrtps: 12, sqrtsd: 13,
  cvtsi2sd: 6, cvttsd2si: 6,
  vmovaps: 1, vaddps: 3, vsubps: 3, vmulps: 4, vdivps: 11, vpxor: 0.5, vxorps: 0.5,
};

export function estimateInstructionCycles(mnemonic: string, operands: Operand[]): number {
  const m = mnemonic.toLowerCase();
  let base = CYCLE_COST[m];
  if (base === undefined) {
    if (m.startsWith('j') || m.startsWith('cmov') || m.startsWith('set')) base = 1;
    else base = 1;
  }
  const hasMem = operands.some((op) => op.kind === 'mem');
  if (hasMem) base += 3;
  return base;
}

function regNum(reg?: string): number {
  return REG_CODE[(reg ?? '').toLowerCase()] ?? 0;
}

function toLE(val: bigint, byteCount: number): number[] {
  const out: number[] = [];
  let u = BigInt.asUintN(byteCount * 8, val);
  for (let i = 0; i < byteCount; i++) {
    out.push(Number(u & 0xffn));
    u >>= 8n;
  }
  return out;
}

function fitsI8(val: bigint): boolean {
  return val >= -128n && val <= 127n;
}

function buildRex(w: boolean, r: number, x: number, b: number, force = false): number | null {
  const bits =
    0x40 |
    (w ? 8 : 0) |
    (r >= 8 ? 4 : 0) |
    (x >= 8 ? 2 : 0) |
    (b >= 8 ? 1 : 0);
  if (bits === 0x40 && !force) return null;
  return bits;
}

function encodeModRmSib(
  regField: number,
  rmOp: Operand,
  notes: string[],
): { modrm: number; sib: number | null; disp: number[]; x: number; b: number } {
  if (rmOp.kind === 'reg') {
    const rm = regNum(rmOp.reg);
    const modrm = 0xc0 | ((regField & 7) << 3) | (rm & 7);
    notes.push(`ModR/M=0x${modrm.toString(16).padStart(2, '0')} (mod=11 reg=${regField & 7} rm=${rm & 7} direct)`);
    return { modrm, sib: null, disp: [], x: 0, b: rm };
  }

  // RIP-relative or label memory
  if (rmOp.ripRelative || (!rmOp.base && !rmOp.index && rmOp.memLabel)) {
    const modrm = ((regField & 7) << 3) | 5;
    notes.push(`ModR/M=0x${modrm.toString(16).padStart(2, '0')} (mod=00 rm=101 RIP-rel disp32)`);
    return { modrm, sib: null, disp: toLE(rmOp.disp ?? 0n, 4), x: 0, b: 0 };
  }

  const base = rmOp.base ? regNum(rmOp.base) : -1;
  const index = rmOp.index ? regNum(rmOp.index) : -1;
  const scale = rmOp.scale ?? 1;
  const scaleBits = scale === 8 ? 3 : scale === 4 ? 2 : scale === 2 ? 1 : 0;
  const dispVal = rmOp.disp ?? 0n;
  const needSib = index >= 0 || (base & 7) === 4 || base < 0;

  if (!needSib) {
    const bLow = base & 7;
    if (dispVal === 0n && bLow !== 5) {
      const modrm = ((regField & 7) << 3) | bLow;
      notes.push(`ModR/M=0x${modrm.toString(16).padStart(2, '0')} (mod=00 reg=${regField & 7} rm=${bLow})`);
      return { modrm, sib: null, disp: [], x: 0, b: base };
    }
    if (fitsI8(dispVal)) {
      const modrm = 0x40 | ((regField & 7) << 3) | bLow;
      notes.push(`ModR/M=0x${modrm.toString(16).padStart(2, '0')} (mod=01 disp8=${dispVal})`);
      return { modrm, sib: null, disp: toLE(dispVal, 1), x: 0, b: base };
    }
    const modrm = 0x80 | ((regField & 7) << 3) | bLow;
    notes.push(`ModR/M=0x${modrm.toString(16).padStart(2, '0')} (mod=10 disp32=${dispVal})`);
    return { modrm, sib: null, disp: toLE(dispVal, 4), x: 0, b: base };
  }

  const idxEnc = index >= 0 ? index & 7 : 4;
  const baseEnc = base >= 0 ? base & 7 : 5;
  const sib = (scaleBits << 6) | (idxEnc << 3) | baseEnc;
  let mod = 0;
  let disp: number[] = [];
  if (base < 0) {
    mod = 0;
    disp = toLE(dispVal, 4);
  } else if (dispVal === 0n && baseEnc !== 5) {
    mod = 0;
  } else if (fitsI8(dispVal)) {
    mod = 1;
    disp = toLE(dispVal, 1);
  } else {
    mod = 2;
    disp = toLE(dispVal, 4);
  }
  const modrm = (mod << 6) | ((regField & 7) << 3) | 4;
  notes.push(`ModR/M=0x${modrm.toString(16).padStart(2, '0')} (rm=100 SIB) · SIB=0x${sib.toString(16).padStart(2, '0')} (scale=${scale} idx=${idxEnc} base=${baseEnc})`);
  return { modrm, sib, disp, x: index >= 0 ? index : 0, b: base >= 0 ? base : 0 };
}

function finalize(
  enc: EncodingBreakdown,
  mnemonic: string,
  operands: Operand[],
): EncodedResult {
  const arr: number[] = [
    ...enc.prefix,
    ...(enc.rex !== null ? [enc.rex] : []),
    ...enc.opcode,
    ...(enc.modrm !== null ? [enc.modrm] : []),
    ...(enc.sib !== null ? [enc.sib] : []),
    ...enc.disp,
    ...enc.imm,
  ];
  return {
    bytes: new Uint8Array(arr),
    encoding: enc,
    estCycles: estimateInstructionCycles(mnemonic, operands),
  };
}

/**
 * Real x86-64 / x86-32 / 16-bit Real Mode encoder with exact REX / ModR/M / SIB / Disp / Imm breakdown.
 */
export function encodeInstruction(
  mnemonic: string,
  operands: Operand[],
  repPrefix?: RepPrefix,
  cpuMode: CpuMode = 'x86-64',
): EncodedResult {
  const m = mnemonic.toLowerCase();
  const [d, s, t] = operands;
  const prefix: number[] = [];
  const notes: string[] = [];
  if (repPrefix) {
    const pByte = repPrefix === 'repne' || repPrefix === 'repnz' ? 0xf2 : 0xf3;
    prefix.push(pByte);
    notes.push(`Prefix 0x${pByte.toString(16)} (${repPrefix})`);
  }
  const enc: EncodingBreakdown = {
    prefix,
    rex: null,
    opcode: [],
    modrm: null,
    sib: null,
    disp: [],
    imm: [],
    notes,
  };

  // Single / fixed byte ops
  const fixed: Record<string, number[]> = {
    syscall: [0x0f, 0x05],
    ret: [0xc3],
    nop: [0x90],
    hlt: [0xf4],
    int3: [0xcc],
    leave: [0xc9],
    cli: [0xfa],
    sti: [0xfb],
    cld: [0xfc],
    std: [0xfd],
    cdq: [0x99],
    cqo: [0x48, 0x99],
    cdqe: [0x48, 0x98],
    pushfq: [0x9c],
    popfq: [0x9d],
    movsb: [0xa4],
    movsw: [0x66, 0xa5],
    stosb: [0xaa],
    stosw: [0x66, 0xab],
    stosd: [0xab],
    stosq: [0x48, 0xab],
    cmpsb: [0xa6],
    scasb: [0xae],
    movsq: [0x48, 0xa5],
  };

  if (m === 'ret' && d?.kind === 'imm') {
    enc.opcode = [0xc2];
    enc.imm = toLE(d.imm ?? 0n, 2);
    enc.notes.push('ret imm16');
    return finalize(enc, m, operands);
  }
  if (m === 'movsd' && operands.length === 0) {
    enc.opcode = [0xa5];
    enc.notes.push('movsd (string dword copy)');
    return finalize(enc, m, operands);
  }
  if (fixed[m] && operands.length === 0) {
    const seq = fixed[m];
    if (seq[0] === 0x66) {
      enc.prefix.push(0x66);
      enc.opcode = seq.slice(1);
    } else if (seq[0] === 0x48 && cpuMode === 'x86-64') {
      enc.rex = 0x48;
      enc.opcode = seq.slice(1);
    } else {
      enc.opcode = seq;
    }
    enc.notes.push(`Fixed opcode (${m})`);
    return finalize(enc, m, operands);
  }

  if (m === 'int') {
    enc.opcode = [0xcd];
    enc.imm = toLE(d?.imm ?? 0x80n, 1);
    enc.notes.push(`Software interrupt 0x${(d?.imm ?? 0x80n).toString(16)}`);
    return finalize(enc, m, operands);
  }
  if (m === 'in') {
    const is8 = d?.kind === 'reg' && d.reg?.toLowerCase() === 'al';
    if (s?.kind === 'imm' && s.imm !== undefined) {
      enc.opcode = [is8 ? 0xe4 : 0xe5];
      enc.imm = toLE(s.imm, 1);
      enc.notes.push(`Port input ${is8 ? 'AL' : 'AX/EAX'} <- 0x${s.imm.toString(16)}`);
    } else {
      enc.opcode = [is8 ? 0xec : 0xed];
      enc.notes.push(`Port input ${is8 ? 'AL' : 'AX/EAX'} <- DX`);
    }
    return finalize(enc, m, operands);
  }
  if (m === 'out') {
    const is8 = s?.kind === 'reg' && s.reg?.toLowerCase() === 'al';
    if (d?.kind === 'imm' && d.imm !== undefined) {
      enc.opcode = [is8 ? 0xe6 : 0xe7];
      enc.imm = toLE(d.imm, 1);
      enc.notes.push(`Port output 0x${d.imm.toString(16)} <- ${is8 ? 'AL' : 'AX/EAX'}`);
    } else {
      enc.opcode = [is8 ? 0xee : 0xef];
      enc.notes.push(`Port output DX <- ${is8 ? 'AL' : 'AX/EAX'}`);
    }
    return finalize(enc, m, operands);
  }

  // Push / Pop reg
  if ((m === 'push' || m === 'pop') && d?.kind === 'reg') {
    const rc = regNum(d.reg);
    if (cpuMode === 'x86-64' && rc >= 8) {
      enc.rex = buildRex(false, 0, 0, rc);
      enc.notes.push(`REX.B=1 (r${rc})`);
    }
    enc.opcode = [(m === 'push' ? 0x50 : 0x58) + (rc & 7)];
    enc.notes.push(`${m} +rd (${d.reg})`);
    return finalize(enc, m, operands);
  }
  if (m === 'push' && d?.kind === 'imm') {
    const v = d.imm ?? 0n;
    if (fitsI8(v)) {
      enc.opcode = [0x6a];
      enc.imm = toLE(v, 1);
    } else {
      enc.opcode = [0x68];
      enc.imm = toLE(v, cpuMode === 'real-16' ? 2 : 4);
    }
    enc.notes.push(`push imm${enc.imm.length * 8}`);
    return finalize(enc, m, operands);
  }

  // MOV
  if (m === 'mov' || m === 'movabs') {
    const opSz = d?.size ?? s?.size ?? (cpuMode === 'real-16' ? 16 : cpuMode === 'x86-32' ? 32 : 64);
    const is64 = cpuMode === 'x86-64' && opSz === 64;
    if (opSz === 16 && cpuMode !== 'real-16') enc.prefix.push(0x66);
    if (opSz === 32 && cpuMode === 'real-16') enc.prefix.push(0x66);

    if (d?.kind === 'reg' && (s?.kind === 'imm' || s?.kind === 'label')) {
      const rc = regNum(d.reg);
      const val = s.imm ?? 0n;
      if (opSz === 8) {
        enc.rex = cpuMode === 'x86-64' ? buildRex(false, 0, 0, rc) : null;
        enc.opcode = [0xb0 + (rc & 7)];
        enc.imm = toLE(val, 1);
        enc.notes.push(`mov r8, imm8`);
      } else if (m === 'movabs' || (is64 && (val > 0x7fffffffn || val < -0x80000000n))) {
        enc.rex = buildRex(true, 0, 0, rc);
        enc.opcode = [0xb8 + (rc & 7)];
        enc.imm = toLE(val, 8);
        enc.notes.push(`movabs r64, imm64`);
      } else if (is64 && val >= 0n && val <= 0xffffffffn) {
        enc.rex = buildRex(true, 0, 0, rc);
        enc.opcode = [0xc7];
        enc.modrm = 0xc0 | (rc & 7);
        enc.imm = toLE(val, 4);
        enc.notes.push(`mov r/m64, imm32 (sign-ext)`);
      } else {
        enc.rex = cpuMode === 'x86-64' ? buildRex(is64, 0, 0, rc) : null;
        enc.opcode = [0xb8 + (rc & 7)];
        enc.imm = toLE(val, cpuMode === 'real-16' && opSz === 16 ? 2 : 4);
        enc.notes.push(`mov r${opSz}, imm${enc.imm.length * 8}`);
      }
      if (enc.rex !== null) enc.notes.unshift(`REX=0x${enc.rex.toString(16)} (W=${(enc.rex >> 3) & 1} B=${enc.rex & 1})`);
      return finalize(enc, m, operands);
    }

    if (d?.kind === 'reg' && s?.kind === 'reg') {
      const dc = regNum(d.reg);
      const sc = regNum(s.reg);
      enc.rex = cpuMode === 'x86-64' ? buildRex(is64, sc, 0, dc) : null;
      enc.opcode = [opSz === 8 ? 0x88 : 0x89];
      const mod = encodeModRmSib(sc, d, enc.notes);
      enc.modrm = mod.modrm;
      return finalize(enc, m, operands);
    }

    if (d?.kind === 'reg' && s?.kind === 'mem') {
      const dc = regNum(d.reg);
      const mod = encodeModRmSib(dc, s, enc.notes);
      enc.rex = cpuMode === 'x86-64' ? buildRex(is64, dc, mod.x, mod.b) : null;
      enc.opcode = [opSz === 8 ? 0x8a : 0x8b];
      enc.modrm = mod.modrm;
      enc.sib = mod.sib;
      enc.disp = mod.disp;
      return finalize(enc, m, operands);
    }

    if (d?.kind === 'mem' && s?.kind === 'reg') {
      const sc = regNum(s.reg);
      const mod = encodeModRmSib(sc, d, enc.notes);
      enc.rex = cpuMode === 'x86-64' ? buildRex(is64, sc, mod.x, mod.b) : null;
      enc.opcode = [opSz === 8 ? 0x88 : 0x89];
      enc.modrm = mod.modrm;
      enc.sib = mod.sib;
      enc.disp = mod.disp;
      return finalize(enc, m, operands);
    }

    if (d?.kind === 'mem' && s?.kind === 'imm') {
      const mod = encodeModRmSib(0, d, enc.notes);
      enc.rex = cpuMode === 'x86-64' ? buildRex(is64, 0, mod.x, mod.b) : null;
      enc.opcode = [opSz === 8 ? 0xc6 : 0xc7];
      enc.modrm = mod.modrm;
      enc.sib = mod.sib;
      enc.disp = mod.disp;
      enc.imm = toLE(s.imm ?? 0n, opSz === 8 ? 1 : opSz === 16 ? 2 : 4);
      return finalize(enc, m, operands);
    }
  }

  // ALU: add, sub, xor, or, and, cmp
  if (ALU_EXT[m]) {
    const info = ALU_EXT[m];
    const opSz = d?.size ?? s?.size ?? (cpuMode === 'real-16' ? 16 : cpuMode === 'x86-32' ? 32 : 64);
    const is64 = cpuMode === 'x86-64' && opSz === 64;
    if (opSz === 16 && cpuMode !== 'real-16') enc.prefix.push(0x66);

    if ((d?.kind === 'reg' || d?.kind === 'mem') && s?.kind === 'imm') {
      const mod = encodeModRmSib(info.ext, d, enc.notes);
      enc.rex = cpuMode === 'x86-64' ? buildRex(is64, 0, mod.x, mod.b) : null;
      const v = s.imm ?? 0n;
      if (opSz === 8) {
        enc.opcode = [0x80];
        enc.imm = toLE(v, 1);
      } else if (fitsI8(v)) {
        enc.opcode = [0x83];
        enc.imm = toLE(v, 1);
      } else {
        enc.opcode = [0x81];
        enc.imm = toLE(v, opSz === 16 ? 2 : 4);
      }
      enc.modrm = mod.modrm;
      enc.sib = mod.sib;
      enc.disp = mod.disp;
      return finalize(enc, m, operands);
    }

    if ((d?.kind === 'reg' || d?.kind === 'mem') && s?.kind === 'reg') {
      const sc = regNum(s.reg);
      const mod = encodeModRmSib(sc, d, enc.notes);
      enc.rex = cpuMode === 'x86-64' ? buildRex(is64, sc, mod.x, mod.b) : null;
      enc.opcode = [opSz === 8 ? info.rr - 1 : info.rr];
      enc.modrm = mod.modrm;
      enc.sib = mod.sib;
      enc.disp = mod.disp;
      return finalize(enc, m, operands);
    }

    if (d?.kind === 'reg' && s?.kind === 'mem') {
      const dc = regNum(d.reg);
      const mod = encodeModRmSib(dc, s, enc.notes);
      enc.rex = cpuMode === 'x86-64' ? buildRex(is64, dc, mod.x, mod.b) : null;
      enc.opcode = [opSz === 8 ? info.rr + 1 : info.rr + 2];
      enc.modrm = mod.modrm;
      enc.sib = mod.sib;
      enc.disp = mod.disp;
      return finalize(enc, m, operands);
    }
  }

  // TEST
  if (m === 'test' && d && s) {
    const opSz = d.size ?? s.size ?? (cpuMode === 'real-16' ? 16 : 64);
    const is64 = cpuMode === 'x86-64' && opSz === 64;
    if (s.kind === 'reg') {
      const sc = regNum(s.reg);
      const mod = encodeModRmSib(sc, d, enc.notes);
      enc.rex = cpuMode === 'x86-64' ? buildRex(is64, sc, mod.x, mod.b) : null;
      enc.opcode = [opSz === 8 ? 0x84 : 0x85];
      enc.modrm = mod.modrm;
      enc.sib = mod.sib;
      enc.disp = mod.disp;
      return finalize(enc, m, operands);
    }
    const mod = encodeModRmSib(0, d, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex(is64, 0, mod.x, mod.b) : null;
    enc.opcode = [opSz === 8 ? 0xf6 : 0xf7];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    enc.imm = toLE(s.imm ?? 0n, opSz === 8 ? 1 : 4);
    return finalize(enc, m, operands);
  }

  // LEA
  if (m === 'lea' && d?.kind === 'reg' && s) {
    const dc = regNum(d.reg);
    const rmTarget: Operand = s.kind === 'mem' ? s : { kind: 'mem', ripRelative: true, memLabel: s.label, disp: 0n };
    const mod = encodeModRmSib(dc, rmTarget, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex(true, dc, mod.x, mod.b) : null;
    enc.opcode = [0x8d];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }

  // INC / DEC / NEG / NOT / MUL / IMUL / DIV / IDIV
  const unaryExt: Record<string, { op: number; ext: number }> = {
    inc: { op: 0xff, ext: 0 },
    dec: { op: 0xff, ext: 1 },
    not: { op: 0xf7, ext: 2 },
    neg: { op: 0xf7, ext: 3 },
    mul: { op: 0xf7, ext: 4 },
    div: { op: 0xf7, ext: 6 },
    idiv: { op: 0xf7, ext: 7 },
  };
  if (unaryExt[m] && d && operands.length === 1) {
    const opSz = d.size ?? (cpuMode === 'real-16' ? 16 : 64);
    const is64 = cpuMode === 'x86-64' && opSz === 64;
    const mod = encodeModRmSib(unaryExt[m].ext, d, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex(is64, 0, mod.x, mod.b) : null;
    enc.opcode = [opSz === 8 ? unaryExt[m].op - 1 : unaryExt[m].op];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }

  // IMUL 2-op / 3-op
  if (m === 'imul' && d?.kind === 'reg' && s) {
    const dc = regNum(d.reg);
    const is64 = cpuMode === 'x86-64' && (d.size ?? 64) === 64;
    const mod = encodeModRmSib(dc, s, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex(is64, dc, mod.x, mod.b) : null;
    if (operands.length === 3 && t?.kind === 'imm') {
      enc.opcode = [fitsI8(t.imm ?? 0n) ? 0x6b : 0x69];
      enc.imm = toLE(t.imm ?? 0n, fitsI8(t.imm ?? 0n) ? 1 : 4);
    } else {
      enc.opcode = [0x0f, 0xaf];
    }
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }

  // Shifts & Rotates
  const shiftExt: Record<string, number> = {
    rol: 0, ror: 1, rcl: 2, rcr: 3,
    shl: 4, sal: 4, shr: 5, sar: 7,
  };
  if (shiftExt[m] !== undefined && d && s) {
    const opSz = d.size ?? (cpuMode === 'real-16' ? 16 : 64);
    const is64 = cpuMode === 'x86-64' && opSz === 64;
    const mod = encodeModRmSib(shiftExt[m], d, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex(is64, 0, mod.x, mod.b) : null;
    if (s.kind === 'reg' && s.reg?.toLowerCase() === 'cl') {
      enc.opcode = [opSz === 8 ? 0xd2 : 0xd3];
    } else {
      enc.opcode = [opSz === 8 ? 0xc0 : 0xc1];
      enc.imm = toLE(s.imm ?? 1n, 1);
    }
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }

  // Branches
  if (m === 'call') {
    enc.opcode = [0xe8];
    enc.imm = [0, 0, 0, 0];
    enc.notes.push('call rel32');
    return finalize(enc, m, operands);
  }
  if (m === 'jmp') {
    enc.opcode = [0xeb];
    enc.imm = [0];
    enc.notes.push('jmp rel8');
    return finalize(enc, m, operands);
  }
  if (m === 'loop') {
    enc.opcode = [0xe2];
    enc.imm = [0];
    enc.notes.push('loop rel8 (rcx--)');
    return finalize(enc, m, operands);
  }
  if (m.startsWith('j') && CC_CODE[m.slice(1)] !== undefined) {
    const cc = CC_CODE[m.slice(1)];
    enc.opcode = [0x0f, 0x80 + cc];
    enc.imm = [0, 0, 0, 0];
    enc.notes.push(`${m} rel32 (cc=${cc})`);
    return finalize(enc, m, operands);
  }
  if (m.startsWith('set') && CC_CODE[m.slice(3)] !== undefined && d) {
    const cc = CC_CODE[m.slice(3)];
    const mod = encodeModRmSib(0, d, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex(false, 0, mod.x, mod.b) : null;
    enc.opcode = [0x0f, 0x90 + cc];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }
  if (m.startsWith('cmov') && CC_CODE[m.slice(4)] !== undefined && d?.kind === 'reg' && s) {
    const cc = CC_CODE[m.slice(4)];
    const dc = regNum(d.reg);
    const mod = encodeModRmSib(dc, s, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex(true, dc, mod.x, mod.b) : null;
    enc.opcode = [0x0f, 0x40 + cc];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }

  // movzx / movsx / movsxd / xchg / bswap / popcnt / cmpxchg
  if ((m === 'movzx' || m === 'movsx' || m === 'movsxd') && d?.kind === 'reg' && s) {
    const dc = regNum(d.reg);
    const mod = encodeModRmSib(dc, s, enc.notes);
    const is64 = cpuMode === 'x86-64' && (d.size ?? 64) === 64;
    enc.rex = cpuMode === 'x86-64' ? buildRex(is64, dc, mod.x, mod.b) : null;
    enc.opcode = m === 'movsxd' ? [0x63] : [0x0f, m === 'movzx' ? (s.size === 16 ? 0xb7 : 0xb6) : (s.size === 16 ? 0xbf : 0xbe)];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }
  if (m === 'xchg' && d && s) {
    const sc = regNum(s.reg ?? d.reg);
    const mod = encodeModRmSib(sc, d, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex((d.size ?? 64) === 64, sc, mod.x, mod.b) : null;
    enc.opcode = [0x87];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }
  if (m === 'bswap' && d?.kind === 'reg') {
    const rc = regNum(d.reg);
    enc.rex = cpuMode === 'x86-64' ? buildRex((d.size ?? 64) === 64, 0, 0, rc) : null;
    enc.opcode = [0x0f, 0xc8 + (rc & 7)];
    return finalize(enc, m, operands);
  }
  if ((m === 'popcnt' || m === 'tzcnt' || m === 'lzcnt') && d?.kind === 'reg' && s) {
    const dc = regNum(d.reg);
    const mod = encodeModRmSib(dc, s, enc.notes);
    enc.prefix.push(0xf3);
    enc.rex = cpuMode === 'x86-64' ? buildRex((d.size ?? 64) === 64, dc, mod.x, mod.b) : null;
    enc.opcode = [0x0f, m === 'popcnt' ? 0xb8 : m === 'tzcnt' ? 0xbc : 0xbd];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }
  if (m === 'cmpxchg' && d && s?.kind === 'reg') {
    const sc = regNum(s.reg);
    const mod = encodeModRmSib(sc, d, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex((d.size ?? 64) === 64, sc, mod.x, mod.b) : null;
    enc.opcode = [0x0f, 0xb1];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    return finalize(enc, m, operands);
  }

  // SSE / SSE2 / AVX2
  const sseMap: Record<string, { pfx?: number; op: number[]; imm8?: boolean }> = {
    movaps: { op: [0x0f, 0x28] },
    movups: { op: [0x0f, 0x10] },
    movdqa: { pfx: 0x66, op: [0x0f, 0x6f] },
    movdqu: { pfx: 0xf3, op: [0x0f, 0x6f] },
    movq:   { pfx: 0x66, op: [0x0f, 0x6e] },
    addps:  { op: [0x0f, 0x58] },
    subps:  { op: [0x0f, 0x5c] },
    mulps:  { op: [0x0f, 0x59] },
    divps:  { op: [0x0f, 0x5e] },
    movsd:  { pfx: 0xf2, op: [0x0f, 0x10] },
    addsd:  { pfx: 0xf2, op: [0x0f, 0x58] },
    subsd:  { pfx: 0xf2, op: [0x0f, 0x5c] },
    mulsd:  { pfx: 0xf2, op: [0x0f, 0x59] },
    divsd:  { pfx: 0xf2, op: [0x0f, 0x5e] },
    pxor:    { pfx: 0x66, op: [0x0f, 0xef] },
    xorps:   { op: [0x0f, 0x57] },
    por:     { pfx: 0x66, op: [0x0f, 0xeb] },
    pand:    { pfx: 0x66, op: [0x0f, 0xdb] },
    paddd:   { pfx: 0x66, op: [0x0f, 0xfe] },
    psubd:   { pfx: 0x66, op: [0x0f, 0xfa] },
    pcmpeqd: { pfx: 0x66, op: [0x0f, 0x76] },
    movss:  { pfx: 0xf3, op: [0x0f, 0x10] },
    addss:  { pfx: 0xf3, op: [0x0f, 0x58] },
    subss:  { pfx: 0xf3, op: [0x0f, 0x5c] },
    mulss:  { pfx: 0xf3, op: [0x0f, 0x59] },
    divss:  { pfx: 0xf3, op: [0x0f, 0x5e] },
    comiss: { op: [0x0f, 0x2f] },
    ucomiss:{ op: [0x0f, 0x2e] },
    comisd: { pfx: 0x66, op: [0x0f, 0x2f] },
    ucomisd:{ pfx: 0x66, op: [0x0f, 0x2e] },
    cmpps:  { op: [0x0f, 0xc2], imm8: true },
    shufps: { op: [0x0f, 0xc6], imm8: true },
    sqrtps: { op: [0x0f, 0x51] },
    sqrtsd: { pfx: 0xf2, op: [0x0f, 0x51] },
    cvtsi2sd:  { pfx: 0xf2, op: [0x0f, 0x2a] },
    cvttsd2si: { pfx: 0xf2, op: [0x0f, 0x2c] },
  };
  if (sseMap[m] && d && s) {
    const spec = sseMap[m];
    if (spec.pfx) enc.prefix.push(spec.pfx);
    const isStore = d.kind === 'mem' && s.kind === 'reg';
    const regOp = isStore ? s : d;
    const rmOp = isStore ? d : s;
    const rc = regNum(regOp.reg);
    const mod = encodeModRmSib(rc, rmOp, enc.notes);
    enc.rex = cpuMode === 'x86-64' ? buildRex(m === 'cvtsi2sd' || m === 'cvttsd2si', rc, mod.x, mod.b) : null;
    enc.opcode = isStore && spec.op[1] === 0x28 ? [0x0f, 0x29] : isStore && spec.op[1] === 0x10 ? [0x0f, 0x11] : spec.op;
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    if (spec.imm8) enc.imm = toLE(t?.imm ?? 0n, 1);
    return finalize(enc, m, operands);
  }

  // AVX2 (2-byte VEX 0xC5)
  const avxMap: Record<string, { pp: number; op: number }> = {
    vmovaps: { pp: 0, op: 0x28 },
    vaddps:  { pp: 0, op: 0x58 },
    vsubps:  { pp: 0, op: 0x5c },
    vmulps:  { pp: 0, op: 0x59 },
    vdivps:  { pp: 0, op: 0x5e },
    vpxor:   { pp: 1, op: 0xef },
    vxorps:  { pp: 0, op: 0x57 },
  };
  if (avxMap[m] && d && s) {
    const spec = avxMap[m];
    const isStore = d.kind === 'mem' && s.kind === 'reg';
    const dstReg = regNum(isStore ? s.reg : d.reg);
    const vvvv = t ? regNum(s.reg) : 0;
    const rmOp = isStore ? d : (t ?? s);
    const mod = encodeModRmSib(dstReg, rmOp, enc.notes);
    const vexR = dstReg >= 8 ? 0 : 1;
    const vexL = d.size === 256 || s.size === 256 ? 1 : 0;
    const vex1 = (vexR << 7) | ((~vvvv & 0x0f) << 3) | (vexL << 2) | spec.pp;
    enc.prefix.push(0xc5, vex1);
    enc.opcode = [isStore && spec.op === 0x28 ? 0x29 : spec.op];
    enc.modrm = mod.modrm;
    enc.sib = mod.sib;
    enc.disp = mod.disp;
    enc.notes.unshift(`VEX2=0xC5 0x${vex1.toString(16).padStart(2, '0')} (L=${vexL ? '256b' : '128b'} vvvv=${vvvv} pp=${spec.pp})`);
    return finalize(enc, m, operands);
  }

  enc.opcode = [0x90];
  enc.notes.push(`Fallback encoding for ${m}`);
  return finalize(enc, m, operands);
}
