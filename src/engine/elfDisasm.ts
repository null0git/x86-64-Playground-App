import { AssembledInstruction, CompiledProgram, ElfInfo, ElfSymbolInfo } from './types';
import { assembleProgram } from './assembler';

const GP64 = ['rax', 'rcx', 'rdx', 'rbx', 'rsp', 'rbp', 'rsi', 'rdi', 'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15'];
const GP32 = ['eax', 'ecx', 'edx', 'ebx', 'esp', 'ebp', 'esi', 'edi', 'r8d', 'r9d', 'r10d', 'r11d', 'r12d', 'r13d', 'r14d', 'r15d'];
const GP16 = ['ax', 'cx', 'dx', 'bx', 'sp', 'bp', 'si', 'di', 'r8w', 'r9w', 'r10w', 'r11w', 'r12w', 'r13w', 'r14w', 'r15w'];
const GP8 = ['al', 'cl', 'dl', 'bl', 'spl', 'bpl', 'sil', 'dil', 'r8b', 'r9b', 'r10b', 'r11b', 'r12b', 'r13b', 'r14b', 'r15b'];
const JCC = ['jo', 'jno', 'jb', 'jae', 'je', 'jne', 'jbe', 'ja', 'js', 'jns', 'jp', 'jnp', 'jl', 'jge', 'jle', 'jg'];
const ALU = ['add', 'or', 'adc', 'sbb', 'and', 'sub', 'xor', 'cmp'];

function readCStr(bytes: Uint8Array, off: number): string {
  if (off < 0 || off >= bytes.length) return '';
  let end = off;
  while (end < bytes.length && bytes[end] !== 0 && end - off < 160) end++;
  return new TextDecoder('ascii').decode(bytes.subarray(off, end));
}

export function extractElf64Symbols(info: ElfInfo): ElfSymbolInfo[] {
  if (!info.isValid || !info.rawBytes.length) return [];
  const raw = info.rawBytes;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const le = info.endianness !== 'Big-Endian';

  const symSec = info.sections.find((s) => s.type === 2 || s.name === '.symtab') ??
    info.sections.find((s) => s.type === 11 || s.name === '.dynsym');
  const strSec = symSec && symSec.name === '.dynsym'
    ? info.sections.find((s) => s.name === '.dynstr')
    : info.sections.find((s) => s.name === '.strtab');
  if (!symSec || !strSec || symSec.size === 0) return [];

  const syms: ElfSymbolInfo[] = [];
  const count = Math.min(Math.floor(symSec.size / 24), 512);
  const STT = ['NOTYPE', 'OBJECT', 'FUNC', 'SECTION', 'FILE'];
  const STB = ['LOCAL', 'GLOBAL', 'WEAK'];

  for (let i = 0; i < count; i++) {
    const off = symSec.offset + i * 24;
    if (off + 24 > raw.length) break;
    const stName = view.getUint32(off, le);
    const stInfo = raw[off + 4];
    const stValue = view.getBigUint64(off + 8, le);
    const stSize = Number(view.getBigUint64(off + 16, le));
    const name = readCStr(raw, strSec.offset + stName);
    if (!name) continue;
    syms.push({
      name,
      value: stValue,
      size: stSize,
      typeName: STT[stInfo & 0xf] ?? `T${stInfo & 0xf}`,
      bindName: STB[(stInfo >> 4) & 0xf] ?? `B${(stInfo >> 4) & 0xf}`,
    });
  }
  return syms;
}

export interface DisasmLine {
  address: bigint;
  bytes: Uint8Array;
  mnemonic: string;
  operands: string;
  symbol?: string;
}

function fmtSignedHex(n: number): string {
  if (n === 0) return '';
  return n > 0 ? `+0x${n.toString(16)}` : `-0x${(-n).toString(16)}`;
}

function readI32(bytes: Uint8Array, i: number): number {
  if (i + 4 > bytes.length) return 0;
  return new DataView(bytes.buffer, bytes.byteOffset + i, 4).getInt32(0, true);
}

function readI8(bytes: Uint8Array, i: number): number {
  if (i >= bytes.length) return 0;
  return (bytes[i] << 24) >> 24;
}

function decodeModRm(
  bytes: Uint8Array,
  pos: number,
  rexR: number,
  rexX: number,
  rexB: number,
  regNames: string[],
  ripNextBase: bigint,
  symMap: Map<string, string>,
): { reg: string; rm: string; regExt: number; nextPos: number } {
  const modrm = bytes[pos++] ?? 0;
  const mod = (modrm >> 6) & 3;
  const regIdx = ((modrm >> 3) & 7) | (rexR << 3);
  const rmLow = modrm & 7;
  const rmIdx = rmLow | (rexB << 3);

  if (mod === 3) {
    return { reg: regNames[regIdx] ?? 'rax', rm: regNames[rmIdx] ?? 'rax', regExt: (modrm >> 3) & 7, nextPos: pos };
  }

  let memExpr = '';
  if (mod === 0 && rmLow === 5) {
    const disp = readI32(bytes, pos);
    pos += 4;
    const target = ripNextBase + BigInt(pos) + BigInt(disp);
    const sym = symMap.get(target.toString(16));
    memExpr = sym ? `[rip+${sym}]` : `[rip${fmtSignedHex(disp)}]`;
    return { reg: regNames[regIdx] ?? 'rax', rm: memExpr, regExt: (modrm >> 3) & 7, nextPos: pos };
  }

  if (rmLow === 4) {
    const sib = bytes[pos++] ?? 0;
    const scale = 1 << ((sib >> 6) & 3);
    const idxIdx = ((sib >> 3) & 7) | (rexX << 3);
    const baseLow = sib & 7;
    const baseIdx = baseLow | (rexB << 3);
    const parts: string[] = [];
    if (!(mod === 0 && baseLow === 5)) parts.push(GP64[baseIdx] ?? 'rax');
    if (idxIdx !== 4) parts.push(scale > 1 ? `${GP64[idxIdx]}*${scale}` : GP64[idxIdx]);
    if (mod === 0 && baseLow === 5) {
      const disp = readI32(bytes, pos);
      pos += 4;
      parts.push(`0x${(disp >>> 0).toString(16)}`);
    } else if (mod === 1) {
      const d = readI8(bytes, pos++);
      memExpr = `[${parts.join('+')}${fmtSignedHex(d)}]`;
      return { reg: regNames[regIdx] ?? 'rax', rm: memExpr, regExt: (modrm >> 3) & 7, nextPos: pos };
    } else if (mod === 2) {
      const d = readI32(bytes, pos);
      pos += 4;
      memExpr = `[${parts.join('+')}${fmtSignedHex(d)}]`;
      return { reg: regNames[regIdx] ?? 'rax', rm: memExpr, regExt: (modrm >> 3) & 7, nextPos: pos };
    }
    memExpr = `[${parts.join('+') || '0'}]`;
    return { reg: regNames[regIdx] ?? 'rax', rm: memExpr, regExt: (modrm >> 3) & 7, nextPos: pos };
  }

  let dispStr = '';
  if (mod === 1) {
    dispStr = fmtSignedHex(readI8(bytes, pos++));
  } else if (mod === 2) {
    dispStr = fmtSignedHex(readI32(bytes, pos));
    pos += 4;
  }
  memExpr = `[${GP64[rmIdx]}${dispStr}]`;
  return { reg: regNames[regIdx] ?? 'rax', rm: memExpr, regExt: (modrm >> 3) & 7, nextPos: pos };
}

/**
 * Lightweight offline x86-64 machine-code disassembler for ELF64 .text sections.
 */
export function disassembleX86_64(
  bytes: Uint8Array,
  baseAddr: bigint,
  symbols: ElfSymbolInfo[] = [],
  maxInstr = 256,
): DisasmLine[] {
  const symMap = new Map<string, string>();
  symbols.forEach((s) => {
    if (s.value > 0n) symMap.set(s.value.toString(16), s.name);
  });

  const out: DisasmLine[] = [];
  let i = 0;

  while (i < bytes.length && out.length < maxInstr) {
    const start = i;
    const addr = baseAddr + BigInt(start);
    const sym = symMap.get(addr.toString(16));

    // Check endbr64 (f3 0f 1e fa)
    if (bytes[i] === 0xf3 && bytes[i + 1] === 0x0f && bytes[i + 2] === 0x1e && bytes[i + 3] === 0xfa) {
      out.push({ address: addr, bytes: bytes.slice(i, i + 4), mnemonic: 'endbr64', operands: '', symbol: sym });
      i += 4;
      continue;
    }

    let opSize16 = false;
    let repPrefix = '';
    while (i < bytes.length) {
      if (bytes[i] === 0x66) { opSize16 = true; i++; }
      else if (bytes[i] === 0xf3) { repPrefix = 'rep'; i++; }
      else if (bytes[i] === 0xf2) { repPrefix = 'repne'; i++; }
      else break;
    }

    let rexW = 0, rexR = 0, rexX = 0, rexB = 0;
    if (i < bytes.length && bytes[i] >= 0x40 && bytes[i] <= 0x4f) {
      const rex = bytes[i++];
      rexW = (rex >> 3) & 1;
      rexR = (rex >> 2) & 1;
      rexX = (rex >> 1) & 1;
      rexB = rex & 1;
    }

    const regs = rexW ? GP64 : opSize16 ? GP16 : GP32;
    const op = bytes[i++];
    let mn = '';
    let ops = '';

    if (op === 0x90) {
      mn = 'nop';
    } else if (op === 0xc3) {
      mn = 'ret';
    } else if (op === 0xc9) {
      mn = 'leave';
    } else if (op === 0xcc) {
      mn = 'int3';
    } else if (op === 0xf4) {
      mn = 'hlt';
    } else if (op === 0x0f && i < bytes.length) {
      const op2 = bytes[i++];
      if (op2 === 0x05) {
        mn = 'syscall';
      } else if (op2 >= 0x80 && op2 <= 0x8f) {
        const rel = readI32(bytes, i);
        i += 4;
        const target = baseAddr + BigInt(i) + BigInt(rel);
        mn = JCC[op2 - 0x80];
        ops = symMap.get(target.toString(16)) ?? `0x${target.toString(16)}`;
      } else if (op2 === 0xaf || op2 === 0xb6 || op2 === 0xbe) {
        const d = decodeModRm(bytes, i, rexR, rexX, rexB, regs, baseAddr, symMap);
        i = d.nextPos;
        mn = op2 === 0xaf ? 'imul' : op2 === 0xb6 ? 'movzx' : 'movsx';
        ops = `${d.reg}, ${d.rm}`;
      } else {
        mn = `db`;
        ops = `0x0f, 0x${op2.toString(16).padStart(2, '0')}`;
      }
    } else if (op >= 0x50 && op <= 0x57) {
      mn = 'push';
      ops = GP64[(op - 0x50) | (rexB << 3)];
    } else if (op >= 0x58 && op <= 0x5f) {
      mn = 'pop';
      ops = GP64[(op - 0x58) | (rexB << 3)];
    } else if (op >= 0xb8 && op <= 0xbf) {
      const regName = regs[(op - 0xb8) | (rexB << 3)];
      if (rexW && i + 8 <= bytes.length) {
        const v = new DataView(bytes.buffer, bytes.byteOffset + i, 8).getBigUint64(0, true);
        i += 8;
        mn = 'movabs';
        ops = `${regName}, 0x${v.toString(16)}`;
      } else {
        const v = readI32(bytes, i) >>> 0;
        i += 4;
        mn = 'mov';
        ops = `${regName}, 0x${v.toString(16)}`;
      }
    } else if (op >= 0xb0 && op <= 0xb7) {
      const regName = GP8[(op - 0xb0) | (rexB << 3)];
      const imm = bytes[i++] ?? 0;
      mn = 'mov';
      ops = `${regName}, 0x${imm.toString(16)}`;
    } else if (op === 0x89 || op === 0x8b || op === 0x8d) {
      const d = decodeModRm(bytes, i, rexR, rexX, rexB, regs, baseAddr, symMap);
      i = d.nextPos;
      mn = op === 0x8d ? 'lea' : 'mov';
      ops = op === 0x89 ? `${d.rm}, ${d.reg}` : `${d.reg}, ${d.rm}`;
    } else if (op === 0x88 || op === 0x8a) {
      const d = decodeModRm(bytes, i, rexR, rexX, rexB, GP8, baseAddr, symMap);
      i = d.nextPos;
      mn = 'mov';
      ops = op === 0x88 ? `${d.rm}, ${d.reg}` : `${d.reg}, ${d.rm}`;
    } else if (op === 0xc7) {
      const d = decodeModRm(bytes, i, rexR, rexX, rexB, regs, baseAddr, symMap);
      i = d.nextPos;
      const imm = readI32(bytes, i);
      i += 4;
      mn = 'mov';
      ops = `${d.rm}, 0x${(imm >>> 0).toString(16)}`;
    } else if (op === 0xc6) {
      const d = decodeModRm(bytes, i, rexR, rexX, rexB, GP8, baseAddr, symMap);
      i = d.nextPos;
      const imm = bytes[i++] ?? 0;
      mn = 'mov';
      ops = `${d.rm}, 0x${imm.toString(16)}`;
    } else if (op === 0x81 || op === 0x83) {
      const d = decodeModRm(bytes, i, rexR, rexX, rexB, regs, baseAddr, symMap);
      i = d.nextPos;
      const imm = op === 0x83 ? readI8(bytes, i++) : readI32(bytes, i);
      if (op === 0x81) i += 4;
      mn = ALU[d.regExt] ?? 'add';
      ops = `${d.rm}, ${imm}`;
    } else if (op === 0x85) {
      const d = decodeModRm(bytes, i, rexR, rexX, rexB, regs, baseAddr, symMap);
      i = d.nextPos;
      mn = 'test';
      ops = `${d.rm}, ${d.reg}`;
    } else if (op === 0xe8 || op === 0xe9) {
      const rel = readI32(bytes, i);
      i += 4;
      const target = baseAddr + BigInt(i) + BigInt(rel);
      mn = op === 0xe8 ? 'call' : 'jmp';
      ops = symMap.get(target.toString(16)) ?? `0x${target.toString(16)}`;
    } else if (op === 0xeb) {
      const rel = readI8(bytes, i++);
      const target = baseAddr + BigInt(i) + BigInt(rel);
      mn = 'jmp';
      ops = symMap.get(target.toString(16)) ?? `0x${target.toString(16)}`;
    } else if (op >= 0x70 && op <= 0x7f) {
      const rel = readI8(bytes, i++);
      const target = baseAddr + BigInt(i) + BigInt(rel);
      mn = JCC[op - 0x70];
      ops = symMap.get(target.toString(16)) ?? `0x${target.toString(16)}`;
    } else if (op === 0xff) {
      const d = decodeModRm(bytes, i, rexR, rexX, rexB, regs, baseAddr, symMap);
      i = d.nextPos;
      const map: Record<number, string> = { 0: 'inc', 1: 'dec', 2: 'call', 4: 'jmp', 6: 'push' };
      mn = map[d.regExt] ?? 'db';
      ops = mn === 'db' ? `0xff` : d.rm;
    } else if (op === 0xcd) {
      mn = 'int';
      ops = `0x${(bytes[i++] ?? 0).toString(16)}`;
    } else if (op === 0xa4 || op === 0xaa) {
      mn = repPrefix ? `${repPrefix} ${op === 0xa4 ? 'movsb' : 'stosb'}` : op === 0xa4 ? 'movsb' : 'stosb';
    } else {
      // Standard ALU register forms (0x01, 0x03, 0x29, 0x2b, 0x31, 0x33, 0x39, 0x3b, 0x09, 0x0b, 0x21, 0x23)
      const group = op >> 3;
      const sub = op & 7;
      if (group < 8 && (sub === 1 || sub === 3)) {
        const d = decodeModRm(bytes, i, rexR, rexX, rexB, regs, baseAddr, symMap);
        i = d.nextPos;
        mn = ALU[group];
        ops = sub === 1 ? `${d.rm}, ${d.reg}` : `${d.reg}, ${d.rm}`;
      } else {
        mn = 'db';
        ops = `0x${op.toString(16).padStart(2, '0')}`;
      }
    }

    out.push({
      address: addr,
      bytes: bytes.slice(start, i),
      mnemonic: mn,
      operands: ops,
      symbol: sym,
    });
  }
  return out;
}

/**
 * Generates runnable NASM source from a disassembled ELF64 binary so it can be loaded & stepped directly.
 */
export function elfDisasmToRunnableProgram(info: ElfInfo): { source: string; compiled: CompiledProgram; disasm: DisasmLine[]; instructions?: AssembledInstruction[] } {
  const syms = info.symbols ?? extractElf64Symbols(info);
  const textSec = info.sections.find((s) => s.name === '.text') ?? null;
  const loadPh = info.programHeaders.find((p) => p.type === 1 && p.flags.includes('X')) ?? info.programHeaders[0];

  const baseAddr = textSec ? textSec.addr : loadPh ? loadPh.vaddr : info.entryPoint;
  const offset = textSec ? textSec.offset : loadPh ? loadPh.offset : 0;
  const size = textSec ? textSec.size : loadPh ? Math.min(loadPh.filesz, 2048) : Math.min(info.rawBytes.length, 512);
  const slice = info.rawBytes.slice(offset, Math.min(info.rawBytes.length, offset + size));

  const disasm = disassembleX86_64(slice, baseAddr, syms, 200);
  const lines: string[] = [
    `; Disassembled from ${info.fileName} (entry 0x${info.entryPoint.toString(16)})`,
    'section .text',
    'global _start',
    '',
  ];
  let hasStart = false;
  for (const d of disasm) {
    if (d.symbol) {
      if (d.symbol === '_start') hasStart = true;
      lines.push(`${d.symbol.replace(/[^A-Za-z0-9_.$]/g, '_')}:`);
    } else if (d.address === info.entryPoint && !hasStart) {
      hasStart = true;
      lines.push('_start:');
    }
    if (d.mnemonic === 'db') {
      lines.push(`    nop ; ${d.mnemonic} ${d.operands} @ 0x${d.address.toString(16)}`);
    } else {
      lines.push(`    ${d.mnemonic}${d.operands ? ' ' + d.operands : ''}`);
    }
  }
  const source = lines.join('\n') + '\n';
  const compiled = assembleProgram(source, 'nasm', {}, 'x86-64');
  return { source, compiled, disasm };
}
