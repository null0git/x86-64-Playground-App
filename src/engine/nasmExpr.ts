/**
 * AST-based NASM Expression Parser & Evaluator.
 *
 * Strictly separates:
 *  1. Compile-time constant expression evaluation (`evalConstExpr` / `evalAstConst`)
 *  2. Runtime effective-address decomposition (`parseMemAddressAst`)
 *
 * Zero `eval()`, zero naive string splitting. Supports full operator precedence,
 * parentheses, arithmetic (+ - * / %), bitwise (& | ^ ~), shifts (<< >>),
 * NASM numeric & char literals, local labels (`.foo`), `$`, `$$`, `rel`, and
 * linear combination checking for x86-64 SIB memory addressing.
 */

export type ExprBinaryOp = '+' | '-' | '*' | '/' | '%' | '&' | '|' | '^' | '<<' | '>>';
export type ExprUnaryOp = '+' | '-' | '~';

export type ExprNode =
  | { kind: 'num'; value: bigint; raw: string; pos: number }
  | { kind: 'sym'; name: string; pos: number }
  | { kind: 'dollar'; pos: number }       // $ (current assembly address)
  | { kind: 'sectionBase'; pos: number }  // $$ (current section base address)
  | { kind: 'unary'; op: ExprUnaryOp; operand: ExprNode; pos: number }
  | { kind: 'binary'; op: ExprBinaryOp; left: ExprNode; right: ExprNode; pos: number };

export interface Token {
  kind: 'num' | 'ident' | 'op' | 'lparen' | 'rparen' | 'dollar' | 'sectionBase' | 'eof';
  raw: string;
  value?: bigint;
  pos: number;
}

export interface EvalContext {
  /** Current assembly address for `$` */
  dollar?: bigint;
  /** Current section base address for `$$` */
  sectionBase?: bigint;
  /** Current global label scope for resolving local labels like `.loop` -> `main.loop` */
  scope?: string;
  /** Set of register names (lowercase). When provided, compile-time eval rejects registers. */
  registers?: Set<string>;
  /** Allow unresolved symbols to be reported cleanly rather than throwing */
  allowUnresolved?: boolean;
}

export interface ConstEvalResult {
  ok: boolean;
  value: bigint | null;
  ast: ExprNode | null;
  usedSymbols: string[];
  unresolvedSymbols: string[];
  error?: string;
}

export interface MemAddressResult {
  ok: boolean;
  base?: string;
  index?: string;
  scale: 1 | 2 | 4 | 8;
  disp: bigint;
  memLabel?: string;
  ripRelative: boolean;
  /** Preserved when a label's final address is not yet resolved at pass 2 */
  pendingLabelExpr?: string;
  ast: ExprNode | null;
  error?: string;
}

export const X86_REGISTERS: ReadonlySet<string> = new Set([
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

function decodeCharEscape(str: string, idx: number): { code: number; next: number } {
  const ch = str[idx];
  if (ch !== '\\' || idx + 1 >= str.length) {
    return { code: ch.charCodeAt(0), next: idx + 1 };
  }
  const nxt = str[idx + 1];
  switch (nxt) {
    case 'n': return { code: 10, next: idx + 2 };
    case 'r': return { code: 13, next: idx + 2 };
    case 't': return { code: 9, next: idx + 2 };
    case '0': return { code: 0, next: idx + 2 };
    case '\\': return { code: 92, next: idx + 2 };
    case "'": return { code: 39, next: idx + 2 };
    case '"': return { code: 34, next: idx + 2 };
    case 'x': {
      const hex = str.slice(idx + 2, idx + 4);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        return { code: parseInt(hex, 16), next: idx + 4 };
      }
      return { code: nxt.charCodeAt(0), next: idx + 2 };
    }
    default:
      return { code: nxt.charCodeAt(0), next: idx + 2 };
  }
}

/**
 * Parses a standalone NASM integer or character literal (supports `_` separators).
 * Examples: `42`, `0x2a`, `2Ah`, `$02a`, `0b1010`, `1010b`, `0o52`, `52o`, `'A'`, `'AB'`.
 */
export function parseNasmLiteral(raw: string): bigint | null {
  const t = raw.trim();
  if (!t) return null;

  // Negative sign allowed for standalone helper usage
  if (t.startsWith('-') && t.length > 1 && !/^-[\s]/.test(t)) {
    const inner = parseNasmLiteral(t.slice(1));
    return inner !== null ? -inner : null;
  }

  // Char literal: 'A', 'AB', '\n', '\x41'
  if (t.length >= 3 && ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"')))) {
    const inner = t.slice(1, -1);
    let i = 0;
    let val = 0n;
    let shift = 0n;
    let count = 0;
    while (i < inner.length) {
      const dec = decodeCharEscape(inner, i);
      val |= BigInt(dec.code & 0xff) << shift;
      shift += 8n;
      i = dec.next;
      count++;
    }
    if (count === 0 || count > 8) return null;
    return val;
  }

  const clean = t.replace(/_/g, '');
  if (/^0[xX][0-9a-fA-F]+$/.test(clean)) return BigInt(clean);
  if (/^\$[0-9][0-9a-fA-F]*$/.test(clean)) return BigInt('0x' + clean.slice(1));
  if (/^0[bB][01]+$/.test(clean)) return BigInt(clean);
  if (/^0[oO][0-7]+$/.test(clean)) return BigInt(clean);
  if (/^[0-9][0-9a-fA-F]*[hH]$/.test(clean)) return BigInt('0x' + clean.slice(0, -1));
  if (/^[01]+[bB]$/.test(clean)) return BigInt('0b' + clean.slice(0, -1));
  if (/^[0-7]+[oOqQ]$/.test(clean)) return BigInt('0o' + clean.slice(0, -1));
  if (/^[0-9]+$/.test(clean)) return BigInt(clean);
  return null;
}

/**
 * Tokenizes a NASM expression string. Throws a descriptive Error on invalid characters/literals.
 */
export function tokenizeNasmExpr(input: string): { tokens: Token[]; error?: string } {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    // Two-character shift operators
    const two = input.slice(i, i + 2);
    if (two === '<<' || two === '>>') {
      tokens.push({ kind: 'op', raw: two, pos: i });
      i += 2;
      continue;
    }
    if (two === '$$') {
      tokens.push({ kind: 'sectionBase', raw: '$$', pos: i });
      i += 2;
      continue;
    }

    // Single-character parens & operators
    if (ch === '(') {
      tokens.push({ kind: 'lparen', raw: ch, pos: i++ });
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', raw: ch, pos: i++ });
      continue;
    }
    if ('+-*/%&|^~'.includes(ch)) {
      tokens.push({ kind: 'op', raw: ch, pos: i++ });
      continue;
    }

    // Character literal ('A', '\n', 'AB')
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i++;
      while (i < n) {
        if (input[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (input[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      const raw = input.slice(start, i);
      if (raw.length < 2 || !raw.endsWith(quote)) {
        return { tokens, error: `Unterminated character literal ${raw} at column ${start + 1}.` };
      }
      const val = parseNasmLiteral(raw);
      if (val === null) {
        return { tokens, error: `Invalid character literal ${raw} at column ${start + 1}.` };
      }
      tokens.push({ kind: 'num', raw, value: val, pos: start });
      continue;
    }

    // $ (current address) or $0ff (NASM hex literal)
    if (ch === '$') {
      const start = i;
      if (i + 1 < n && /[0-9]/.test(input[i + 1])) {
        let j = i + 1;
        while (j < n && /[0-9a-fA-F_]/.test(input[j])) j++;
        const raw = input.slice(start, j);
        const val = parseNasmLiteral(raw);
        if (val === null) {
          return { tokens, error: `Invalid hex literal "${raw}" at column ${start + 1}.` };
        }
        tokens.push({ kind: 'num', raw, value: val, pos: start });
        i = j;
        continue;
      }
      tokens.push({ kind: 'dollar', raw: '$', pos: start });
      i++;
      continue;
    }

    // Numeric literal (0x..., 0b..., 0o..., 123, 0FFh, 1010b, 77o)
    if (/[0-9]/.test(ch)) {
      const start = i;
      let j = i;
      while (j < n && /[0-9a-fA-FxXbBoOqQhH_]/.test(input[j])) j++;
      const raw = input.slice(start, j);
      const val = parseNasmLiteral(raw);
      if (val === null) {
        return { tokens, error: `Invalid numeric literal "${raw}" at column ${start + 1}.` };
      }
      tokens.push({ kind: 'num', raw, value: val, pos: start });
      i = j;
      continue;
    }

    // Identifier / symbol / local label (.loop, ..@m1_lbl, array_1)
    if (/[._@a-zA-Z]/.test(ch)) {
      const start = i;
      let j = i;
      while (j < n && /[._@a-zA-Z0-9]/.test(input[j])) j++;
      const raw = input.slice(start, j);
      tokens.push({ kind: 'ident', raw, pos: start });
      i = j;
      continue;
    }

    return { tokens, error: `Unexpected character "${ch}" at column ${i + 1} in expression "${input}".` };
  }

  tokens.push({ kind: 'eof', raw: '', pos: n });
  return { tokens };
}

/**
 * Recursive-descent AST parser honoring NASM operator precedence:
 *   |  <  ^  <  &  <  << >>  <  + -  <  * / %  <  unary(+ - ~)  <  primary
 */
export function parseNasmExprAst(input: string): { ast: ExprNode | null; error?: string } {
  const trimmed = input.trim();
  if (!trimmed) return { ast: null, error: 'Empty expression.' };

  const lex = tokenizeNasmExpr(trimmed);
  if (lex.error) return { ast: null, error: lex.error };

  const tokens = lex.tokens;
  let pos = 0;

  const peek = (): Token => tokens[pos] ?? tokens[tokens.length - 1];
  const consume = (): Token => tokens[pos++];

  const parseBinary = (
    ops: readonly ExprBinaryOp[],
    nextLevel: () => ExprNode | null,
  ): ExprNode | null => {
    let left = nextLevel();
    if (!left) return null;
    while (peek().kind === 'op' && ops.includes(peek().raw as ExprBinaryOp)) {
      const opTok = consume();
      const right = nextLevel();
      if (!right) return null;
      left = {
        kind: 'binary',
        op: opTok.raw as ExprBinaryOp,
        left,
        right,
        pos: opTok.pos,
      };
    }
    return left;
  };

  let parseError: string | undefined;

  const parsePrimary = (): ExprNode | null => {
    const tok = peek();
    if (tok.kind === 'num') {
      consume();
      return { kind: 'num', value: tok.value!, raw: tok.raw, pos: tok.pos };
    }
    if (tok.kind === 'dollar') {
      consume();
      return { kind: 'dollar', pos: tok.pos };
    }
    if (tok.kind === 'sectionBase') {
      consume();
      return { kind: 'sectionBase', pos: tok.pos };
    }
    if (tok.kind === 'ident') {
      consume();
      return { kind: 'sym', name: tok.raw, pos: tok.pos };
    }
    if (tok.kind === 'lparen') {
      consume();
      const inner = parseBitOr();
      if (!inner) return null;
      if (peek().kind !== 'rparen') {
        parseError = `Missing closing ")" in expression "${trimmed}".`;
        return null;
      }
      consume();
      return inner;
    }
    if (tok.kind === 'eof') {
      parseError = `Unexpected end of expression "${trimmed}".`;
    } else {
      parseError = `Unexpected token "${tok.raw}" in expression "${trimmed}".`;
    }
    return null;
  };

  const parseUnary = (): ExprNode | null => {
    const tok = peek();
    if (tok.kind === 'op' && (tok.raw === '+' || tok.raw === '-' || tok.raw === '~')) {
      consume();
      const operand = parseUnary();
      if (!operand) return null;
      return { kind: 'unary', op: tok.raw, operand, pos: tok.pos };
    }
    return parsePrimary();
  };

  const parseMul = () => parseBinary(['*', '/', '%'], parseUnary);
  const parseAdd = () => parseBinary(['+', '-'], parseMul);
  const parseShift = () => parseBinary(['<<', '>>'], parseAdd);
  const parseBitAnd = () => parseBinary(['&'], parseShift);
  const parseBitXor = () => parseBinary(['^'], parseBitAnd);
  const parseBitOr = () => parseBinary(['|'], parseBitXor);

  const ast = parseBitOr();
  if (!ast) return { ast: null, error: parseError ?? `Invalid expression "${trimmed}".` };
  if (peek().kind !== 'eof') {
    return { ast: null, error: `Unexpected trailing token "${peek().raw}" in expression "${trimmed}".` };
  }
  return { ast };
}

function resolveSymbolName(name: string, symbols: Map<string, bigint>, scope?: string): { resolved: string; value?: bigint } {
  if (name.startsWith('.') && !name.startsWith('..@') && scope) {
    const scoped = `${scope}${name}`;
    if (symbols.has(scoped)) return { resolved: scoped, value: symbols.get(scoped)! };
  }
  if (symbols.has(name)) return { resolved: name, value: symbols.get(name)! };
  return { resolved: name };
}

/**
 * Compile-time constant evaluation of a parsed AST.
 * Strictly forbids registers and reports division/modulo by zero and unresolved symbols.
 */
export function evalAstConst(
  ast: ExprNode,
  symbols: Map<string, bigint>,
  ctx: EvalContext = {},
): Omit<ConstEvalResult, 'ast'> {
  const usedSymbols: string[] = [];
  const unresolvedSymbols: string[] = [];
  const regs = ctx.registers ?? X86_REGISTERS;

  const evalNode = (node: ExprNode): { val: bigint | null; err?: string } => {
    switch (node.kind) {
      case 'num':
        return { val: node.value };
      case 'dollar':
        if (ctx.dollar === undefined) {
          return { val: null, err: 'Current address "$" is not available in this context.' };
        }
        return { val: ctx.dollar };
      case 'sectionBase':
        if (ctx.sectionBase === undefined) {
          return { val: null, err: 'Section base "$$" is not available in this context.' };
        }
        return { val: ctx.sectionBase };
      case 'sym': {
        if (regs.has(node.name.toLowerCase())) {
          return { val: null, err: `Register "${node.name}" cannot be used in a compile-time constant expression.` };
        }
        const { resolved, value } = resolveSymbolName(node.name, symbols, ctx.scope);
        if (value !== undefined) {
          usedSymbols.push(resolved);
          return { val: value };
        }
        unresolvedSymbols.push(node.name);
        return { val: null, err: `Undefined symbol "${node.name}".` };
      }
      case 'unary': {
        const inner = evalNode(node.operand);
        if (inner.val === null) return inner;
        if (node.op === '+') return { val: inner.val };
        if (node.op === '-') return { val: -inner.val };
        return { val: ~inner.val };
      }
      case 'binary': {
        const l = evalNode(node.left);
        if (l.val === null) return l;
        const r = evalNode(node.right);
        if (r.val === null) return r;
        switch (node.op) {
          case '+': return { val: l.val + r.val };
          case '-': return { val: l.val - r.val };
          case '*': return { val: l.val * r.val };
          case '/':
            if (r.val === 0n) return { val: null, err: 'Division by zero in constant expression.' };
            return { val: l.val / r.val };
          case '%':
            if (r.val === 0n) return { val: null, err: 'Modulo by zero in constant expression.' };
            return { val: l.val % r.val };
          case '&': return { val: l.val & r.val };
          case '|': return { val: l.val | r.val };
          case '^': return { val: l.val ^ r.val };
          case '<<':
            if (r.val < 0n || r.val > 64n) return { val: null, err: `Invalid shift count ${r.val.toString()}.` };
            return { val: l.val << r.val };
          case '>>':
            if (r.val < 0n || r.val > 64n) return { val: null, err: `Invalid shift count ${r.val.toString()}.` };
            return { val: l.val >> r.val };
        }
      }
    }
  };

  const res = evalNode(ast);
  if (res.val === null) {
    return {
      ok: false,
      value: null,
      usedSymbols,
      unresolvedSymbols,
      error: res.err,
    };
  }
  return {
    ok: true,
    value: res.val,
    usedSymbols,
    unresolvedSymbols,
  };
}

/**
 * Convenience: parses and evaluates a compile-time constant expression string.
 */
export function evalConstExpr(
  expr: string,
  symbols: Map<string, bigint>,
  ctx: EvalContext = {},
): ConstEvalResult {
  const parsed = parseNasmExprAst(expr);
  if (!parsed.ast) {
    return {
      ok: false,
      value: null,
      ast: null,
      usedSymbols: [],
      unresolvedSymbols: [],
      error: parsed.error,
    };
  }
  const ev = evalAstConst(parsed.ast, symbols, ctx);
  return { ...ev, ast: parsed.ast };
}

/**
 * Linear combination produced while decomposing a runtime x86-64 memory operand AST:
 *   constant + sum(scale * register) + sum(coeff * unresolvedSymbol)
 */
interface LinearForm {
  constant: bigint;
  regs: Map<string, bigint>;
  syms: Map<string, bigint>;
  hasRip: boolean;
}

function emptyLinear(constant = 0n): LinearForm {
  return { constant, regs: new Map(), syms: new Map(), hasRip: false };
}

function isPureConstant(lf: LinearForm): boolean {
  return lf.regs.size === 0 && lf.syms.size === 0 && !lf.hasRip;
}

function scaleLinear(lf: LinearForm, factor: bigint): LinearForm {
  const out = emptyLinear(lf.constant * factor);
  if (factor === 0n) return out;
  lf.regs.forEach((v, k) => {
    const nv = v * factor;
    if (nv !== 0n) out.regs.set(k, nv);
  });
  lf.syms.forEach((v, k) => {
    const nv = v * factor;
    if (nv !== 0n) out.syms.set(k, nv);
  });
  out.hasRip = lf.hasRip;
  return out;
}

function addLinear(a: LinearForm, b: LinearForm, sign: 1n | -1n): LinearForm {
  const out = emptyLinear(a.constant + sign * b.constant);
  out.hasRip = a.hasRip || b.hasRip;
  a.regs.forEach((v, k) => out.regs.set(k, v));
  b.regs.forEach((v, k) => {
    const nv = (out.regs.get(k) ?? 0n) + sign * v;
    if (nv === 0n) out.regs.delete(k);
    else out.regs.set(k, nv);
  });
  a.syms.forEach((v, k) => out.syms.set(k, v));
  b.syms.forEach((v, k) => {
    const nv = (out.syms.get(k) ?? 0n) + sign * v;
    if (nv === 0n) out.syms.delete(k);
    else out.syms.set(k, nv);
  });
  return out;
}

/**
 * Runtime effective-address AST decomposition for Intel/NASM memory operands `[...]`.
 * Handles:
 *  - `[rbx + 8]`, `[rbx - 8]`, `[rbx + rcx*4 + 16]`, `[4*rcx + rbx + (2+2)*4]`
 *  - `[array + 8]`, `[array + rbx*8 + 16]`
 *  - `[rel msg]`, `[rel msg + 4]`, `[rip + msg]`
 *  - Compile-time subexpressions inside parens (`[(1 << 3) + rbx]`, `[rbx + (STRIDE * 2)]`)
 *
 * Strictly rejects illegal hardware addressing modes (e.g., `rax * rbx`, invalid scales,
 * bitwise ops on registers, >2 registers, negative index scale, `rip` + another register).
 */
export function parseMemAddressAst(
  bracketedOrInner: string,
  symbols: Map<string, bigint>,
  ctx: EvalContext = {},
): MemAddressResult {
  const regsSet = ctx.registers ?? X86_REGISTERS;
  let inner = bracketedOrInner.trim();
  if (inner.startsWith('[') && inner.endsWith(']')) {
    inner = inner.slice(1, -1).trim();
  }

  let ripRelative = false;
  if (/^rel\s+/i.test(inner)) {
    ripRelative = true;
    inner = inner.replace(/^rel\s+/i, '').trim();
  }

  if (!inner) {
    return { ok: false, scale: 1, disp: 0n, ripRelative, ast: null, error: 'Empty memory operand "[]".' };
  }

  const parsed = parseNasmExprAst(inner);
  if (!parsed.ast) {
    return { ok: false, scale: 1, disp: 0n, ripRelative, ast: null, error: parsed.error };
  }

  const toLinear = (node: ExprNode): { lf: LinearForm | null; err?: string } => {
    switch (node.kind) {
      case 'num':
        return { lf: emptyLinear(node.value) };
      case 'dollar':
        if (ctx.dollar === undefined) {
          return { lf: null, err: 'Current address "$" is not available here.' };
        }
        return { lf: emptyLinear(ctx.dollar) };
      case 'sectionBase':
        if (ctx.sectionBase === undefined) {
          return { lf: null, err: 'Section base "$$" is not available here.' };
        }
        return { lf: emptyLinear(ctx.sectionBase) };
      case 'sym': {
        const lower = node.name.toLowerCase();
        if (regsSet.has(lower)) {
          if (lower === 'rip') {
            const lf = emptyLinear(0n);
            lf.hasRip = true;
            return { lf };
          }
          const lf = emptyLinear(0n);
          lf.regs.set(lower, 1n);
          return { lf };
        }
        const { resolved, value } = resolveSymbolName(node.name, symbols, ctx.scope);
        if (value !== undefined) {
          // Known symbol address or constant: keep single label reference for RIP-rel/symbolic readability
          // while allowing arithmetic like [array + 8] or [msg + len - 1]
          const lf = emptyLinear(0n);
          lf.syms.set(resolved, 1n);
          return { lf };
        }
        if (ctx.allowUnresolved) {
          const lf = emptyLinear(0n);
          lf.syms.set(node.name, 1n);
          return { lf };
        }
        return { lf: null, err: `Undefined memory symbol "${node.name}".` };
      }
      case 'unary': {
        const innerRes = toLinear(node.operand);
        if (!innerRes.lf) return innerRes;
        if (node.op === '+') return innerRes;
        if (node.op === '-') {
          if (innerRes.lf.hasRip) {
            return { lf: null, err: 'Cannot negate RIP register in memory operand.' };
          }
          return { lf: scaleLinear(innerRes.lf, -1n) };
        }
        // ~ bitwise not requires pure compile-time constant
        if (!isPureConstant(innerRes.lf)) {
          return { lf: null, err: 'Bitwise "~" cannot be applied to registers or unresolved symbols in memory operands.' };
        }
        return { lf: emptyLinear(~innerRes.lf.constant) };
      }
      case 'binary': {
        const lRes = toLinear(node.left);
        if (!lRes.lf) return lRes;
        const rRes = toLinear(node.right);
        if (!rRes.lf) return rRes;
        const l = lRes.lf;
        const r = rRes.lf;

        if (node.op === '+' || node.op === '-') {
          return { lf: addLinear(l, r, node.op === '+' ? 1n : -1n) };
        }

        if (node.op === '*') {
          if (isPureConstant(l)) {
            return { lf: scaleLinear(r, l.constant) };
          }
          if (isPureConstant(r)) {
            return { lf: scaleLinear(l, r.constant) };
          }
          return { lf: null, err: 'Cannot multiply two registers or non-constant terms in a memory operand.' };
        }

        // All remaining operators require pure compile-time constants (except maybe symbol folding if already resolved)
        if (!isPureConstant(l) || !isPureConstant(r)) {
          const lConst = evalAstConst(node.left, symbols, ctx);
          const rConst = evalAstConst(node.right, symbols, ctx);
          if (lConst.ok && rConst.ok) {
            const combined = evalAstConst(node, symbols, ctx);
            if (combined.ok && combined.value !== null) {
              return { lf: emptyLinear(combined.value) };
            }
            return { lf: null, err: combined.error };
          }
          return { lf: null, err: `Operator "${node.op}" in memory operand requires compile-time constants.` };
        }

        const combined = evalAstConst(
          { kind: 'binary', op: node.op, left: { kind: 'num', value: l.constant, raw: '', pos: 0 }, right: { kind: 'num', value: r.constant, raw: '', pos: 0 }, pos: 0 },
          symbols,
          ctx,
        );
        if (!combined.ok || combined.value === null) {
          return { lf: null, err: combined.error };
        }
        return { lf: emptyLinear(combined.value) };
      }
    }
  };

  const linRes = toLinear(parsed.ast);
  if (!linRes.lf) {
    return { ok: false, scale: 1, disp: 0n, ripRelative, ast: parsed.ast, error: linRes.err };
  }

  const lf = linRes.lf;
  if (lf.hasRip) ripRelative = true;
  if (ripRelative && lf.regs.size > 0) {
    return {
      ok: false,
      scale: 1,
      disp: 0n,
      ripRelative: true,
      ast: parsed.ast,
      error: 'RIP-relative addressing cannot be combined with general-purpose base/index registers.',
    };
  }

  // Assign base, index, scale from register terms
  let base: string | undefined;
  let index: string | undefined;
  let scale: 1 | 2 | 4 | 8 = 1;

  for (const [reg, coeff] of lf.regs.entries()) {
    if (coeff <= 0n) {
      return {
        ok: false,
        scale: 1,
        disp: 0n,
        ripRelative,
        ast: parsed.ast,
        error: `Register "${reg}" cannot have a negative scale (${coeff.toString()}) in memory operand.`,
      };
    }
    if (coeff === 1n) {
      if (!base) {
        base = reg;
      } else if (!index) {
        index = reg;
        scale = 1;
      } else {
        return {
          ok: false,
          scale: 1,
          disp: 0n,
          ripRelative,
          ast: parsed.ast,
          error: 'x86-64 memory operand supports at most one base and one index register.',
        };
      }
    } else if (coeff === 2n || coeff === 4n || coeff === 8n) {
      if (index) {
        return {
          ok: false,
          scale: 1,
          disp: 0n,
          ripRelative,
          ast: parsed.ast,
          error: 'x86-64 memory operand supports at most one scaled index register.',
        };
      }
      index = reg;
      scale = Number(coeff) as 1 | 2 | 4 | 8;
    } else if (coeff === 3n || coeff === 5n || coeff === 9n) {
      // NASM-compatible split: [rax*3] -> [rax + rax*2], [rax*5] -> [rax + rax*4], [rax*9] -> [rax + rax*8]
      if (!base && !index) {
        base = reg;
        index = reg;
        scale = Number(coeff - 1n) as 2 | 4 | 8;
      } else {
        return {
          ok: false,
          scale: 1,
          disp: 0n,
          ripRelative,
          ast: parsed.ast,
          error: `Invalid memory index scale "*${coeff.toString()}". x86-64 only allows 1, 2, 4, or 8.`,
        };
      }
    } else {
      return {
        ok: false,
        scale: 1,
        disp: 0n,
        ripRelative,
        ast: parsed.ast,
        error: `Invalid memory index scale "*${coeff.toString()}". x86-64 only allows 1, 2, 4, or 8.`,
      };
    }
  }

  // Handle rsp as index (forbidden in x86-64 SIB encoding)
  if (index === 'rsp' || index === 'esp') {
    if (scale === 1 && base && base !== 'rsp' && base !== 'esp') {
      const tmp = base;
      base = index;
      index = tmp;
    } else if (scale !== 1) {
      return {
        ok: false,
        scale: 1,
        disp: 0n,
        ripRelative,
        ast: parsed.ast,
        error: 'RSP/ESP cannot be used as a scaled index register in x86-64.',
      };
    }
  }

  // Handle symbols: preserve a single +1 symbol as `memLabel` for RIP-rel/symbolic display,
  // and fold any extra symbols (or differences like end - start) into `disp` when known.
  let disp = lf.constant;
  let memLabel: string | undefined;
  let pending = false;

  for (const [sym, coeff] of lf.syms.entries()) {
    const known = symbols.has(sym);
    if (!memLabel && coeff === 1n && !base && !index) {
      memLabel = sym;
    } else if (!memLabel && coeff === 1n && known) {
      memLabel = sym;
    } else if (known) {
      disp += coeff * symbols.get(sym)!;
    } else if (!memLabel && coeff === 1n) {
      memLabel = sym;
      pending = true;
    } else {
      pending = true;
    }
  }

  return {
    ok: true,
    base,
    index,
    scale,
    disp,
    memLabel,
    ripRelative,
    pendingLabelExpr: pending ? inner : undefined,
    ast: parsed.ast,
  };
}
