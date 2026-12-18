import { CPUFlags, RegisterName } from './types';

export interface DebugEvalContext {
  regs: Record<RegisterName, bigint>;
  flags: CPUFlags;
  symbols?: Map<string, bigint>;
  readBytes: (addr: bigint, count: number) => Uint8Array;
}

export type EvalResult =
  | { ok: true; value: bigint }
  | { ok: false; error: string };

const SUB_REGS: Record<string, { base: RegisterName; size: 8 | 16 | 32 | 64; high?: boolean }> = {
  rax: { base: 'rax', size: 64 }, eax: { base: 'rax', size: 32 }, ax: { base: 'rax', size: 16 }, al: { base: 'rax', size: 8 }, ah: { base: 'rax', size: 8, high: true },
  rbx: { base: 'rbx', size: 64 }, ebx: { base: 'rbx', size: 32 }, bx: { base: 'rbx', size: 16 }, bl: { base: 'rbx', size: 8 }, bh: { base: 'rbx', size: 8, high: true },
  rcx: { base: 'rcx', size: 64 }, ecx: { base: 'rcx', size: 32 }, cx: { base: 'rcx', size: 16 }, cl: { base: 'rcx', size: 8 }, ch: { base: 'rcx', size: 8, high: true },
  rdx: { base: 'rdx', size: 64 }, edx: { base: 'rdx', size: 32 }, dx: { base: 'rdx', size: 16 }, dl: { base: 'rdx', size: 8 }, dh: { base: 'rdx', size: 8, high: true },
  rsi: { base: 'rsi', size: 64 }, esi: { base: 'rsi', size: 32 }, si: { base: 'rsi', size: 16 }, sil: { base: 'rsi', size: 8 },
  rdi: { base: 'rdi', size: 64 }, edi: { base: 'rdi', size: 32 }, di: { base: 'rdi', size: 16 }, dil: { base: 'rdi', size: 8 },
  rbp: { base: 'rbp', size: 64 }, ebp: { base: 'rbp', size: 32 }, bp: { base: 'rbp', size: 16 }, bpl: { base: 'rbp', size: 8 },
  rsp: { base: 'rsp', size: 64 }, esp: { base: 'rsp', size: 32 }, sp: { base: 'rsp', size: 16 }, spl: { base: 'rsp', size: 8 },
  rip: { base: 'rip', size: 64 },
  r8: { base: 'r8', size: 64 }, r8d: { base: 'r8', size: 32 }, r8w: { base: 'r8', size: 16 }, r8b: { base: 'r8', size: 8 },
  r9: { base: 'r9', size: 64 }, r9d: { base: 'r9', size: 32 }, r9w: { base: 'r9', size: 16 }, r9b: { base: 'r9', size: 8 },
  r10: { base: 'r10', size: 64 }, r10d: { base: 'r10', size: 32 }, r10w: { base: 'r10', size: 16 }, r10b: { base: 'r10', size: 8 },
  r11: { base: 'r11', size: 64 }, r11d: { base: 'r11', size: 32 }, r11w: { base: 'r11', size: 16 }, r11b: { base: 'r11', size: 8 },
  r12: { base: 'r12', size: 64 }, r12d: { base: 'r12', size: 32 }, r12w: { base: 'r12', size: 16 }, r12b: { base: 'r12', size: 8 },
  r13: { base: 'r13', size: 64 }, r13d: { base: 'r13', size: 32 }, r13w: { base: 'r13', size: 16 }, r13b: { base: 'r13', size: 8 },
  r14: { base: 'r14', size: 64 }, r14d: { base: 'r14', size: 32 }, r14w: { base: 'r14', size: 16 }, r14b: { base: 'r14', size: 8 },
  r15: { base: 'r15', size: 64 }, r15d: { base: 'r15', size: 32 }, r15w: { base: 'r15', size: 16 }, r15b: { base: 'r15', size: 8 },
};

function readTypedMem(ctx: DebugEvalContext, addr: bigint, sizeBits: number, signed: boolean): bigint {
  const byteCount = sizeBits / 8;
  const bytes = ctx.readBytes(addr, byteCount);
  let val = 0n;
  for (let i = 0; i < byteCount; i++) {
    val |= BigInt(bytes[i]) << BigInt(i * 8);
  }
  return signed ? BigInt.asIntN(sizeBits, val) : BigInt.asUintN(sizeBits, val);
}

/**
 * Safe recursive-descent evaluator for debugger watch expressions & conditional breakpoints.
 * Supports:
 * - GP registers & sub-registers ($rax, rax, eax, al, ...)
 * - Flags (cf, pf, af, zf, sf, of, df)
 * - Program symbols (msg, buf, factorial, ...)
 * - Dereferences: [rsp+8], *(u8*)buf, *(i32*)0x402000, *(u64*)rsp
 * - Operators: ||, &&, ==, !=, <, <=, >, >=, |, ^, &, <<, >>, +, -, *, /, %, unary !, ~, -
 */
export function evalDebugExpr(raw: string, ctx: DebugEvalContext): EvalResult {
  const input = raw.trim();
  if (!input) return { ok: false, error: 'Empty expression' };

  let pos = 0;
  const peek = () => input[pos] ?? '';
  const skipWs = () => {
    while (pos < input.length && /\s/.test(input[pos])) pos++;
  };
  const match = (s: string) => {
    skipWs();
    if (input.startsWith(s, pos)) {
      pos += s.length;
      return true;
    }
    return false;
  };

  const parseOr = (): bigint => {
    let left = parseAnd();
    while (match('||')) {
      const right = parseAnd();
      left = left !== 0n || right !== 0n ? 1n : 0n;
    }
    return left;
  };

  const parseAnd = (): bigint => {
    let left = parseBitOr();
    while (match('&&')) {
      const right = parseBitOr();
      left = left !== 0n && right !== 0n ? 1n : 0n;
    }
    return left;
  };

  const parseBitOr = (): bigint => {
    let left = parseBitXor();
    while (true) {
      skipWs();
      if (input[pos] === '|' && input[pos + 1] !== '|') {
        pos++;
        left |= parseBitXor();
      } else {
        break;
      }
    }
    return left;
  };

  const parseBitXor = (): bigint => {
    let left = parseBitAnd();
    while (match('^')) {
      left ^= parseBitAnd();
    }
    return left;
  };

  const parseBitAnd = (): bigint => {
    let left = parseEq();
    while (true) {
      skipWs();
      if (input[pos] === '&' && input[pos + 1] !== '&') {
        pos++;
        left &= parseEq();
      } else {
        break;
      }
    }
    return left;
  };

  const parseEq = (): bigint => {
    let left = parseRel();
    while (true) {
      if (match('==')) left = left === parseRel() ? 1n : 0n;
      else if (match('!=')) left = left !== parseRel() ? 1n : 0n;
      else break;
    }
    return left;
  };

  const parseRel = (): bigint => {
    let left = parseShift();
    while (true) {
      if (match('<=')) left = left <= parseShift() ? 1n : 0n;
      else if (match('>=')) left = left >= parseShift() ? 1n : 0n;
      else if (match('<') && input[pos] !== '<') left = left < parseShift() ? 1n : 0n;
      else if (match('>') && input[pos] !== '>') left = left > parseShift() ? 1n : 0n;
      else break;
    }
    return left;
  };

  const parseShift = (): bigint => {
    let left = parseAdd();
    while (true) {
      if (match('<<')) left <<= parseAdd() & 63n;
      else if (match('>>')) left >>= parseAdd() & 63n;
      else break;
    }
    return left;
  };

  const parseAdd = (): bigint => {
    let left = parseMul();
    while (true) {
      if (match('+')) left += parseMul();
      else if (match('-')) left -= parseMul();
      else break;
    }
    return left;
  };

  const parseMul = (): bigint => {
    let left = parseUnary();
    while (true) {
      if (match('*')) left *= parseUnary();
      else if (match('/')) {
        const rhs = parseUnary();
        if (rhs === 0n) throw new Error('Division by zero');
        left /= rhs;
      } else if (match('%')) {
        const rhs = parseUnary();
        if (rhs === 0n) throw new Error('Modulo by zero');
        left %= rhs;
      } else break;
    }
    return left;
  };

  const parseUnary = (): bigint => {
    skipWs();
    // Typed pointer cast deref: *(u32*)expr, *(i8*)expr, *(u64*)expr, etc.
    const castMatch = input.slice(pos).match(/^\*\(\s*(u|i)(8|16|32|64)\s*\*\s*\)/i);
    if (castMatch) {
      pos += castMatch[0].length;
      const signed = castMatch[1].toLowerCase() === 'i';
      const bits = parseInt(castMatch[2], 10);
      const addr = parseUnary();
      return readTypedMem(ctx, addr, bits, signed);
    }
    if (match('*')) {
      const addr = parseUnary();
      return readTypedMem(ctx, addr, 64, false);
    }
    if (match('!')) return parseUnary() === 0n ? 1n : 0n;
    if (match('~')) return ~parseUnary();
    if (match('-')) return -parseUnary();
    if (match('+')) return parseUnary();
    return parsePrimary();
  };

  const parsePrimary = (): bigint => {
    skipWs();
    if (match('(')) {
      const val = parseOr();
      if (!match(')')) throw new Error('Missing closing )');
      return val;
    }
    if (match('[')) {
      const addr = parseOr();
      if (!match(']')) throw new Error('Missing closing ]');
      return readTypedMem(ctx, addr, 64, false);
    }

    // Numeric literal: 0x..., 0b..., decimal
    if (/[0-9]/.test(peek())) {
      const start = pos;
      while (pos < input.length && /[0-9a-fA-FxXbB_]/.test(input[pos])) pos++;
      const tok = input.slice(start, pos).replace(/_/g, '');
      return BigInt(tok);
    }

    // Identifier / register / flag / symbol (optional leading $)
    if (peek() === '$') pos++;
    if (/[._a-zA-Z]/.test(peek())) {
      const start = pos;
      while (pos < input.length && /[._a-zA-Z0-9]/.test(input[pos])) pos++;
      const ident = input.slice(start, pos);
      const lower = ident.toLowerCase();

      if (lower in SUB_REGS) {
        const info = SUB_REGS[lower];
        const rawVal = ctx.regs[info.base];
        if (info.high) return (rawVal >> 8n) & 0xffn;
        const mask = info.size === 64 ? 0xffffffffffffffffn : (1n << BigInt(info.size)) - 1n;
        return rawVal & mask;
      }

      if (lower === 'cf' || lower === 'pf' || lower === 'af' || lower === 'zf' || lower === 'sf' || lower === 'of' || lower === 'df') {
        return ctx.flags[lower] ? 1n : 0n;
      }

      if (ctx.symbols?.has(ident)) {
        return ctx.symbols.get(ident)!;
      }
      if (ctx.symbols?.has(lower)) {
        return ctx.symbols.get(lower)!;
      }

      throw new Error(`Unknown symbol "${ident}"`);
    }

    throw new Error(`Unexpected token near "${input.slice(pos, pos + 12)}"`);
  };

  try {
    const value = parseOr();
    skipWs();
    if (pos < input.length) {
      return { ok: false, error: `Unexpected trailing "${input.slice(pos)}"` };
    }
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function formatWatchValue(val: bigint): { valueHex: string; valueDec: string } {
  const u64 = BigInt.asUintN(64, val);
  const s64 = BigInt.asIntN(64, val);
  const hex =
    u64 <= 0xffffffffn
      ? '0x' + u64.toString(16)
      : '0x' + u64.toString(16).padStart(16, '0');
  return { valueHex: hex, valueDec: s64.toString(10) };
}
