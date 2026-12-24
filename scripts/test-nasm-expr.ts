import assert from 'node:assert/strict';
import { evalConstExpr, parseMemAddressAst, parseNasmExprAst } from '../src/engine/nasmExpr';
import { preprocessAssembly } from '../src/engine/preprocessor';
import { assembleProgram, DATA_BASE, TEXT_BASE } from '../src/engine/assembler';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('=== NASM AST Expression Parser & Assembler Tests ===');

// 1. Operator precedence & parentheses
test('arithmetic precedence (+, -, *, /, %)', () => {
  const syms = new Map<string, bigint>();
  assert.equal(evalConstExpr('2 + 3 * 4', syms).value, 14n);
  assert.equal(evalConstExpr('(2 + 3) * 4', syms).value, 20n);
  assert.equal(evalConstExpr('20 / 3', syms).value, 6n);
  assert.equal(evalConstExpr('20 % 6', syms).value, 2n);
  assert.equal(evalConstExpr('100 - 20 - 5', syms).value, 75n);
});

test('bitwise & shift precedence (&, |, ^, ~, <<, >>)', () => {
  const syms = new Map<string, bigint>();
  assert.equal(evalConstExpr('1 << 4', syms).value, 16n);
  assert.equal(evalConstExpr('0x80 >> 3', syms).value, 16n);
  assert.equal(evalConstExpr('1 + 2 << 3', syms).value, 24n); // + binds tighter than <<
  assert.equal(evalConstExpr('0b1100 & 0b1010 | 0b0001', syms).value, 0b1001n);
  assert.equal(evalConstExpr('0xFF ^ 0x0F', syms).value, 0xF0n);
  assert.equal(evalConstExpr('~0 & 0xFF', syms).value, 0xFFn);
  assert.equal(evalConstExpr('1 | 2 ^ 3', syms).value, 1n | (2n ^ 3n)); // ^ binds tighter than |
});

test('NASM numeric & char literals (hex, bin, oct, char, _)', () => {
  const syms = new Map<string, bigint>();
  assert.equal(evalConstExpr('0x1_00', syms).value, 256n);
  assert.equal(evalConstExpr('0FFh', syms).value, 255n);
  assert.equal(evalConstExpr('$02A', syms).value, 42n);
  assert.equal(evalConstExpr('0b1010_0101', syms).value, 0xA5n);
  assert.equal(evalConstExpr('1010b', syms).value, 10n);
  assert.equal(evalConstExpr('0o755', syms).value, 493n);
  assert.equal(evalConstExpr("'A'", syms).value, 65n);
  assert.equal(evalConstExpr("'AB'", syms).value, 0x4241n); // little-endian
  assert.equal(evalConstExpr("'\\n'", syms).value, 10n);
});

test('compile-time rejects registers & div-by-zero', () => {
  const syms = new Map<string, bigint>();
  const regErr = evalConstExpr('rax + 4', syms);
  assert.equal(regErr.ok, false);
  assert.match(regErr.error ?? '', /register/i);

  const divErr = evalConstExpr('10 / (2 - 2)', syms);
  assert.equal(divErr.ok, false);
  assert.match(divErr.error ?? '', /zero/i);

  const modErr = evalConstExpr('10 % 0', syms);
  assert.equal(modErr.ok, false);
  assert.match(modErr.error ?? '', /zero/i);
});

test('AST shape verifies true recursive-descent precedence', () => {
  const { ast } = parseNasmExprAst('1 + 2 * 3');
  assert.ok(ast && ast.kind === 'binary' && ast.op === '+');
  assert.equal(ast.right.kind, 'binary');
  if (ast.right.kind === 'binary') assert.equal(ast.right.op, '*');
});

// 2. Runtime effective-address AST decomposition
test('memory addressing: [rbx + 8], [rbx - 8], [rbx + rcx*4 + 16]', () => {
  const syms = new Map<string, bigint>([['array', DATA_BASE], ['STRIDE', 8n]]);
  const m1 = parseMemAddressAst('[rbx + 8]', syms);
  assert.equal(m1.ok, true);
  assert.equal(m1.base, 'rbx');
  assert.equal(m1.disp, 8n);

  const m2 = parseMemAddressAst('[rbx - 8]', syms);
  assert.equal(m2.ok, true);
  assert.equal(m2.base, 'rbx');
  assert.equal(m2.disp, -8n);

  const m3 = parseMemAddressAst('[rbx + rcx*4 + 16]', syms);
  assert.equal(m3.ok, true);
  assert.equal(m3.base, 'rbx');
  assert.equal(m3.index, 'rcx');
  assert.equal(m3.scale, 4);
  assert.equal(m3.disp, 16n);

  const m4 = parseMemAddressAst('[rbx + (1 << 2) * rcx + (STRIDE * 2)]', syms);
  assert.equal(m4.ok, true);
  assert.equal(m4.base, 'rbx');
  assert.equal(m4.index, 'rcx');
  assert.equal(m4.scale, 4);
  assert.equal(m4.disp, 16n);
});

test('label arithmetic & RIP-relative: [array + 8], [rel array + 4]', () => {
  const syms = new Map<string, bigint>([['array', DATA_BASE]]);
  const m1 = parseMemAddressAst('[array + 8]', syms);
  assert.equal(m1.ok, true);
  assert.equal(m1.memLabel, 'array');
  assert.equal(m1.disp, 8n);
  assert.equal(m1.ripRelative, false);

  const m2 = parseMemAddressAst('[rel array + 4]', syms);
  assert.equal(m2.ok, true);
  assert.equal(m2.memLabel, 'array');
  assert.equal(m2.disp, 4n);
  assert.equal(m2.ripRelative, true);
});

test('memory addressing rejects invalid scales, reg*reg, bitwise on reg, rip+reg', () => {
  const syms = new Map<string, bigint>();
  assert.equal(parseMemAddressAst('[rbx + rcx*3]', syms).ok, false);
  assert.equal(parseMemAddressAst('[rax * rbx]', syms).ok, false);
  assert.equal(parseMemAddressAst('[rax & 0xff]', syms).ok, false);
  assert.equal(parseMemAddressAst('[rip + rbx]', syms).ok, false);
  assert.equal(parseMemAddressAst('[rbx - rcx]', syms).ok, false);
  assert.equal(parseMemAddressAst('[rax + rbx + rcx]', syms).ok, false);
  assert.equal(parseMemAddressAst('[]', syms).ok, false);
});

// 3. Preprocessor %define, %assign, %rep with bitwise & shifts
test('preprocessor supports %define, %assign, %rep with bitwise/shifts', () => {
  const src = `
%define BASE 0x10
%assign MASK (BASE << 1) | 0b0011
%rep (2 + 1)
  nop
%endrep
mov rax, MASK
`;
  const pre = preprocessAssembly(src);
  assert.equal(pre.diagnostics.filter((d) => d.severity === 'error').length, 0);
  assert.equal(pre.repExpansions, 3);
  assert.match(pre.expandedText, /mov rax, 35/);
});

// 4. Full assembler integration tests
test('assembler: equ, db/dw/dd/dq, times, local labels, forward refs, rel', () => {
  const src = `
%define SHIFT 2
section .data
  header: db 'X', '6', '4', 0
  words:  dw 0x1234, (1 << 8) | 0x05
  dwords: dd 100 / 4, 17 % 5
  qwords: dq table_end - array
  array:  times 4 dq 0x11223344
  table_end:
  msg: db "Hi", 10
  msg_len equ $ - msg
  flags equ (1 << SHIFT) | 0b10
  fwd_val equ after_label - array

section .bss
  buf: times 2 resq 4

section .text
global _start
_start:
  mov rax, flags
  mov rbx, msg_len
  lea rsi, [rel msg]
  lea rdi, [array + 8]
  mov rcx, [rbx + rcx*4 + 16]
  mov rdx, [rbx - 8]
  jmp .done
.loop:
  nop
.done:
  mov rax, .loop
  mov rdi, fwd_val
  syscall

after_label:
  nop
`;
  const prog = assembleProgram(src, 'nasm');
  const errs = prog.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 0, `Unexpected errors: ${errs.map((e) => `L${e.line}: ${e.message}`).join('; ')}`);
  assert.equal(prog.ok, true);
  assert.equal(prog.symbols.get('flags'), 6n);
  assert.equal(prog.symbols.get('msg_len'), 3n);
  assert.equal(prog.bssSize, 64); // 2 * 4 * 8
  // header(4) + words(4) + dwords(8) + qwords(8) + array(32) + msg(3) = 59 bytes
  assert.equal(prog.dataBytes.length, 59);
  // Check qwords holds forward-ref `table_end - array` == 32
  const view = new DataView(prog.dataBytes.buffer, prog.dataBytes.byteOffset, prog.dataBytes.byteLength);
  assert.equal(view.getUint16(4, true), 0x1234);
  assert.equal(view.getUint16(6, true), 0x0105);
  assert.equal(view.getUint32(8, true), 25);
  assert.equal(view.getUint32(12, true), 2);
  assert.equal(view.getBigUint64(16, true), 32n);
  // Check local label resolution & RIP-relative instruction
  const leaRel = prog.instructions.find((i) => i.mnemonic === 'lea' && i.operands[1].ripRelative);
  assert.ok(leaRel && leaRel.operands[1].memLabel === 'msg');
  const leaArr = prog.instructions.find((i) => i.mnemonic === 'lea' && i.operands[1].memLabel === 'array');
  assert.ok(leaArr && leaArr.operands[1].disp === 8n);
  const movSib = prog.instructions.find((i) => i.operands[1]?.index === 'rcx');
  assert.ok(movSib && movSib.operands[1].base === 'rbx' && movSib.operands[1].scale === 4 && movSib.operands[1].disp === 16n);
  const jmpDone = prog.instructions.find((i) => i.mnemonic === 'jmp');
  assert.ok(jmpDone && jmpDone.operands[0].label === '_start.done');
  assert.equal(prog.symbols.get('_start'), TEXT_BASE);
  // Check forward reference in equ (after_label is in .text, array is in .data)
  assert.equal(prog.symbols.get('fwd_val'), prog.symbols.get('after_label')! - prog.symbols.get('array')!);
});

test('assembler: times in .text repeats instruction', () => {
  const src = `
section .text
global _start
_start:
  times 3 nop
  ret
`;
  const prog = assembleProgram(src, 'nasm');
  assert.equal(prog.ok, true);
  assert.equal(prog.instructions.filter((i) => i.mnemonic === 'nop').length, 3);
});

test('assembler: reports diagnostic for invalid scale and negative times', () => {
  const bad1 = assembleProgram('section .text\n_start:\n  mov rax, [rbx + rcx*7]\n', 'nasm');
  assert.equal(bad1.ok, false);
  const bad2 = assembleProgram('section .data\n  x: times -1 db 0\nsection .text\n_start:\n  nop\n', 'nasm');
  assert.equal(bad2.ok, false);
});

console.log(`\n${passed} test(s) finished${process.exitCode ? ' with failures' : ' — ALL PASSED'}.`);
