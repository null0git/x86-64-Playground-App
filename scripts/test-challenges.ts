/**
 * Verifies every challenge starter code assembles cleanly without syntax errors,
 * and confirms key solutions grade as PASS.
 */
import { assembleProgram } from '../src/engine/assembler';
import { CHALLENGES, gradeChallenge } from '../src/engine/challenges';

console.log(`Total challenges: ${CHALLENGES.length}`);
if (CHALLENGES.length <= 50) {
  throw new Error(`Expected >50 challenges, got ${CHALLENGES.length}`);
}

let bad = 0;
for (const c of CHALLENGES) {
  const prog = assembleProgram(c.starterCode, 'nasm');
  const errs = prog.diagnostics.filter((d) => d.severity === 'error');
  if (errs.length > 0) {
    console.error(`STARTER FAIL ${c.id}: ${errs.map((e) => `L${e.line}: ${e.message}`).join('; ')}`);
    bad++;
  }
}

// Spot-check real grading on representative challenges across all categories
const spotChecks: { id: string; code: string }[] = [
  { id: 'hw-gpio-out', code: 'section .text\nglobal _start\n_start:\n  mov byte [0x520140], 0xFF\n  mov byte [0x520141], 0x5A\n  xor rdi, rdi\n  mov rax, 60\n  syscall' },
  { id: 'hw-sd-write', code: 'section .text\nglobal _start\n_start:\n  mov byte [0x520200], 2\n  mov byte [0x520800], 65\n  mov byte [0x520201], 2\n  xor rdi, rdi\n  mov rax, 60\n  syscall' },
  { id: 'hw-eth-loop', code: 'section .text\nglobal _start\n_start:\n  mov dword [0x520A00], 0x12345678\n  mov byte [0x520228], 4\n  mov byte [0x52022A], 1\n  xor rdi, rdi\n  mov rax, 60\n  syscall' },
  { id: 'algo-popcnt', code: 'section .text\nglobal _start\n_start:\n  mov rax, 0xB7\n  xor rdi, rdi\n.l:\n  test rax, rax\n  jz .d\n  mov rbx, rax\n  and rbx, 1\n  add rdi, rbx\n  shr rax, 1\n  jmp .l\n.d:\n  mov rax, 60\n  syscall' },
];

for (const sc of spotChecks) {
  const ch = CHALLENGES.find((c) => c.id === sc.id)!;
  const res = gradeChallenge(ch, sc.code);
  if (!res.passed) {
    console.error(`GRADE FAIL ${sc.id}:`, res.details, res.error);
    bad++;
  } else {
    console.log(`GRADE PASS ${sc.id}`);
  }
}

console.log(`Challenge check complete: ${CHALLENGES.length} challenges, ${bad} failures.`);
if (bad > 0) process.exit(1);
