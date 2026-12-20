import {
  AssembledInstruction,
  AssemblerDialect,
  CompiledProgram,
  CpuMode,
  Diagnostic,
  EncodingBreakdown,
  Operand,
} from './types';
import { buildElf64Binary } from './elf';
import { preprocessAssembly } from './preprocessor';
import { encodeInstruction } from './encoder';

export const TEXT_BASE = 0x401000n;
export const DATA_BASE = 0x402000n;
export const BSS_BASE = 0x403000n;

const REG_ALIASES = new Set([
  'rax', 'rbx', 'rcx', 'rdx', 'rsi', 'rdi', 'rbp', 'rsp',
  'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15', 'rip',
  'eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp',
  'r8d', 'r9d', 'r10d', 'r11d', 'r12d', 'r13d', 'r14d', 'r15d',
  'ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp', 'sp',
  'r8w', 'r9w', 'r10w', 'r11w', 'r12w', 'r13w', 'r14w', 'r15w',
  'al', 'bl', 'cl', 'dl', 'ah', 'bh', 'ch', 'dh', 'sil', 'dil', 'bpl', 'spl',
  'r8b', 'r9b', 'r10b', 'r11b', 'r12b', 'r13b', 'r14b', 'r15b',
  'xmm0', 'xmm1', 'xmm2', 'xmm3', 'xmm4', 'xmm5', 'xmm6', 'xmm7',
  'xmm8', 'xmm9', 'xmm10', 'xmm11', 'xmm12', 'xmm13', 'xmm14', 'xmm15',
  'ymm0', 'ymm1', 'ymm2', 'ymm3', 'ymm4', 'ymm5', 'ymm6', 'ymm7',
  'ymm8', 'ymm9', 'ymm10', 'ymm11', 'ymm12', 'ymm13', 'ymm14', 'ymm15',
]);

export function getRegSize(reg: string): 8 | 16 | 32 | 64 | 128 | 256 {
  const r = reg.toLowerCase();
  if (/^ymm(1[0-5]|[0-9])$/.test(r)) return 256;
  if (/^xmm(1[0-5]|[0-9])$/.test(r)) return 128;
  if (['al', 'bl', 'cl', 'dl', 'ah', 'bh', 'ch', 'dh', 'sil', 'dil', 'bpl', 'spl'].includes(r) || /^r([89]|1[0-5])b$/.test(r)) {
    return 8;
  }
  if (['ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp', 'sp'].includes(r) || /^r([89]|1[0-5])w$/.test(r)) {
    return 16;
  }
  if (['eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp'].includes(r) || /^r([89]|1[0-5])d$/.test(r)) {
    return 32;
  }
  return 64;
}

const VALID_CONDS = new Set([
  'e', 'z', 'ne', 'nz', 'l', 'nge', 'le', 'ng', 'g', 'nle', 'ge', 'nl',
  'b', 'c', 'nae', 'be', 'na', 'a', 'nbe', 'ae', 'nc', 'nb',
  's', 'ns', 'o', 'no', 'p', 'pe', 'np', 'po',
]);

const STRING_MNEMONICS = new Set([
  'movsb', 'movsw', 'movsd', 'movsq', 'stosb', 'stosw', 'stosd', 'stosq',
  'lodsb', 'lodsw', 'lodsd', 'lodsq', 'cmpsb', 'scasb',
]);

const BASE_MNEMONICS = new Set([
  'mov', 'movabs', 'movzx', 'movsx', 'movsxd', 'lea', 'xchg',
  'push', 'pop', 'pushfq', 'popfq',
  'add', 'sub', 'inc', 'dec', 'neg', 'not', 'mul', 'imul', 'div', 'idiv',
  'and', 'or', 'xor', 'test', 'cmp',
  'shl', 'sal', 'shr', 'sar',
  'jmp', 'call', 'ret', 'leave', 'loop',
  'nop', 'hlt', 'int', 'int3', 'syscall', 'cli', 'sti', 'in', 'out',
  'cdq', 'cqo', 'cdqe',
  'cld', 'std',
  'movsb', 'movsw', 'movsd', 'movsq', 'stosb', 'stosw', 'stosd', 'stosq',
  'lodsb', 'lodsw', 'lodsd', 'lodsq', 'cmpsb', 'scasb',
  'bswap', 'popcnt', 'cmpxchg',
  'movaps', 'movups', 'movdqa', 'movdqu', 'movq',
  'addps', 'subps', 'mulps', 'divps',
  'addsd', 'subsd', 'mulsd', 'divsd',
  'pxor', 'xorps', 'por', 'pand',
  'movss', 'addss', 'subss', 'mulss', 'divss',
  'comiss', 'ucomiss', 'comisd', 'ucomisd',
  'cmpps', 'shufps', 'sqrtps', 'sqrtsd', 'cvtsi2sd', 'cvttsd2si',
  'vmovaps', 'vaddps', 'vsubps', 'vmulps', 'vdivps', 'vpxor', 'vxorps',
]);

const NO_OPERAND_MNEMONICS = new Set([
  'nop', 'hlt', 'int3', 'syscall', 'leave', 'cdq', 'cqo', 'cdqe',
  'pushfq', 'popfq', 'cld', 'std', 'cli', 'sti',
  'movsb', 'movsw', 'movsq', 'stosb', 'stosw', 'stosd', 'stosq',
  'lodsb', 'lodsw', 'lodsd', 'lodsq', 'cmpsb', 'scasb',
]);

const ONE_OPERAND_MNEMONICS = new Set([
  'push', 'pop', 'inc', 'dec', 'neg', 'not', 'mul', 'div', 'idiv',
  'jmp', 'call', 'loop', 'int', 'bswap',
]);

const TWO_OPERAND_MNEMONICS = new Set([
  'mov', 'movabs', 'movzx', 'movsx', 'movsxd', 'lea', 'xchg',
  'add', 'sub', 'and', 'or', 'xor', 'test', 'cmp',
  'shl', 'sal', 'shr', 'sar',
  'popcnt', 'cmpxchg',
  'movaps', 'movups', 'movdqa', 'movdqu', 'movq',
  'addps', 'subps', 'mulps', 'divps',
  'addsd', 'subsd', 'mulsd', 'divsd',
  'pxor', 'xorps', 'por', 'pand',
  'movss', 'addss', 'subss', 'mulss', 'divss',
  'comiss', 'ucomiss', 'comisd', 'ucomisd',
  'sqrtps', 'sqrtsd', 'cvtsi2sd', 'cvttsd2si',
  'vmovaps', 'in', 'out',
]);

const THREE_OPERAND_MNEMONICS = new Set([
  'cmpps', 'shufps', 'vaddps', 'vsubps', 'vmulps', 'vdivps', 'vpxor', 'vxorps',
]);

const MUTATES_DST_ONLY = new Set([
  'mov', 'movabs', 'movzx', 'movsx', 'movsxd', 'lea', 'xchg',
  'add', 'sub', 'and', 'or', 'xor', 'shl', 'sal', 'shr', 'sar',
  'pop', 'inc', 'dec', 'neg', 'not', 'bswap', 'popcnt', 'cmpxchg',
  'movaps', 'movups', 'movdqa', 'movdqu', 'addps', 'subps', 'mulps', 'divps',
  'addsd', 'subsd', 'mulsd', 'divsd', 'pxor', 'xorps', 'por', 'pand',
  'movss', 'addss', 'subss', 'mulss', 'divss', 'sqrtps', 'sqrtsd', 'in',
  'cvtsi2sd', 'cvttsd2si', 'vmovaps', 'vaddps', 'vsubps', 'vmulps', 'vdivps', 'vpxor', 'vxorps',
]);

const NO_MEM_TO_MEM = new Set([
  'mov', 'add', 'sub', 'and', 'or', 'xor', 'cmp', 'test', 'xchg', 'cmpxchg',
  'movzx', 'movsx', 'movsxd',
]);

function isValidMnemonic(m: string): boolean {
  if (BASE_MNEMONICS.has(m)) return true;
  if (m.startsWith('j') && VALID_CONDS.has(m.slice(1))) return true;
  if (m.startsWith('cmov') && VALID_CONDS.has(m.slice(4))) return true;
  if (m.startsWith('set') && VALID_CONDS.has(m.slice(3))) return true;
  return false;
}

function levenshtein(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

function suggestMnemonic(unknown: string): string | null {
  let best: string | null = null;
  let bestDist = 3;
  const candidates = [...BASE_MNEMONICS, 'je', 'jne', 'jg', 'jge', 'jl', 'jle', 'ja', 'jae', 'jb', 'jbe', 'jz', 'jnz'];
  for (const cand of candidates) {
    if (Math.abs(cand.length - unknown.length) > 2) continue;
    const d = levenshtein(unknown, cand);
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

function splitOperandsStrict(str: string): { ops: string[]; hasEmpty: boolean } {
  if (!str.trim()) return { ops: [], hasEmpty: false };
  const parts: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  let hasEmpty = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\' && (inSingle || inDouble) && i + 1 < str.length) {
      cur += ch + str[++i];
      continue;
    }
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '(') depth++;
      else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        if (!cur.trim()) hasEmpty = true;
        parts.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (!cur.trim()) hasEmpty = true;
  parts.push(cur.trim());
  return { ops: parts, hasEmpty };
}

function validateOperandSyntax(
  raw: string,
  dialect: AssemblerDialect,
  lineNo: number,
  diagnostics: Diagnostic[],
): boolean {
  let ok = true;
  let brackets = 0;
  let parens = 0;
  let inS = false;
  let inD = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"' && !inS) inD = !inD;
    else if (ch === "'" && !inD) inS = !inS;
    else if (!inS && !inD) {
      if (ch === '[') brackets++;
      else if (ch === ']') brackets--;
      else if (ch === '(') parens++;
      else if (ch === ')') parens--;
    }
    if (brackets < 0 || parens < 0) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `Unmatched closing bracket in operand "${raw}".` });
      return false;
    }
  }
  if (inS || inD) {
    diagnostics.push({ line: lineNo, severity: 'error', message: `Unclosed quote in operand "${raw}".` });
    ok = false;
  }
  if (brackets !== 0) {
    diagnostics.push({ line: lineNo, severity: 'error', message: `Unclosed "[" in memory operand "${raw}".` });
    ok = false;
  }
  if (parens !== 0) {
    diagnostics.push({ line: lineNo, severity: 'error', message: `Unclosed "(" in operand "${raw}".` });
    ok = false;
  }
  if (dialect === 'gas-att') {
    if (raw.startsWith('%')) {
      const r = raw.slice(1).toLowerCase();
      if (!REG_ALIASES.has(r)) {
        diagnostics.push({ line: lineNo, severity: 'error', message: `Unknown register "%${r}".` });
        ok = false;
      }
    }
  } else {
    const stripped = raw.replace(/^(byte|word|dword|qword|xmmword|ymmword|yword)\s+(?:ptr\s+)?/i, '').trim();
    if (stripped.startsWith('[') && stripped.endsWith(']')) {
      const inner = stripped.slice(1, -1).replace(/^rel\s+/i, '').trim();
      if (!inner) {
        diagnostics.push({ line: lineNo, severity: 'error', message: `Empty memory operand "[]".` });
        ok = false;
      } else {
        const scaleMatches = inner.matchAll(/\*\s*([^\s+\-]+)/g);
        for (const m of scaleMatches) {
          const val = parseIntLiteral(m[1]);
          if (val !== null && ![1n, 2n, 4n, 8n].includes(val)) {
            diagnostics.push({
              line: lineNo,
              severity: 'error',
              message: `Invalid memory index scale "*${m[1]}". x86-64 only allows 1, 2, 4, or 8.`,
            });
            ok = false;
          }
        }
      }
    } else if (/^\d/.test(stripped) && parseIntLiteral(stripped) === null) {
      diagnostics.push({
        line: lineNo,
        severity: 'error',
        message: `Invalid numeric literal "${stripped}".`,
      });
      ok = false;
    } else if (
      !/^offset\s+/i.test(stripped) &&
      !REG_ALIASES.has(stripped.toLowerCase()) &&
      parseIntLiteral(stripped) === null &&
      !/^[._@$a-zA-Z][._@$a-zA-Z0-9\s+\-*()]*$/.test(stripped)
    ) {
      diagnostics.push({
        line: lineNo,
        severity: 'error',
        message: `Invalid operand syntax "${raw}".`,
      });
      ok = false;
    }
  }
  return ok;
}

function validateInstructionSemantics(
  mnemonic: string,
  operands: Operand[],
  repPrefix: string | undefined,
  lineNo: number,
  diagnostics: Diagnostic[],
): boolean {
  const m = mnemonic.toLowerCase();

  if (repPrefix && !STRING_MNEMONICS.has(m)) {
    diagnostics.push({
      line: lineNo,
      severity: 'error',
      message: `"${repPrefix}" prefix can only be used with string instructions (movsb/w/d/q, stosb/w/d/q, cmpsb, scasb).`,
    });
    return false;
  }

  if (!isValidMnemonic(m)) {
    const hint = suggestMnemonic(m);
    diagnostics.push({
      line: lineNo,
      severity: 'error',
      message: hint
        ? `Unknown instruction "${mnemonic}". Did you mean "${hint}"?`
        : `Unknown instruction "${mnemonic}".`,
    });
    return false;
  }

  // Arity checks
  const count = operands.length;
  if (NO_OPERAND_MNEMONICS.has(m)) {
    if (count !== 0) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"${m}" takes no operands, got ${count}.` });
      return false;
    }
  } else if (m === 'ret') {
    if (count > 1 || (count === 1 && operands[0].kind !== 'imm')) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"ret" takes 0 operands or an immediate byte count.` });
      return false;
    }
  } else if (m === 'movsd') {
    if (count !== 0 && count !== 2) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"movsd" expects 0 (string copy) or 2 (SSE scalar) operands, got ${count}.` });
      return false;
    }
  } else if (m === 'imul') {
    if (count < 1 || count > 3) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"imul" expects 1, 2, or 3 operands, got ${count}.` });
      return false;
    }
  } else if (ONE_OPERAND_MNEMONICS.has(m) || (m.startsWith('j') && VALID_CONDS.has(m.slice(1))) || (m.startsWith('set') && VALID_CONDS.has(m.slice(3)))) {
    if (count !== 1) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"${m}" expects 1 operand, got ${count}.` });
      return false;
    }
  } else if (TWO_OPERAND_MNEMONICS.has(m) || (m.startsWith('cmov') && VALID_CONDS.has(m.slice(4)))) {
    if (count !== 2) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"${m}" expects 2 operands, got ${count}.` });
      return false;
    }
  } else if (THREE_OPERAND_MNEMONICS.has(m)) {
    if (count !== 3) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"${m}" expects 3 operands, got ${count}.` });
      return false;
    }
  }

  const [dst, src] = operands;

  // Immediate cannot be destination
  if (dst && MUTATES_DST_ONLY.has(m) && (dst.kind === 'imm' || (dst.kind === 'label' && m !== 'pop' && m !== 'inc' && m !== 'dec'))) {
    if (dst.kind === 'imm') {
      diagnostics.push({ line: lineNo, severity: 'error', message: `Invalid destination operand: cannot write to immediate value in "${m}".` });
      return false;
    }
  }

  // Memory-to-memory forbidden
  if (dst && src && NO_MEM_TO_MEM.has(m) && dst.kind === 'mem' && src.kind === 'mem') {
    diagnostics.push({ line: lineNo, severity: 'error', message: `Invalid operand combination: "${m}" cannot have two memory operands.` });
    return false;
  }

  // Specific instruction rules
  if (m === 'lea' && dst && src) {
    if (dst.kind !== 'reg') {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"lea" destination must be a register.` });
      return false;
    }
    if (src.kind !== 'mem' && src.kind !== 'label') {
      diagnostics.push({ line: lineNo, severity: 'error', message: `"lea" source must be a memory address expression (e.g. [msg]).` });
      return false;
    }
  }
  if ((m === 'mul' || m === 'div' || m === 'idiv') && dst && dst.kind === 'imm') {
    diagnostics.push({ line: lineNo, severity: 'error', message: `"${m}" cannot take an immediate operand; load it into a register first.` });
    return false;
  }
  if (m === 'int' && dst && dst.kind !== 'imm') {
    diagnostics.push({ line: lineNo, severity: 'error', message: `"int" expects an immediate interrupt number (e.g. 0x80).` });
    return false;
  }

  return true;
}

function stripComment(line: string, dialect: AssemblerDialect): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && (inSingle || inDouble)) {
      i++;
      continue;
    }
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (!inSingle && !inDouble) {
      if (ch === ';') return line.slice(0, i);
      if ((dialect === 'gas-att' || dialect === 'gas-intel') && ch === '#') {
        return line.slice(0, i);
      }
      if (ch === '/' && line[i + 1] === '/') return line.slice(0, i);
    }
  }
  return line;
}

function splitTopLevelCommas(str: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\' && (inSingle || inDouble) && i + 1 < str.length) {
      cur += ch + str[++i];
      continue;
    }
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '(') depth++;
      else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        parts.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0) parts.push(cur.trim());
  return parts;
}

function decodeEscapedString(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      const nxt = s[++i];
      if (nxt === 'n') out.push(10);
      else if (nxt === 'r') out.push(13);
      else if (nxt === 't') out.push(9);
      else if (nxt === '0') out.push(0);
      else if (nxt === '\\') out.push(92);
      else if (nxt === '"') out.push(34);
      else if (nxt === "'") out.push(39);
      else if (nxt === 'x' && i + 2 < s.length) {
        const hex = parseInt(s.slice(i + 1, i + 3), 16);
        if (!Number.isNaN(hex)) {
          out.push(hex);
          i += 2;
        }
      } else {
        out.push(nxt.charCodeAt(0));
      }
    } else {
      out.push(ch.charCodeAt(0));
    }
  }
  return out;
}

function parseIntLiteral(token: string): bigint | null {
  const t = token.trim().replace(/_/g, '');
  if (/^-?0x[0-9a-f]+$/i.test(t)) return BigInt(t);
  if (/^-?[0-9a-f]+h$/i.test(t)) {
    const neg = t.startsWith('-');
    const body = t.replace(/^-/, '').slice(0, -1);
    return neg ? -BigInt('0x' + body) : BigInt('0x' + body);
  }
  if (/^-?0b[01]+$/i.test(t)) return BigInt(t);
  if (/^-?[01]+b$/i.test(t)) {
    const neg = t.startsWith('-');
    const body = t.replace(/^-/, '').slice(0, -1);
    return neg ? -BigInt('0b' + body) : BigInt('0b' + body);
  }
  if (/^-?\d+$/.test(t)) return BigInt(t);
  if (/^'.'$/.test(t)) return BigInt(t.charCodeAt(1));
  return null;
}

function evalSimpleExpr(
  expr: string,
  symbols: Map<string, bigint>,
  dollarValue?: bigint,
): bigint | null {
  const trimmed = expr.trim();
  if (!trimmed) return null;

  // Tokenize +, -, *
  const tokens: string[] = [];
  let buf = '';
  for (let i = 0; i < trimmed.length; i++) {
    const c = trimmed[i];
    if ((c === '+' || c === '-' || c === '*') && buf.trim() !== '') {
      tokens.push(buf.trim());
      tokens.push(c);
      buf = '';
    } else {
      buf += c;
    }
  }
  if (buf.trim() !== '') tokens.push(buf.trim());

  const valOf = (tok: string): bigint | null => {
    if (tok === '$') return dollarValue ?? null;
    const num = parseIntLiteral(tok);
    if (num !== null) return num;
    if (symbols.has(tok)) return symbols.get(tok)!;
    return null;
  };

  if (tokens.length === 0) return null;
  let acc = valOf(tokens[0]);
  if (acc === null) return null;

  for (let i = 1; i + 1 < tokens.length; i += 2) {
    const op = tokens[i];
    const rhs = valOf(tokens[i + 1]);
    if (rhs === null) return null;
    if (op === '+') acc += rhs;
    else if (op === '-') acc -= rhs;
    else if (op === '*') acc *= rhs;
    else return null;
  }
  return acc;
}

function parseDataItems(
  rawArgs: string,
  unitSize: 1 | 2 | 4 | 8,
  symbols: Map<string, bigint>,
  lineNo: number,
  diagnostics: Diagnostic[],
): number[] {
  const bytes: number[] = [];
  const { ops: parts, hasEmpty } = splitOperandsStrict(rawArgs);
  if (hasEmpty || parts.length === 0) {
    diagnostics.push({ line: lineNo, severity: 'error', message: `Invalid data definition: empty item in "${rawArgs}".` });
    return bytes;
  }
  for (const part of parts) {
    if ((part.startsWith('"') && part.endsWith('"') && part.length >= 2) || (part.startsWith("'") && part.endsWith("'") && part.length >= 2)) {
      const inner = part.slice(1, -1);
      bytes.push(...decodeEscapedString(inner));
    } else if (part.startsWith('"') || part.startsWith("'")) {
      diagnostics.push({ line: lineNo, severity: 'error', message: `Unclosed string literal in data definition: ${part}` });
    } else if (/^-?\d+\.\d+$/.test(part) && (unitSize === 4 || unitSize === 8)) {
      const f = parseFloat(part);
      const buf = new ArrayBuffer(unitSize);
      const view = new DataView(buf);
      if (unitSize === 4) view.setFloat32(0, f, true);
      else view.setFloat64(0, f, true);
      for (let b = 0; b < unitSize; b++) bytes.push(view.getUint8(b));
    } else {
      const val = evalSimpleExpr(part, symbols);
      if (val === null) {
        diagnostics.push({ line: lineNo, severity: 'error', message: `Undefined symbol or invalid expression in data directive: "${part}".` });
        continue;
      }
      let tmp = BigInt.asUintN(unitSize * 8, val);
      for (let b = 0; b < unitSize; b++) {
        bytes.push(Number(tmp & 0xffn));
        tmp >>= 8n;
      }
    }
  }
  return bytes;
}

function parseAttOperand(raw: string, symbols: Map<string, bigint>): Operand {
  const s = raw.trim();
  if (s.startsWith('%')) {
    const reg = s.slice(1).toLowerCase();
    return { kind: 'reg', reg, size: getRegSize(reg) };
  }
  if (s.startsWith('$')) {
    const expr = s.slice(1).trim();
    const val = evalSimpleExpr(expr, symbols);
    if (val !== null) return { kind: 'imm', imm: val };
    return { kind: 'label', label: expr };
  }
  // AT&T memory: disp(base, index, scale) or label(%rip)
  const memMatch = s.match(/^([^(]*)\(([^)]+)\)$/);
  if (memMatch) {
    const dispRaw = memMatch[1].trim();
    const inner = memMatch[2].split(',').map((p) => p.trim());
    const baseRaw = inner[0]?.replace(/^%/, '').toLowerCase() || undefined;
    const indexRaw = inner[1]?.replace(/^%/, '').toLowerCase() || undefined;
    const scaleRaw = inner[2] ? parseInt(inner[2], 10) : 1;

    if (baseRaw === 'rip') {
      return {
        kind: 'mem',
        ripRelative: true,
        memLabel: dispRaw || undefined,
        disp: 0n,
      };
    }

    const dispNum = dispRaw ? evalSimpleExpr(dispRaw, symbols) : 0n;
    return {
      kind: 'mem',
      base: baseRaw,
      index: indexRaw,
      scale: Number.isNaN(scaleRaw) ? 1 : scaleRaw,
      disp: dispNum ?? 0n,
      memLabel: dispNum === null && dispRaw ? dispRaw : undefined,
    };
  }
  if (symbols.has(s)) {
    return { kind: 'label', label: s };
  }
  const imm = evalSimpleExpr(s, symbols);
  if (imm !== null) return { kind: 'imm', imm };
  return { kind: 'label', label: s };
}

function parseIntelOperand(raw: string, symbols: Map<string, bigint>): Operand {
  let s = raw.trim();
  let explicitSize: 8 | 16 | 32 | 64 | 128 | 256 | undefined;

  const sizeMatch = s.match(/^(byte|word|dword|qword|xmmword|ymmword|yword)\s+(?:ptr\s+)?(.+)$/i);
  if (sizeMatch) {
    const kw = sizeMatch[1].toLowerCase();
    explicitSize =
      kw === 'byte'
        ? 8
        : kw === 'word'
          ? 16
          : kw === 'dword'
            ? 32
            : kw === 'qword'
              ? 64
              : kw === 'xmmword'
                ? 128
                : 256;
    s = sizeMatch[2].trim();
  }

  // Handle "offset label"
  if (/^offset\s+/i.test(s)) {
    const lbl = s.replace(/^offset\s+/i, '').trim();
    return { kind: 'label', label: lbl, size: 64 };
  }

  // Memory expression [...]
  if (s.startsWith('[') && s.endsWith(']')) {
    let inner = s.slice(1, -1).trim();
    let ripRelative = false;
    if (/^rel\s+/i.test(inner)) {
      ripRelative = true;
      inner = inner.replace(/^rel\s+/i, '').trim();
    }

    // Split signed terms inside brackets
    const terms: { sign: bigint; term: string }[] = [];
    let cur = '';
    let sign = 1n;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if ((ch === '+' || ch === '-') && cur.trim() !== '') {
        terms.push({ sign, term: cur.trim() });
        sign = ch === '-' ? -1n : 1n;
        cur = '';
      } else if (ch === '-' && cur.trim() === '') {
        sign = -sign;
      } else {
        cur += ch;
      }
    }
    if (cur.trim() !== '') terms.push({ sign, term: cur.trim() });

    let base: string | undefined;
    let index: string | undefined;
    let scale = 1;
    let disp = 0n;
    let memLabel: string | undefined;

    for (const { sign: tSign, term } of terms) {
      if (term.includes('*')) {
        const [a, b] = term.split('*').map((p) => p.trim());
        const aLow = a.toLowerCase();
        const bLow = b.toLowerCase();
        if (REG_ALIASES.has(aLow)) {
          index = aLow;
          scale = Number(parseIntLiteral(b) ?? 1n);
        } else if (REG_ALIASES.has(bLow)) {
          index = bLow;
          scale = Number(parseIntLiteral(a) ?? 1n);
        } else {
          const val = evalSimpleExpr(term, symbols);
          if (val !== null) disp += tSign * val;
        }
      } else if (REG_ALIASES.has(term.toLowerCase())) {
        const r = term.toLowerCase();
        if (r === 'rip') {
          ripRelative = true;
        } else if (!base) {
          base = r;
        } else if (!index) {
          index = r;
          scale = 1;
        }
      } else {
        const num = parseIntLiteral(term);
        if (num !== null) {
          disp += tSign * num;
        } else if (symbols.has(term)) {
          if (!memLabel) {
            memLabel = term;
          } else {
            disp += tSign * symbols.get(term)!;
          }
        } else {
          memLabel = memLabel ? memLabel : term;
        }
      }
    }

    return {
      kind: 'mem',
      size: explicitSize,
      base,
      index,
      scale,
      disp,
      memLabel,
      ripRelative,
    };
  }

  // Register?
  const lower = s.toLowerCase();
  if (REG_ALIASES.has(lower)) {
    return { kind: 'reg', reg: lower, size: explicitSize ?? getRegSize(lower) };
  }

  // Immediate numeric literal?
  const imm = parseIntLiteral(s);
  if (imm !== null) {
    return { kind: 'imm', imm, size: explicitSize };
  }

  // Constant symbol or label?
  return { kind: 'label', label: s, size: explicitSize };
}

function normalizeAttMnemonic(mnemonic: string, operands: Operand[]): { mnemonic: string; size?: 8 | 16 | 32 | 64 } {
  const m = mnemonic.toLowerCase();
  if (['jmp', 'je', 'jz', 'jne', 'jnz', 'jl', 'jle', 'jg', 'jge', 'jb', 'jbe', 'ja', 'jae', 'js', 'jns', 'jo', 'jno', 'call', 'ret', 'syscall', 'nop', 'hlt', 'int', 'int3', 'leave', 'loop'].includes(m)) {
    return { mnemonic: m };
  }
  const suffix = m.slice(-1);
  const stem = m.slice(0, -1);
  const sizedStems = [
    'mov', 'add', 'sub', 'xor', 'or', 'and', 'cmp', 'test', 'lea',
    'push', 'pop', 'inc', 'dec', 'neg', 'not', 'imul', 'mul', 'idiv', 'div',
    'shl', 'shr', 'sar', 'sal', 'xchg',
  ];
  if (sizedStems.includes(stem) && ['b', 'w', 'l', 'q'].includes(suffix)) {
    const sz: 8 | 16 | 32 | 64 = suffix === 'b' ? 8 : suffix === 'w' ? 16 : suffix === 'l' ? 32 : 64;
    for (const op of operands) {
      if (!op.size) op.size = sz;
    }
    return { mnemonic: stem, size: sz };
  }
  return { mnemonic: m };
}

/**
 * Generates realistic x86-64 machine-code bytes for display in disassembly and ELF64 export.
 */
function encodeApproxBytes(mnemonic: string, operands: Operand[]): Uint8Array {
  const regCode = (r?: string): number => {
    const map: Record<string, number> = {
      rax: 0, eax: 0, ax: 0, al: 0,
      rcx: 1, ecx: 1, cx: 1, cl: 1,
      rdx: 2, edx: 2, dx: 2, dl: 2,
      rbx: 3, ebx: 3, bx: 3, bl: 3,
      rsp: 4, esp: 4, sp: 4, spl: 4,
      rbp: 5, ebp: 5, bp: 5, bpl: 5,
      rsi: 6, esi: 6, si: 6, sil: 6,
      rdi: 7, edi: 7, di: 7, dil: 7,
      r8: 8, r8d: 8, r8w: 8, r8b: 8,
      r9: 9, r9d: 9, r9w: 9, r9b: 9,
      r10: 10, r10d: 10, r10w: 10, r10b: 10,
      r11: 11, r11d: 11, r11w: 11, r11b: 11,
      r12: 12, r12d: 12, r12w: 12, r12b: 12,
      r13: 13, r13d: 13, r13w: 13, r13b: 13,
      r14: 14, r14d: 14, r14w: 14, r14b: 14,
      r15: 15, r15d: 15, r15w: 15, r15b: 15,
    };
    return map[(r ?? '').toLowerCase()] ?? 0;
  };

  const i32 = (v: bigint): number[] => {
    const u = BigInt.asUintN(32, v);
    return [
      Number(u & 0xffn),
      Number((u >> 8n) & 0xffn),
      Number((u >> 16n) & 0xffn),
      Number((u >> 24n) & 0xffn),
    ];
  };

  const m = mnemonic.toLowerCase();
  const [d, s] = operands;

  if (m === 'syscall') return new Uint8Array([0x0f, 0x05]);
  if (m === 'ret') return new Uint8Array([0xc3]);
  if (m === 'nop') return new Uint8Array([0x90]);
  if (m === 'hlt') return new Uint8Array([0xf4]);
  if (m === 'int3') return new Uint8Array([0xcc]);
  if (m === 'leave') return new Uint8Array([0xc9]);
  if (m === 'cdq') return new Uint8Array([0x99]);
  if (m === 'cqo') return new Uint8Array([0x48, 0x99]);
  if (m === 'pushfq') return new Uint8Array([0x9c]);
  if (m === 'popfq') return new Uint8Array([0x9d]);
  if (m === 'int') return new Uint8Array([0xcd, Number((d?.imm ?? 0x80n) & 0xffn)]);

  if (m === 'push' && d?.kind === 'reg') {
    const rc = regCode(d.reg);
    return rc >= 8 ? new Uint8Array([0x41, 0x50 + (rc & 7)]) : new Uint8Array([0x50 + rc]);
  }
  if (m === 'pop' && d?.kind === 'reg') {
    const rc = regCode(d.reg);
    return rc >= 8 ? new Uint8Array([0x41, 0x58 + (rc & 7)]) : new Uint8Array([0x58 + rc]);
  }

  if (m === 'mov' && d?.kind === 'reg' && s?.kind === 'imm') {
    const rc = regCode(d.reg);
    const rex = 0x48 | (rc >= 8 ? 1 : 0);
    return new Uint8Array([rex, 0xc7, 0xc0 + (rc & 7), ...i32(s.imm ?? 0n)]);
  }
  if (m === 'mov' && d?.kind === 'reg' && s?.kind === 'reg') {
    const dc = regCode(d.reg);
    const sc = regCode(s.reg);
    const rex = 0x48 | (sc >= 8 ? 4 : 0) | (dc >= 8 ? 1 : 0);
    return new Uint8Array([rex, 0x89, 0xc0 | ((sc & 7) << 3) | (dc & 7)]);
  }
  if (m === 'xor' && d?.kind === 'reg' && s?.kind === 'reg') {
    const dc = regCode(d.reg);
    const sc = regCode(s.reg);
    const rex = 0x48 | (sc >= 8 ? 4 : 0) | (dc >= 8 ? 1 : 0);
    return new Uint8Array([rex, 0x31, 0xc0 | ((sc & 7) << 3) | (dc & 7)]);
  }
  if (m === 'add' && d?.kind === 'reg' && s?.kind === 'reg') {
    const dc = regCode(d.reg);
    const sc = regCode(s.reg);
    const rex = 0x48 | (sc >= 8 ? 4 : 0) | (dc >= 8 ? 1 : 0);
    return new Uint8Array([rex, 0x01, 0xc0 | ((sc & 7) << 3) | (dc & 7)]);
  }
  if (m === 'sub' && d?.kind === 'reg' && s?.kind === 'reg') {
    const dc = regCode(d.reg);
    const sc = regCode(s.reg);
    const rex = 0x48 | (sc >= 8 ? 4 : 0) | (dc >= 8 ? 1 : 0);
    return new Uint8Array([rex, 0x29, 0xc0 | ((sc & 7) << 3) | (dc & 7)]);
  }
  if (m === 'lea' && d?.kind === 'reg') {
    const dc = regCode(d.reg);
    const rex = 0x48 | (dc >= 8 ? 4 : 0);
    return new Uint8Array([rex, 0x8d, 0x05 | ((dc & 7) << 3), 0x00, 0x00, 0x00, 0x00]);
  }
  if (m === 'call') return new Uint8Array([0xe8, 0x00, 0x00, 0x00, 0x00]);
  if (m === 'jmp') return new Uint8Array([0xeb, 0x00]);
  if (m.startsWith('j')) return new Uint8Array([0x0f, 0x84, 0x00, 0x00, 0x00, 0x00]);
  if (m === 'inc' && d?.kind === 'reg') {
    const rc = regCode(d.reg);
    return new Uint8Array([0x48 | (rc >= 8 ? 1 : 0), 0xff, 0xc0 + (rc & 7)]);
  }
  if (m === 'dec' && d?.kind === 'reg') {
    const rc = regCode(d.reg);
    return new Uint8Array([0x48 | (rc >= 8 ? 1 : 0), 0xff, 0xc8 + (rc & 7)]);
  }
  if (m === 'cmp' && d?.kind === 'reg' && s?.kind === 'imm') {
    const rc = regCode(d.reg);
    return new Uint8Array([0x48 | (rc >= 8 ? 1 : 0), 0x83, 0xf8 + (rc & 7), Number((s.imm ?? 0n) & 0xffn)]);
  }
  if (m === 'cld') return new Uint8Array([0xfc]);
  if (m === 'std') return new Uint8Array([0xfd]);
  if (m === 'movsb') return new Uint8Array([0xa4]);
  if (m === 'movsw') return new Uint8Array([0x66, 0xa5]);
  if (m === 'movsq') return new Uint8Array([0x48, 0xa5]);
  if (m === 'stosb') return new Uint8Array([0xaa]);
  if (m === 'stosw') return new Uint8Array([0x66, 0xab]);
  if (m === 'stosd') return new Uint8Array([0xab]);
  if (m === 'stosq') return new Uint8Array([0x48, 0xab]);
  if (m === 'cmpsb') return new Uint8Array([0xa6]);
  if (m === 'scasb') return new Uint8Array([0xae]);
  if (m === 'bswap') return new Uint8Array([0x48, 0x0f, 0xc8 + (regCode(d?.reg) & 7)]);
  if (m === 'popcnt') return new Uint8Array([0xf3, 0x48, 0x0f, 0xb8, 0xc0]);
  if (m === 'cmpxchg') return new Uint8Array([0x48, 0x0f, 0xb1, 0xc0]);
  if (m === 'movaps') return new Uint8Array([0x0f, 0x28, 0xc0]);
  if (m === 'movups') return new Uint8Array([0x0f, 0x10, 0xc0]);
  if (m === 'movdqa') return new Uint8Array([0x66, 0x0f, 0x6f, 0xc0]);
  if (m === 'movdqu') return new Uint8Array([0xf3, 0x0f, 0x6f, 0xc0]);
  if (m === 'movq') return new Uint8Array([0x66, 0x0f, 0x6e, 0xc0]);
  if (m === 'addps') return new Uint8Array([0x0f, 0x58, 0xc0]);
  if (m === 'subps') return new Uint8Array([0x0f, 0x5c, 0xc0]);
  if (m === 'mulps') return new Uint8Array([0x0f, 0x59, 0xc0]);
  if (m === 'divps') return new Uint8Array([0x0f, 0x5e, 0xc0]);
  if (m === 'movsd') return operands.length === 0 ? new Uint8Array([0xa5]) : new Uint8Array([0xf2, 0x0f, 0x10, 0xc0]);
  if (m === 'addsd') return new Uint8Array([0xf2, 0x0f, 0x58, 0xc0]);
  if (m === 'subsd') return new Uint8Array([0xf2, 0x0f, 0x5c, 0xc0]);
  if (m === 'mulsd') return new Uint8Array([0xf2, 0x0f, 0x59, 0xc0]);
  if (m === 'divsd') return new Uint8Array([0xf2, 0x0f, 0x5e, 0xc0]);
  if (m === 'pxor') return new Uint8Array([0x66, 0x0f, 0xef, 0xc0]);
  if (m === 'xorps') return new Uint8Array([0x0f, 0x57, 0xc0]);
  if (m === 'por') return new Uint8Array([0x66, 0x0f, 0xeb, 0xc0]);
  if (m === 'pand') return new Uint8Array([0x66, 0x0f, 0xdb, 0xc0]);
  if (m === 'movss') return new Uint8Array([0xf3, 0x0f, 0x10, 0xc0]);
  if (m === 'addss') return new Uint8Array([0xf3, 0x0f, 0x58, 0xc0]);
  if (m === 'subss') return new Uint8Array([0xf3, 0x0f, 0x5c, 0xc0]);
  if (m === 'mulss') return new Uint8Array([0xf3, 0x0f, 0x59, 0xc0]);
  if (m === 'divss') return new Uint8Array([0xf3, 0x0f, 0x5e, 0xc0]);
  if (m === 'comiss') return new Uint8Array([0x0f, 0x2f, 0xc0]);
  if (m === 'ucomiss') return new Uint8Array([0x0f, 0x2e, 0xc0]);
  if (m === 'comisd') return new Uint8Array([0x66, 0x0f, 0x2f, 0xc0]);
  if (m === 'ucomisd') return new Uint8Array([0x66, 0x0f, 0x2e, 0xc0]);
  if (m === 'cmpps') return new Uint8Array([0x0f, 0xc2, 0xc0, Number((operands[2]?.imm ?? 0n) & 0xffn)]);
  if (m === 'shufps') return new Uint8Array([0x0f, 0xc6, 0xc0, Number((operands[2]?.imm ?? 0n) & 0xffn)]);
  if (m === 'sqrtps') return new Uint8Array([0x0f, 0x51, 0xc0]);
  if (m === 'sqrtsd') return new Uint8Array([0xf2, 0x0f, 0x51, 0xc0]);
  if (m === 'cvtsi2sd') return new Uint8Array([0xf2, 0x48, 0x0f, 0x2a, 0xc0]);
  if (m === 'cvttsd2si') return new Uint8Array([0xf2, 0x48, 0x0f, 0x2c, 0xc0]);
  if (m === 'vmovaps') return new Uint8Array([0xc5, 0xfc, 0x28, 0xc0]);
  if (m === 'vaddps') return new Uint8Array([0xc5, 0xf4, 0x58, 0xc0]);
  if (m === 'vsubps') return new Uint8Array([0xc5, 0xf4, 0x5c, 0xc0]);
  if (m === 'vmulps') return new Uint8Array([0xc5, 0xf4, 0x59, 0xc0]);
  if (m === 'vdivps') return new Uint8Array([0xc5, 0xf4, 0x5e, 0xc0]);
  if (m === 'vpxor' || m === 'vxorps') return new Uint8Array([0xc5, 0xf5, 0xef, 0xc0]);
  return new Uint8Array([0x48, 0x89, 0xc0]);
}

interface ParsedSourceLine {
  lineNo: number;
  section: 'text' | 'data' | 'rodata' | 'bss';
  label?: string;
  content: string;
}

export function assembleSingleLine(
  lineText: string,
  dialect: AssemblerDialect,
  symbols: Map<string, bigint>,
): { mnemonic: string; operandsRaw: string; operands: Operand[]; bytes: Uint8Array; repPrefix?: 'rep' | 'repe' | 'repz' | 'repne' | 'repnz' } | null {
  let stmt = stripComment(lineText, dialect).trim();
  if (!stmt) return null;
  let repPrefix: 'rep' | 'repe' | 'repz' | 'repne' | 'repnz' | undefined;
  const repMatch = stmt.match(/^(rep|repe|repz|repne|repnz)\s+(.+)$/i);
  if (repMatch) {
    repPrefix = repMatch[1].toLowerCase() as 'rep' | 'repe' | 'repz' | 'repne' | 'repnz';
    stmt = repMatch[2].trim();
  }
  const parts = stmt.match(/^([a-zA-Z0-9_]+)(?:\s+(.*))?$/);
  if (!parts) return null;
  let mnemonic = parts[1].toLowerCase();
  const operandsRaw = (parts[2] ?? '').trim();
  const rawOps = operandsRaw ? splitTopLevelCommas(operandsRaw) : [];
  let operands: Operand[] = [];
  if (dialect === 'gas-att') {
    operands = rawOps.map((op) => parseAttOperand(op, symbols)).reverse();
    mnemonic = normalizeAttMnemonic(mnemonic, operands).mnemonic;
  } else {
    operands = rawOps.map((op) => parseIntelOperand(op, symbols));
  }
  const baseBytes = encodeApproxBytes(mnemonic, operands);
  const bytes = repPrefix
    ? new Uint8Array([repPrefix === 'repne' || repPrefix === 'repnz' ? 0xf2 : 0xf3, ...baseBytes])
    : baseBytes;
  return { mnemonic, operandsRaw, operands, bytes, repPrefix };
}

export function assembleProgram(
  source: string,
  dialect: AssemblerDialect,
  includes?: Record<string, string>,
  cpuModeParam: CpuMode = 'x86-64',
): CompiledProgram {
  const diagnostics: Diagnostic[] = [];
  const symbols = new Map<string, bigint>();
  const constSymbols = new Set<string>();
  const definedLabels = new Set<string>();
  const dataBytesArr: number[] = [];
  let bssOffset = 0;
  let globalEntry = '_start';
  let hasExplicitEntry = false;
  let currentSection: 'text' | 'data' | 'rodata' | 'bss' = 'text';
  let lastGlobalLabel = '';
  let cpuMode: CpuMode = cpuModeParam;
  let orgBase: bigint | null = null;

  const pre = preprocessAssembly(source, includes);
  diagnostics.push(...pre.diagnostics);
  const rawLines = pre.lines;
  const parsedLines: ParsedSourceLine[] = [];

  // Pass 1: Collect sections, data/bss allocations, equ constants, and labels
  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = rawLines[i].sourceLine;
    let line = stripComment(rawLines[i].text, dialect).trim();
    if (!line) continue;

    // Handle org 0x7c00 (Real Mode / flat binary origin)
    const orgMatch = line.match(/^(?:\[?org\]?)\s+([^\]]+)\]?$/i);
    if (orgMatch) {
      const val = parseIntLiteral(orgMatch[1].trim());
      if (val !== null) orgBase = val;
      continue;
    }

    // Handle [bits 16|32|64] / bits 16|32|64
    const bitsMatch = line.match(/^\[?bits\s+(16|32|64)\]?$/i);
    if (bitsMatch) {
      const b = bitsMatch[1];
      cpuMode = b === '16' ? 'real-16' : b === '32' ? 'x86-32' : 'x86-64';
      continue;
    }

    // FASM / NASM / GAS directives
    if (/^format\s+/i.test(line) || /^\.intel_syntax/i.test(line) || /^\.att_syntax/i.test(line) || /^\.text$/i.test(line) || /^\.data$/i.test(line) || /^\.bss$/i.test(line) || /^\.rodata$/i.test(line) || /^\.align\b/i.test(line) || /^align\b/i.test(line) || /^extern\b/i.test(line) || /^\.extern\b/i.test(line) || /^times\s+/i.test(line)) {
      if (/^\.text$/i.test(line)) currentSection = 'text';
      else if (/^\.data$/i.test(line)) currentSection = 'data';
      else if (/^\.rodata$/i.test(line)) currentSection = 'rodata';
      else if (/^\.bss$/i.test(line)) currentSection = 'bss';
      continue;
    }

    const secMatch = line.match(/^(?:section|\.?section)\s+\.?([a-z0-9_]+)/i);
    if (secMatch) {
      const sName = secMatch[1].toLowerCase();
      if (sName === 'data') currentSection = 'data';
      else if (sName === 'rodata') currentSection = 'rodata';
      else if (sName === 'bss') currentSection = 'bss';
      else currentSection = 'text';
      continue;
    }

    const segMatch = line.match(/^segment\s+(.+)$/i);
    if (segMatch) {
      const attrs = segMatch[1].toLowerCase();
      currentSection = attrs.includes('executable') ? 'text' : 'data';
      continue;
    }

    const entryMatch = line.match(/^(?:entry|global|\.globl|\.global)\s+([._a-zA-Z][._a-zA-Z0-9]*)/i);
    if (entryMatch) {
      globalEntry = entryMatch[1];
      hasExplicitEntry = true;
      continue;
    }

    // Handle .equ name, value (GAS)
    const gasEqu = line.match(/^\.equ\s+([._a-zA-Z][._a-zA-Z0-9]*)\s*,\s*(.+)$/i);
    if (gasEqu) {
      const name = gasEqu[1];
      const expr = gasEqu[2];
      const activeDataBase = orgBase !== null && orgBase < 0x10000n ? orgBase + 0x0400n : DATA_BASE;
      const curAddr =
        currentSection === 'text'
          ? (orgBase ?? TEXT_BASE)
          : currentSection === 'bss'
            ? BSS_BASE + BigInt(bssOffset)
            : activeDataBase + BigInt(dataBytesArr.length);
      const val = evalSimpleExpr(expr, symbols, curAddr);
      if (val !== null) {
        symbols.set(name, val);
        constSymbols.add(name);
      } else {
        diagnostics.push({ line: lineNo, severity: 'error', message: `Cannot evaluate .equ expression: ${expr}` });
      }
      continue;
    }

    // Extract label if present (label: ...)
    let label: string | undefined;
    const lblMatch = line.match(/^([._@a-zA-Z][._@a-zA-Z0-9]*)\s*:\s*(.*)$/);
    if (lblMatch) {
      let rawLbl = lblMatch[1];
      if (rawLbl.startsWith('..@')) {
        // Macro-local unique label generated by preprocessor — keep as-is
      } else if (rawLbl.startsWith('.') && lastGlobalLabel) {
        rawLbl = `${lastGlobalLabel}${rawLbl}`;
      } else if (!rawLbl.startsWith('.')) {
        lastGlobalLabel = rawLbl;
      }
      label = rawLbl;
      line = lblMatch[2].trim();
    }

    // Handle NASM equ without colon: msg_len equ $ - msg
    const nasmEqu = line.match(/^([._a-zA-Z][._a-zA-Z0-9]*)\s+equ\s+(.+)$/i);
    if (nasmEqu) {
      const name = nasmEqu[1];
      const expr = nasmEqu[2];
      const activeDataBase = orgBase !== null && orgBase < 0x10000n ? orgBase + 0x0400n : DATA_BASE;
      const curAddr =
        currentSection === 'bss' ? BSS_BASE + BigInt(bssOffset) : activeDataBase + BigInt(dataBytesArr.length);
      const val = evalSimpleExpr(expr, symbols, curAddr);
      if (val !== null) {
        symbols.set(name, val);
        constSymbols.add(name);
      } else {
        diagnostics.push({ line: lineNo, severity: 'error', message: `Cannot evaluate equ expression: ${expr}` });
      }
      continue;
    }

    // Handle NASM/FASM data definition without colon: msg db "Hello", 10
    const dataDefNoColon = line.match(/^([._a-zA-Z][._a-zA-Z0-9]*)\s+(db|dw|dd|dq|resb|resw|resd|resq)\s+(.+)$/i);
    if (dataDefNoColon) {
      label = dataDefNoColon[1];
      line = `${dataDefNoColon[2]} ${dataDefNoColon[3]}`;
    }

    if (currentSection === 'data' || currentSection === 'rodata') {
      if (label) {
        if (definedLabels.has(label)) {
          diagnostics.push({ line: lineNo, severity: 'error', message: `Duplicate label "${label}".` });
        } else {
          definedLabels.add(label);
        }
        const activeDataBase = orgBase !== null && orgBase < 0x10000n ? orgBase + 0x0400n : DATA_BASE;
        symbols.set(label, activeDataBase + BigInt(dataBytesArr.length));
      }
      if (!line) continue;

      const dMatch = line.match(/^(db|dw|dd|dq|\.byte|\.word|\.long|\.quad|\.ascii|\.asciz|\.string|\.space|\.skip)\s+(.+)$/i);
      if (dMatch) {
        const kw = dMatch[1].toLowerCase();
        const rest = dMatch[2].trim();
        if (kw === 'db' || kw === '.byte') {
          dataBytesArr.push(...parseDataItems(rest, 1, symbols, lineNo, diagnostics));
        } else if (kw === 'dw' || kw === '.word') {
          dataBytesArr.push(...parseDataItems(rest, 2, symbols, lineNo, diagnostics));
        } else if (kw === 'dd' || kw === '.long') {
          dataBytesArr.push(...parseDataItems(rest, 4, symbols, lineNo, diagnostics));
        } else if (kw === 'dq' || kw === '.quad') {
          dataBytesArr.push(...parseDataItems(rest, 8, symbols, lineNo, diagnostics));
        } else if (kw === '.ascii') {
          if ((rest.startsWith('"') && rest.endsWith('"') && rest.length >= 2) || (rest.startsWith("'") && rest.endsWith("'") && rest.length >= 2)) {
            dataBytesArr.push(...decodeEscapedString(rest.slice(1, -1)));
          } else {
            diagnostics.push({ line: lineNo, severity: 'error', message: `.ascii expects a quoted string literal.` });
          }
        } else if (kw === '.asciz' || kw === '.string') {
          if ((rest.startsWith('"') && rest.endsWith('"') && rest.length >= 2) || (rest.startsWith("'") && rest.endsWith("'") && rest.length >= 2)) {
            dataBytesArr.push(...decodeEscapedString(rest.slice(1, -1)), 0);
          } else {
            diagnostics.push({ line: lineNo, severity: 'error', message: `${kw} expects a quoted string literal.` });
          }
        } else if (kw === '.space' || kw === '.skip') {
          const val = evalSimpleExpr(rest, symbols);
          if (val === null || val < 0n) {
            diagnostics.push({ line: lineNo, severity: 'error', message: `Invalid ${kw} count: "${rest}".` });
          } else {
            for (let k = 0; k < Math.min(Number(val), 65536); k++) dataBytesArr.push(0);
          }
        }
      } else {
        diagnostics.push({ line: lineNo, severity: 'error', message: `Invalid data directive: "${line}".` });
      }
      continue;
    }

    if (currentSection === 'bss') {
      if (label) {
        if (definedLabels.has(label)) {
          diagnostics.push({ line: lineNo, severity: 'error', message: `Duplicate label "${label}".` });
        } else {
          definedLabels.add(label);
        }
        symbols.set(label, BSS_BASE + BigInt(bssOffset));
      }
      if (!line) continue;
      const bMatch = line.match(/^(resb|resw|resd|resq|\.skip|\.space|\.zero)\s+(.+)$/i);
      if (bMatch) {
        const kw = bMatch[1].toLowerCase();
        const val = evalSimpleExpr(bMatch[2], symbols);
        if (val === null || val < 0n) {
          diagnostics.push({ line: lineNo, severity: 'error', message: `Invalid ${kw} size: "${bMatch[2]}".` });
        } else {
          const mult = kw === 'resw' ? 2 : kw === 'resd' ? 4 : kw === 'resq' ? 8 : 1;
          bssOffset += Math.max(0, Math.min(Number(val) * mult, 65536));
        }
      } else {
        diagnostics.push({ line: lineNo, severity: 'error', message: `Invalid .bss directive: "${line}".` });
      }
      continue;
    }

    // Text section
    parsedLines.push({ lineNo, section: 'text', label, content: line });
  }

  // Pass 2: Assign exact addresses to text labels & instructions
  const textBase = orgBase ?? TEXT_BASE;
  const instructions: AssembledInstruction[] = [];
  const textBytesArr: number[] = [];
  let pc = textBase;
  lastGlobalLabel = '';

  // First record label addresses using real instruction encodings
  const pendingInstructions: {
    lineNo: number;
    label?: string;
    repPrefix?: 'rep' | 'repe' | 'repz' | 'repne' | 'repnz';
    mnemonic: string;
    operandsRaw: string;
    operands: Operand[];
    bytes: Uint8Array;
    encoding: EncodingBreakdown;
    estCycles: number;
    scope: string;
  }[] = [];

  for (const pl of parsedLines) {
    if (pl.label) {
      if (!pl.label.includes('.') && !pl.label.startsWith('.')) {
        lastGlobalLabel = pl.label;
      } else if (pl.label.includes('.')) {
        lastGlobalLabel = pl.label.split('.')[0];
      }
      if (definedLabels.has(pl.label)) {
        diagnostics.push({ line: pl.lineNo, severity: 'error', message: `Duplicate label "${pl.label}".` });
      } else {
        definedLabels.add(pl.label);
      }
      symbols.set(pl.label, pc);
    }
    if (!pl.content) continue;

    let stmt = pl.content;
    let repPrefix: 'rep' | 'repe' | 'repz' | 'repne' | 'repnz' | undefined;
    const repMatch = stmt.match(/^(rep|repe|repz|repne|repnz)\s+(.+)$/i);
    if (repMatch) {
      repPrefix = repMatch[1].toLowerCase() as 'rep' | 'repe' | 'repz' | 'repne' | 'repnz';
      stmt = repMatch[2].trim();
    }

    const parts = stmt.match(/^([a-zA-Z0-9_]+)(?:\s+(.*))?$/);
    if (!parts) {
      diagnostics.push({ line: pl.lineNo, severity: 'error', message: `Syntax error: "${pl.content}"` });
      continue;
    }

    let mnemonic = parts[1].toLowerCase();
    const operandsRaw = (parts[2] ?? '').trim();
    const { ops: rawOps, hasEmpty } = splitOperandsStrict(operandsRaw);
    if (hasEmpty) {
      diagnostics.push({
        line: pl.lineNo,
        severity: 'error',
        message: `Empty operand in "${pl.content}" (check for trailing or extra commas).`,
      });
      continue;
    }

    let operandsValid = true;
    for (const rop of rawOps) {
      if (!validateOperandSyntax(rop, dialect, pl.lineNo, diagnostics)) {
        operandsValid = false;
      }
    }
    if (!operandsValid) continue;

    let operands: Operand[] = [];
    if (dialect === 'gas-att') {
      operands = rawOps.map((op) => parseAttOperand(op, symbols)).reverse();
      const norm = normalizeAttMnemonic(mnemonic, operands);
      mnemonic = norm.mnemonic;
    } else {
      operands = rawOps.map((op) => parseIntelOperand(op, symbols));
    }

    if (!validateInstructionSemantics(mnemonic, operands, repPrefix, pl.lineNo, diagnostics)) {
      continue;
    }

    const encoded = encodeInstruction(mnemonic, operands, repPrefix, cpuMode);
    pendingInstructions.push({
      lineNo: pl.lineNo,
      label: pl.label,
      repPrefix,
      mnemonic,
      operandsRaw,
      operands,
      bytes: encoded.bytes,
      encoding: encoded.encoding,
      estCycles: encoded.estCycles,
      scope: lastGlobalLabel,
    });
    pc += BigInt(encoded.bytes.length);
  }

  // Pass 3: Resolve scoped local labels (e.g., ".loop" -> "_start.loop") & constants
  for (const p of pendingInstructions) {
    const resolvedOps = p.operands.map((op) => {
      if (op.kind === 'label' && op.label) {
        let target = op.label;
        if (target.startsWith('.') && p.scope && symbols.has(`${p.scope}${target}`)) {
          target = `${p.scope}${target}`;
        }
        if (constSymbols.has(target) && symbols.has(target)) {
          return { kind: 'imm' as const, imm: symbols.get(target)!, size: op.size };
        }
        // Evaluate arithmetic expressions like "len + 1"
        if (/[+\-*]/.test(target)) {
          const val = evalSimpleExpr(target, symbols);
          if (val !== null) {
            return { kind: 'imm' as const, imm: val, size: op.size };
          }
          diagnostics.push({
            line: p.lineNo,
            severity: 'error',
            message: `Undefined symbol or invalid expression "${op.label}".`,
          });
          return { ...op, label: target };
        }
        if (!symbols.has(target)) {
          diagnostics.push({
            line: p.lineNo,
            severity: 'error',
            message: `Undefined symbol "${op.label}". Define it as a label or constant with "equ".`,
          });
        }
        return { ...op, label: target };
      }
      if (op.kind === 'mem' && op.memLabel) {
        let lbl = op.memLabel;
        if (lbl.startsWith('.') && p.scope && symbols.has(`${p.scope}${lbl}`)) {
          lbl = `${p.scope}${lbl}`;
        }
        // Handle expressions like "text + len - 1" inside [rel ...]
        if (lbl.includes('+') || lbl.includes('-') || lbl.includes('*')) {
          const val = evalSimpleExpr(lbl, symbols);
          if (val !== null) {
            return { ...op, memLabel: undefined, disp: (op.disp ?? 0n) + val };
          }
        }
        if (symbols.has(lbl)) {
          return { ...op, memLabel: lbl };
        }
        diagnostics.push({
          line: p.lineNo,
          severity: 'error',
          message: `Undefined memory symbol "${op.memLabel}".`,
        });
      }
      return op;
    });

    const address = textBase + BigInt(textBytesArr.length);
    for (const b of p.bytes) textBytesArr.push(b);

    instructions.push({
      address,
      bytes: p.bytes,
      mnemonic: p.mnemonic,
      repPrefix: p.repPrefix,
      operandsRaw: p.operandsRaw,
      operands: resolvedOps,
      sourceLine: p.lineNo,
      label: p.label,
      encoding: p.encoding,
      estCycles: p.estCycles,
    });
  }

  if (hasExplicitEntry && !symbols.has(globalEntry)) {
    diagnostics.push({
      line: 1,
      severity: 'error',
      message: `Entry point "${globalEntry}" is declared global/entry but never defined.`,
    });
  }

  const entryPoint = symbols.get(globalEntry) ?? symbols.get('_start') ?? symbols.get('main') ?? textBase;

  if (instructions.length === 0 && diagnostics.filter((d) => d.severity === 'error').length === 0) {
    diagnostics.push({
      line: 1,
      severity: 'warning',
      message: 'No executable instructions found in .text section.',
    });
  }

  const program: CompiledProgram = {
    dialect,
    cpuMode,
    entryPoint,
    textBase,
    dataBase: orgBase !== null && orgBase < 0x10000n ? orgBase + 0x0400n : DATA_BASE,
    bssBase: BSS_BASE,
    textBytes: new Uint8Array(textBytesArr),
    dataBytes: new Uint8Array(dataBytesArr),
    bssSize: bssOffset,
    instructions,
    symbols,
    diagnostics,
    ok: diagnostics.every((d) => d.severity !== 'error'),
    expandedSource: pre.expandedText,
    macroStats: { macros: pre.macroCount, repExpansions: pre.repExpansions },
  };

  if (program.ok && cpuMode === 'x86-64') {
    program.elfBytes = buildElf64Binary(program);
  }

  return program;
}
