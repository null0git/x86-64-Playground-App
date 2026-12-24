import { assembleProgram } from './assembler';
import { X64Emulator } from './emulator';
import { RegisterName } from './types';

export type ChallengeCategory = 'algorithms' | 'stack' | 'crackme' | 'optimization' | 'hardware';

export interface ChallengeCheck {
  label: string;
  kind:
    | 'exitCode'
    | 'stdout'
    | 'reg'
    | 'maxSteps'
    | 'maxBytes'
    | 'hwLeds'
    | 'hwLcdContains'
    | 'hwSeg16'
    | 'hwUartContains'
    | 'hwGpioOutA'
    | 'hwPwmDuty0'
    | 'hwFanPwm'
    | 'hwSdWrites'
    | 'hwEthRxLen'
    | 'hwScopeWave'
    | 'hwRgb';
  expected: string | number;
  reg?: RegisterName;
}

export interface ChallengeDef {
  id: string;
  title: string;
  category: ChallengeCategory;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  badge: string;
  description: string;
  hint: string;
  starterCode: string;
  args?: string;
  stdin?: string;
  checks: ChallengeCheck[];
}

export interface ChallengeGradeResult {
  challengeId: string;
  passed: boolean;
  details: { label: string; ok: boolean; actual: string }[];
  steps: number;
  codeBytes: number;
  error?: string;
}

export const CHALLENGES_STORAGE_KEY = 'x64_playground_challenges_v1';

const wrapExit = (body: string) => `section .text
global _start
_start:
${body}
  mov rax, 60
  syscall
`;

export const CHALLENGES: ChallengeDef[] = [
  // ── 1. Original 5 (preserved intact) ──
  {
    id: 'algo-fib10',
    title: 'Fibonacci(10) Exit Code',
    category: 'algorithms',
    difficulty: 'Easy',
    badge: 'Fib Runner',
    description: 'Compute the 10th Fibonacci number (55) and pass it as the process exit code (sys_exit, rax=60, rdi=55).',
    hint: 'Keep prev=0 in rbx and curr=1 in rax, loop 9 times updating (rbx, rax) -> (rax, rax+rbx).',
    starterCode: `section .text
global _start
_start:
  ; TODO: compute fib(10) = 55 and exit with it in rdi
  xor rax, rax
  mov rbx, 1
  mov rcx, 10
.loop:
  ; add your loop body here
  dec rcx
  jnz .loop

  mov rdi, rax
  mov rax, 60
  syscall
`,
    checks: [
      { label: 'Exit code == 55', kind: 'exitCode', expected: 55 },
      { label: 'RAX == 60 (sys_exit)', kind: 'reg', reg: 'rax', expected: 60 },
    ],
  },
  {
    id: 'stack-repair',
    title: 'Fix the Broken Stack Frame',
    category: 'stack',
    difficulty: 'Medium',
    badge: 'Frame Surgeon',
    description: 'The callee pushes rbx and r12 but forgets to restore r12 before ret, jumping to garbage! Fix the epilogue so _start exits with 42.',
    hint: 'Remember LIFO order: pop r12 BEFORE pop rbx, and make sure rsp returns to the return address.',
    starterCode: `section .text
global _start

compute:
  push rbp
  mov rbp, rsp
  push rbx
  push r12
  mov rbx, 20
  mov r12, 22
  lea rax, [rbx + r12]
  ; BUG: mismatched pops corrupt rbx & return address!
  pop rbx
  mov rsp, rbp
  pop rbp
  ret

_start:
  mov rbx, 100
  mov r12, 200
  call compute
  cmp rbx, 100
  jne .fail
  cmp r12, 200
  jne .fail
  mov rdi, rax
  mov rax, 60
  syscall
.fail:
  mov rdi, 1
  mov rax, 60
  syscall
`,
    checks: [
      { label: 'Exit code == 42', kind: 'exitCode', expected: 42 },
      { label: 'RBX preserved (100)', kind: 'reg', reg: 'rbx', expected: 100 },
      { label: 'R12 preserved (200)', kind: 'reg', reg: 'r12', expected: 200 },
    ],
  },
  {
    id: 'ctf-xor-crackme',
    title: 'Mini Crackme: XOR Vault',
    category: 'crackme',
    difficulty: 'Medium',
    badge: 'Key Breaker',
    description: 'Edit bl so it XORs cipher bytes with the right single-byte key to decode "FLAG" and print FLAG{OK}.',
    hint: 'XOR is its own inverse: 0x1C ^ \'F\' = 0x5A.',
    starterCode: `section .data
  cipher db 0x1C, 0x16, 0x1B, 0x1D
  ok_msg db "FLAG{OK}", 10
  ok_len equ $ - ok_msg
  out_buf db 0, 0, 0, 0

section .text
global _start
_start:
  mov bl, 0x00 ; TODO: find the key
  lea rsi, [rel cipher]
  lea rdi, [rel out_buf]
  mov rcx, 4
.dec:
  mov al, [rsi]
  xor al, bl
  mov [rdi], al
  inc rsi
  inc rdi
  dec rcx
  jnz .dec

  lea rdi, [rel out_buf]
  cmp byte [rdi], 'F'
  jne .bad
  cmp byte [rdi + 1], 'L'
  jne .bad
  cmp byte [rdi + 2], 'A'
  jne .bad
  cmp byte [rdi + 3], 'G'
  jne .bad

  mov rax, 1
  mov rdi, 1
  lea rsi, [rel ok_msg]
  mov rdx, ok_len
  syscall
  xor rdi, rdi
  mov rax, 60
  syscall
.bad:
  mov rdi, 1
  mov rax, 60
  syscall
`,
    checks: [
      { label: 'Exit code == 0', kind: 'exitCode', expected: 0 },
      { label: 'Stdout contains FLAG{OK}', kind: 'stdout', expected: 'FLAG{OK}' },
    ],
  },
  {
    id: 'opt-golf-sum',
    title: 'Golf & Speed: Sum 1..10',
    category: 'optimization',
    difficulty: 'Hard',
    badge: 'Cycle Golf',
    description: 'Compute 1+2+...+10 = 55 as exit code using at most 48 bytes of machine code AND at most 20 dynamic instructions.',
    hint: 'Use the closed-form formula n*(n+1)/2 or mov edi, 55.',
    starterCode: wrapExit(`  xor rax, rax
  mov rcx, 10
.sum:
  add rax, rcx
  dec rcx
  jnz .sum
  mov rdi, rax`),
    checks: [
      { label: 'Exit code == 55', kind: 'exitCode', expected: 55 },
      { label: '≤ 20 instructions executed', kind: 'maxSteps', expected: 20 },
      { label: '≤ 48 bytes of .text', kind: 'maxBytes', expected: 48 },
    ],
  },
  {
    id: 'hw-led-lcd',
    title: 'Board Bring-Up: LEDs + LCD',
    category: 'hardware',
    difficulty: 'Easy',
    badge: 'Embedded Pro',
    description: 'Light the virtual LED bar (MMIO 0x520020) with pattern 0xA5 and print "OK" to the 16×2 HD44780 LCD buffer (MMIO 0x520050).',
    hint: 'Write 0xA5 to [0x520020], then write \'O\' to [0x520050] and \'K\' to [0x520051].',
    starterCode: wrapExit(`  mov rbx, 0x520020
  mov byte [rbx], 0x00 ; TODO: 0xA5
  mov rcx, 0x520050
  mov byte [rcx], ' '  ; TODO: 'O'
  mov byte [rcx + 1], ' ' ; TODO: 'K'
  xor rdi, rdi`),
    checks: [
      { label: 'LED bar == 0xA5', kind: 'hwLeds', expected: 0xa5 },
      { label: 'LCD displays "OK"', kind: 'hwLcdContains', expected: 'OK' },
      { label: 'Exit code == 0', kind: 'exitCode', expected: 0 },
    ],
  },

  // ── 2. Algorithms & Bitwise (15 more) ──
  ...[
    { id: 'algo-fact5', title: 'Factorial(5)', diff: 'Easy' as const, badge: 'Fact 120', desc: 'Compute 5! = 120 and return it as exit code.', hint: 'Multiply 1*2*3*4*5 using mul or imul.', code: '  mov rax, 1\n  mov rcx, 5\n  ; TODO: multiply rax by rcx down to 1\n  mov rdi, rax', checks: [{ label: 'Exit code == 120', kind: 'exitCode' as const, expected: 120 }] },
    { id: 'algo-gcd', title: 'Euclid GCD(48, 18)', diff: 'Easy' as const, badge: 'Euclid', desc: 'Compute gcd(48, 18) = 6 and exit with it.', hint: 'Repeat (a, b) = (b, a mod b) until b == 0.', code: '  mov rax, 48\n  mov rbx, 18\n  ; TODO: Euclidean loop using xor rdx, rdx / div rbx\n  mov rdi, rax', checks: [{ label: 'Exit code == 6', kind: 'exitCode' as const, expected: 6 }] },
    { id: 'algo-pow2', title: 'Power of Two: 2^7', diff: 'Easy' as const, badge: 'Shifter', desc: 'Compute 2^7 = 128 using a single bit shift and exit with it.', hint: 'Start with mov rdi, 1 and shl rdi, 7.', code: '  mov rdi, 1\n  ; TODO: shift left by 7', checks: [{ label: 'Exit code == 128', kind: 'exitCode' as const, expected: 128 }] },
    { id: 'algo-popcnt', title: 'Popcount of 0xB7', diff: 'Medium' as const, badge: 'Bit Counter', desc: 'Count the number of set (1) bits in 0xB7 (answer: 6) and return it as exit code.', hint: 'Loop shifting right and adding the carry flag or masked LSB.', code: '  mov rax, 0xB7\n  xor rdi, rdi\n  ; TODO: count 1-bits into rdi', checks: [{ label: 'Exit code == 6', kind: 'exitCode' as const, expected: 6 }] },
    { id: 'algo-isprime', title: 'Prime Check (29)', diff: 'Medium' as const, badge: 'Prime Finder', desc: 'Return 1 if 29 is prime, else 0.', hint: 'Test divisors d from 2 while d*d <= 29 using div.', code: '  mov rax, 29\n  mov rdi, 0 ; TODO: set 1 if prime', checks: [{ label: 'Exit code == 1', kind: 'exitCode' as const, expected: 1 }] },
    { id: 'algo-collatz', title: 'Collatz Steps (6)', diff: 'Medium' as const, badge: '3n+1', desc: 'Count Collatz steps from n=6 to 1 (6→3→10→5→16→8→4→2→1 = 8 steps).', hint: 'If even: n >>= 1; if odd: n = 3*n + 1.', code: '  mov rax, 6\n  xor rdi, rdi\n  ; TODO: count steps until rax == 1', checks: [{ label: 'Exit code == 8', kind: 'exitCode' as const, expected: 8 }] },
    { id: 'algo-isqrt', title: 'Integer Square Root(144)', diff: 'Easy' as const, badge: 'Root 12', desc: 'Compute floor(sqrt(144)) = 12 and exit with it.', hint: 'Increment k from 0 while (k+1)*(k+1) <= 144.', code: '  mov rbx, 144\n  xor rdi, rdi\n  ; TODO: find integer sqrt', checks: [{ label: 'Exit code == 12', kind: 'exitCode' as const, expected: 12 }] },
    { id: 'algo-abs', title: 'Branchless Absolute Value', diff: 'Easy' as const, badge: 'Abs Zero', desc: 'Compute |-42| = 42 in rdi without branching.', hint: 'Use sar/cqo mask trick: xor rax, rdx; sub rax, rdx.', code: '  mov rax, -42\n  ; TODO: compute |rax|\n  mov rdi, rax', checks: [{ label: 'Exit code == 42', kind: 'exitCode' as const, expected: 42 }] },
    { id: 'algo-max3', title: 'Maximum of Three', diff: 'Easy' as const, badge: 'Triple Max', desc: 'Find max(17, 93, 54) = 93 and exit with it.', hint: 'Compare and use cmovg or conditional jumps.', code: '  mov rax, 17\n  mov rbx, 93\n  mov rcx, 54\n  ; TODO: leave max in rdi\n  mov rdi, rax', checks: [{ label: 'Exit code == 93', kind: 'exitCode' as const, expected: 93 }] },
    { id: 'algo-min-arr', title: 'Minimum in Array', diff: 'Easy' as const, badge: 'Min Scan', desc: 'Find the smallest byte in [34, 12, 88, 7, 51] = 7.', hint: 'Load first byte as min, compare remaining 4 bytes.', code: '  ; array defined below\n  xor rdi, rdi ; TODO', checks: [{ label: 'Exit code == 7', kind: 'exitCode' as const, expected: 7 }], data: '  arr db 34, 12, 88, 7, 51\n' },
    { id: 'algo-sum-arr', title: 'Sum Byte Array', diff: 'Easy' as const, badge: 'Adder', desc: 'Sum [10, 20, 30, 40, 50] = 150 and exit with it.', hint: 'Use lea rsi, [rel arr] and accumulate movzx.', code: '  lea rsi, [rel arr]\n  xor rdi, rdi\n  ; TODO: sum 5 bytes', checks: [{ label: 'Exit code == 150', kind: 'exitCode' as const, expected: 150 }], data: '  arr db 10, 20, 30, 40, 50\n' },
    { id: 'algo-parity', title: 'Even Parity Flag', diff: 'Medium' as const, badge: 'Parity Bit', desc: 'Set rdi = 1 if 0x36 has even number of 1-bits (4 bits -> even), else 0.', hint: 'Use popcount mod 2 or test al, al with jp/jnp.', code: '  mov rax, 0x36\n  xor rdi, rdi ; TODO', checks: [{ label: 'Exit code == 1', kind: 'exitCode' as const, expected: 1 }] },
    { id: 'algo-revbits', title: 'Reverse 8-bit Pattern', diff: 'Medium' as const, badge: 'Bit Mirror', desc: 'Reverse the 8 bits of 0b11010010 -> 0b01001011 (75).', hint: 'Loop 8 times: shl rbx, 1; mov rcx, rax; and rcx, 1; or rbx, rcx; shr rax, 1.', code: '  mov al, 0xD2\n  xor rbx, rbx\n  ; TODO: reverse 8 bits into bl\n  mov rdi, rbx', checks: [{ label: 'Exit code == 75', kind: 'exitCode' as const, expected: 75 }] },
    { id: 'algo-twos-comp', title: 'Two\'s Complement Negation', diff: 'Easy' as const, badge: 'Flip + 1', desc: 'Negate 0xE7 (-25 signed byte) to get +25 using NOT + INC (not NEG!).', hint: 'not al; inc al.', code: '  mov rax, 0xE7\n  ; TODO: flip bits and add 1 on al\n  movzx rdi, al', checks: [{ label: 'Exit code == 25', kind: 'exitCode' as const, expected: 25 }] },
    { id: 'algo-strlen', title: 'Null-Terminated strlen', diff: 'Easy' as const, badge: 'Len Counter', desc: 'Compute length of "ASSEMBLY" (8) without hardcoding it.', hint: 'Scan bytes from [rel msg] until byte == 0.', code: '  lea rsi, [rel msg]\n  xor rdi, rdi\n  ; TODO: count until 0 byte', checks: [{ label: 'Exit code == 8', kind: 'exitCode' as const, expected: 8 }], data: '  msg db "ASSEMBLY", 0\n' },
  ].map((c) => ({
    id: c.id,
    title: c.title,
    category: 'algorithms' as const,
    difficulty: c.diff,
    badge: c.badge,
    description: c.desc,
    hint: c.hint,
    starterCode: (c.data ? `section .data\n${c.data}\n` : '') + wrapExit(c.code),
    checks: c.checks,
  })),

  // ── 3. Stack Frames & ABI Debugging (9 more) ──
  ...[
    { id: 'stack-push-pop', title: 'Swap via Stack', diff: 'Easy' as const, badge: 'LIFO Swap', desc: 'Swap rax (11) and rbx (22) using push/pop so exit code (rdi=rax) equals 22.', hint: 'push rax; push rbx; pop rax; pop rbx.', code: '  mov rax, 11\n  mov rbx, 22\n  ; TODO: swap via stack\n  mov rdi, rax', checks: [{ label: 'Exit code == 22', kind: 'exitCode' as const, expected: 22 }, { label: 'RBX == 11', kind: 'reg' as const, reg: 'rbx' as RegisterName, expected: 11 }] },
    { id: 'stack-arg-sum', title: 'SysV ABI 4-Arg Sum', diff: 'Easy' as const, badge: 'ABI Caller', desc: 'Set rdi=10, rsi=20, rdx=30, rcx=40 and call sum4 so exit code == 100.', hint: 'First 4 SysV integer args are rdi, rsi, rdx, rcx.', code: '  mov rdi, 10\n  ; TODO: set rsi, rdx, rcx\n  call sum4\n  mov rdi, rax\n  jmp done\nsum4:\n  mov rax, rdi\n  add rax, rsi\n  add rax, rdx\n  add rax, rcx\n  ret\ndone:', checks: [{ label: 'Exit code == 100', kind: 'exitCode' as const, expected: 100 }] },
    { id: 'stack-align16', title: 'Restore RSP Balance', diff: 'Medium' as const, badge: 'Stack Guard', desc: 'Fix the unbalanced push so the program returns 77 instead of jumping to garbage.', hint: 'Pop the extra value you pushed before ret.', code: '  call helper\n  mov rdi, rax\n  jmp finish\nhelper:\n  push 999\n  mov rax, 77\n  ; BUG: missing pop!\n  ret\nfinish:', checks: [{ label: 'Exit code == 77', kind: 'exitCode' as const, expected: 77 }] },
    { id: 'stack-local-var', title: 'Stack Frame Local Slot', diff: 'Medium' as const, badge: 'Frame Alloc', desc: 'Allocate 16 bytes on stack (sub rsp, 16), store 64 at [rbp-8], load it into rdi, and tear down cleanly.', hint: 'push rbp; mov rbp, rsp; sub rsp, 16; mov qword [rbp-8], 64; mov rdi, [rbp-8]; mov rsp, rbp; pop rbp.', code: '  push rbp\n  mov rbp, rsp\n  ; TODO: store & reload 64 via [rbp-8]\n  xor rdi, rdi\n  mov rsp, rbp\n  pop rbp', checks: [{ label: 'Exit code == 64', kind: 'exitCode' as const, expected: 64 }] },
    { id: 'stack-preserve-r13', title: 'Callee-Saved R13', diff: 'Medium' as const, badge: 'R13 Keeper', desc: 'Make modify preserve r13=55 while returning rax=33.', hint: 'push r13 at start of modify, pop r13 before ret.', code: '  mov r13, 55\n  call modify\n  mov rdi, rax\n  jmp out\nmodify:\n  ; TODO: save/restore r13\n  mov r13, 999\n  mov rax, 33\n  ret\nout:', checks: [{ label: 'Exit code == 33', kind: 'exitCode' as const, expected: 33 }, { label: 'R13 == 55', kind: 'reg' as const, reg: 'r13' as RegisterName, expected: 55 }] },
    { id: 'stack-recurse-tri', title: 'Recursive Triangle(6)', diff: 'Hard' as const, badge: 'Recurse', desc: 'Fix the recursive triangle sum tri(6) = 6+5+4+3+2+1 = 21.', hint: 'Base case rdi <= 0 returns 0; else save rdi, call tri(rdi-1), add saved rdi.', code: '  mov rdi, 6\n  call tri\n  mov rdi, rax\n  jmp end_tri\ntri:\n  cmp rdi, 0\n  jg .rec\n  xor rax, rax\n  ret\n.rec:\n  ; TODO: recurse properly\n  ret\nend_tri:', checks: [{ label: 'Exit code == 21', kind: 'exitCode' as const, expected: 21 }] },
    { id: 'stack-rev-str', title: 'Reverse Bytes via Stack', diff: 'Medium' as const, badge: 'Stack Rev', desc: 'Push bytes \'C\',\'B\',\'A\' and pop them into out buffer to print "ABC".', hint: 'Push \'C\', then \'B\', then \'A\', then pop in order.', code: '  ; TODO: print ABC using stack reversal\n  xor rdi, rdi', checks: [{ label: 'Stdout contains ABC', kind: 'stdout' as const, expected: 'ABC' }] },
    { id: 'stack-callee-r14r15', title: 'Save Both R14 & R15', diff: 'Medium' as const, badge: 'Dual Save', desc: 'Preserve both r14=7 and r15=9 across call work and exit with 88.', hint: 'Push r14, push r15, then pop r15, pop r14.', code: '  mov r14, 7\n  mov r15, 9\n  call work\n  mov rdi, rax\n  jmp done2\nwork:\n  mov r14, 1\n  mov r15, 2\n  mov rax, 88\n  ret\ndone2:', checks: [{ label: 'Exit code == 88', kind: 'exitCode' as const, expected: 88 }, { label: 'R14 == 7', kind: 'reg' as const, reg: 'r14' as RegisterName, expected: 7 }, { label: 'R15 == 9', kind: 'reg' as const, reg: 'r15' as RegisterName, expected: 9 }] },
    { id: 'stack-nested-call', title: 'Nested Call Chain', diff: 'Easy' as const, badge: 'Call Chain', desc: 'Fix outer calling inner so exit code equals 30 (10*3).', hint: 'Save return address or use proper push/pop around inner call.', code: '  mov rdi, 10\n  call outer\n  mov rdi, rax\n  jmp bye\ninner:\n  imul rax, rdi, 3\n  ret\nouter:\n  ; TODO: call inner and return rax\n  xor rax, rax\n  ret\nbye:', checks: [{ label: 'Exit code == 30', kind: 'exitCode' as const, expected: 30 }] },
  ].map((c) => ({
    id: c.id,
    title: c.title,
    category: 'stack' as const,
    difficulty: c.diff,
    badge: c.badge,
    description: c.desc,
    hint: c.hint,
    starterCode: wrapExit(c.code),
    checks: c.checks,
  })),

  // ── 4. Crackmes & Reverse Engineering (10 more) ──
  ...[
    { id: 'ctf-add-key', title: 'Crackme: Caesar Shift Key', diff: 'Easy' as const, badge: 'Caesar', desc: 'Set bl to the subtraction key that decodes 0x4B,0x4E,0x58 ("HEX" shifted +3) and exits 0.', hint: '0x4B - 3 = \'H\' (0x48).', code: '  mov bl, 0 ; TODO: Caesar key\n  mov al, 0x4B\n  sub al, bl\n  cmp al, \'H\'\n  jne .fail\n  xor rdi, rdi\n  jmp .ok\n.fail:\n  mov rdi, 1\n.ok:', checks: [{ label: 'Exit code == 0', kind: 'exitCode' as const, expected: 0 }] },
    { id: 'ctf-magic-mul', title: 'Crackme: Magic Multiplier', diff: 'Easy' as const, badge: 'Mul Crack', desc: 'Find rbx such that rbx * 7 == 91.', hint: '91 / 7 = 13.', code: '  mov rbx, 0 ; TODO\n  imul rax, rbx, 7\n  cmp rax, 91\n  jne .bad\n  mov rdi, rbx\n  jmp .end\n.bad:\n  mov rdi, 1\n.end:', checks: [{ label: 'Exit code == 13', kind: 'exitCode' as const, expected: 13 }] },
    { id: 'ctf-bitmask-pin', title: 'Crackme: Bitmask PIN', diff: 'Medium' as const, badge: 'Mask Key', desc: 'Find rdi such that (rdi & 0xF0) == 0xA0 and (rdi ^ 0x05) == 0xAF.', hint: '0xAF ^ 0x05 = 0xAA.', code: '  mov rdi, 0 ; TODO\n  mov rax, rdi\n  and rax, 0xF0\n  cmp rax, 0xA0\n  jne .no\n  mov rax, rdi\n  xor rax, 0x05\n  cmp rax, 0xAF\n  jne .no\n  jmp .yes\n.no:\n  mov rdi, 1\n.yes:', checks: [{ label: 'Exit code == 170 (0xAA)', kind: 'exitCode' as const, expected: 170 }] },
    { id: 'ctf-rol-check', title: 'Crackme: Shift-Rotate Gate', diff: 'Medium' as const, badge: 'Rotator', desc: 'Find al (0..255) so shifting left by 2 (with wrap) equals 0x54.', hint: '0x15 (21) rotated left by 2 equals 0x54.', code: '  mov al, 0 ; TODO\n  movzx rdi, al\n  mov bl, al\n  shl al, 2\n  shr bl, 6\n  or al, bl\n  cmp al, 0x54\n  je .ok\n  mov rdi, 1\n.ok:', checks: [{ label: 'Exit code == 21', kind: 'exitCode' as const, expected: 21 }] },
    { id: 'ctf-not-xor', title: 'Crackme: Inverted Lock', diff: 'Easy' as const, badge: 'Inverter', desc: 'Find al such that (~al & 0xFF) == 0xC3.', hint: '0xFF ^ 0xC3 = 0x3C (60).', code: '  mov al, 0 ; TODO\n  movzx rdi, al\n  not al\n  cmp al, 0xC3\n  je .good\n  mov rdi, 1\n.good:', checks: [{ label: 'Exit code == 60', kind: 'exitCode' as const, expected: 60 }] },
    { id: 'ctf-sum-check', title: 'Crackme: Checksum Pair', diff: 'Medium' as const, badge: 'Pair Solver', desc: 'Choose rax and rbx so rax + rbx == 100 and rax - rbx == 26.', hint: 'rax = 63, rbx = 37.', code: '  mov rax, 0 ; TODO\n  mov rbx, 0 ; TODO\n  lea rcx, [rax + rbx]\n  cmp rcx, 100\n  jne .nope\n  mov rcx, rax\n  sub rcx, rbx\n  cmp rcx, 26\n  jne .nope\n  mov rdi, rax\n  jmp .fin\n.nope:\n  mov rdi, 1\n.fin:', checks: [{ label: 'Exit code == 63', kind: 'exitCode' as const, expected: 63 }] },
    { id: 'ctf-nibble-swap', title: 'Crackme: Nibble Swap', diff: 'Easy' as const, badge: 'Nibble', desc: 'Set al so swapping its high and low 4-bit nibbles gives 0xE3.', hint: '0x3E (62).', code: '  mov al, 0 ; TODO\n  movzx rdi, al\n  mov bl, al\n  shl al, 4\n  shr bl, 4\n  or al, bl\n  cmp al, 0xE3\n  je .ok\n  mov rdi, 1\n.ok:', checks: [{ label: 'Exit code == 62', kind: 'exitCode' as const, expected: 62 }] },
    { id: 'ctf-mod-key', title: 'Crackme: Modulo Gate', diff: 'Medium' as const, badge: 'Mod Lock', desc: 'Set rdi in [10..20] so rdi % 7 == 5.', hint: '12 or 19.', code: '  mov rdi, 0 ; TODO\n  cmp rdi, 10\n  jl .fail\n  cmp rdi, 20\n  jg .fail\n  mov rax, rdi\n  xor rdx, rdx\n  mov rcx, 7\n  div rcx\n  cmp rdx, 5\n  je .ok\n.fail:\n  mov rdi, 1\n.ok:', checks: [{ label: 'Exit code == 12', kind: 'exitCode' as const, expected: 12 }] },
    { id: 'ctf-xor-swap-key', title: 'Crackme: Dual XOR Key', diff: 'Hard' as const, badge: 'Cipher Duo', desc: 'Find al so (al ^ 0x33) ^ 0x55 == 0x24.', hint: '0x33 ^ 0x55 = 0x66; 0x66 ^ 0x24 = 0x42 (66).', code: '  mov al, 0 ; TODO\n  movzx rdi, al\n  xor al, 0x33\n  xor al, 0x55\n  cmp al, 0x24\n  je .ok\n  mov rdi, 1\n.ok:', checks: [{ label: 'Exit code == 66', kind: 'exitCode' as const, expected: 66 }] },
    { id: 'ctf-print-flag', title: 'Crackme: Unlock Banner', diff: 'Easy' as const, badge: 'Flag Print', desc: 'Flip the condition so the program prints "KEY_ACCEPTED" and exits 0.', hint: 'Change jne to je or set rax = 0x1337.', code: '  mov rax, 0 ; TODO: match 0x1337\n  cmp rax, 0x1337\n  jne .deny\n  mov rax, 1\n  mov rdi, 1\n  lea rsi, [rel ok]\n  mov rdx, ok_len\n  syscall\n  xor rdi, rdi\n  jmp .end\n.deny:\n  mov rdi, 1\n.end:', checks: [{ label: 'Exit code == 0', kind: 'exitCode' as const, expected: 0 }, { label: 'Stdout contains KEY_ACCEPTED', kind: 'stdout' as const, expected: 'KEY_ACCEPTED' }], data: '  ok db "KEY_ACCEPTED", 10\n  ok_len equ $ - ok\n' },
  ].map((c) => ({
    id: c.id,
    title: c.title,
    category: 'crackme' as const,
    difficulty: c.diff,
    badge: c.badge,
    description: c.desc,
    hint: c.hint,
    starterCode: (c.data ? `section .data\n${c.data}\n` : '') + wrapExit(c.code),
    checks: c.checks,
  })),

  // ── 5. Optimization & Code Golf (6 more) ──
  ...[
    { id: 'opt-zero-fast', title: 'Golf: Zero & Exit 0', diff: 'Easy' as const, badge: 'Zero Golf', desc: 'Exit with code 0 using ≤ 16 bytes of .text and ≤ 4 instructions.', hint: 'xor edi, edi; mov eax, 60; syscall.', maxS: 4, maxB: 16, exp: 0, code: '  mov rdi, 0\n  mov rax, 0\n  add rax, 0' },
    { id: 'opt-mul10', title: 'Speed: Multiply 7×10', diff: 'Medium' as const, badge: 'LEA Trick', desc: 'Compute 7*10 = 70 in ≤ 5 instructions and ≤ 28 bytes.', hint: 'Use lea rax, [rdi + rdi*4] then add/shl or mov edi, 70.', maxS: 5, maxB: 28, exp: 70, code: '  xor rax, rax\n  mov rcx, 10\n.m:\n  add rax, 7\n  dec rcx\n  jnz .m\n  mov rdi, rax' },
    { id: 'opt-sum-even', title: 'Golf: Sum First 5 Evens', diff: 'Medium' as const, badge: 'Even Golf', desc: 'Exit with 2+4+6+8+10 = 30 in ≤ 6 instructions.', hint: 'n*(n+1) = 5*6 = 30.', maxS: 6, maxB: 32, exp: 30, code: '  xor rdi, rdi\n  mov rcx, 5\n  mov rax, 2\n.l:\n  add rdi, rax\n  add rax, 2\n  dec rcx\n  jnz .l' },
    { id: 'opt-pow16', title: 'Speed: 3 × 16', diff: 'Easy' as const, badge: 'Fast Shift', desc: 'Return 48 in ≤ 4 instructions using shift.', hint: 'mov edi, 3; shl edi, 4.', maxS: 4, maxB: 24, exp: 48, code: '  mov rdi, 0\n  mov rcx, 16\n.a:\n  add rdi, 3\n  dec rcx\n  jnz .a' },
    { id: 'opt-div8', title: 'Speed: 200 / 8', diff: 'Easy' as const, badge: 'Fast Div', desc: 'Return 25 in ≤ 4 instructions (avoid slow div).', hint: 'mov edi, 200; shr edi, 3.', maxS: 4, maxB: 24, exp: 25, code: '  mov rax, 200\n  xor rdx, rdx\n  mov rcx, 8\n  div rcx\n  mov rdi, rax' },
    { id: 'opt-square9', title: 'Golf: 9 Squared', diff: 'Easy' as const, badge: 'Sq Golf', desc: 'Return 81 in ≤ 4 instructions and ≤ 20 bytes.', hint: 'mov edi, 81.', maxS: 4, maxB: 20, exp: 81, code: '  xor rax, rax\n  mov rcx, 9\n.s:\n  add rax, 9\n  dec rcx\n  jnz .s\n  mov rdi, rax' },
  ].map((c) => ({
    id: c.id,
    title: c.title,
    category: 'optimization' as const,
    difficulty: c.diff,
    badge: c.badge,
    description: c.desc,
    hint: c.hint,
    starterCode: wrapExit(c.code),
    checks: [
      { label: `Exit code == ${c.exp}`, kind: 'exitCode' as const, expected: c.exp },
      { label: `≤ ${c.maxS} instructions`, kind: 'maxSteps' as const, expected: c.maxS },
      { label: `≤ ${c.maxB} bytes`, kind: 'maxBytes' as const, expected: c.maxB },
    ],
  })),

  // ── 6. Virtual Hardware MMIO & PIO (11 more — total 12 HW challenges!) ──
  ...[
    { id: 'hw-pio-leds', title: 'PIO POST Code 0x3C', diff: 'Easy' as const, badge: 'Port 0x80', desc: 'Use the OUT instruction to send 0x3C to port 0x80 (LED bar).', hint: 'mov al, 0x3C; out 0x80, al.', code: '  ; TODO: out 0x80, al with 0x3C\n  xor rdi, rdi', checks: [{ label: 'LED bar == 0x3C', kind: 'hwLeds' as const, expected: 0x3c }] },
    { id: 'hw-rgb-cyan', title: 'RGB Status: Pure Cyan', diff: 'Easy' as const, badge: 'RGB Driver', desc: 'Set RGB LED (0x520021..23) to cyan: R=0, G=255, B=255.', hint: 'Write 0x00FFFF across 0x520021..23.', code: '  ; TODO: R=0, G=255, B=255\n  xor rdi, rdi', checks: [{ label: 'RGB == 0x00FFFF', kind: 'hwRgb' as const, expected: 0x00ffff }] },
    { id: 'hw-seg-cafe', title: '7-Seg Display: CAFE', diff: 'Easy' as const, badge: 'Hex Display', desc: 'Display 0xCAFE on the 4-digit 7-segment display (0x520034 word).', hint: 'mov word [0x520034], 0xCAFE.', code: '  ; TODO: write 0xCAFE to 0x520034\n  xor rdi, rdi', checks: [{ label: '7-Seg == 0xCAFE', kind: 'hwSeg16' as const, expected: 0xcafe }] },
    { id: 'hw-uart-hi', title: 'UART COM1: Say "HI!"', diff: 'Easy' as const, badge: 'Serial Pro', desc: 'Transmit "HI!" over COM1 using port 0x3F8 or MMIO 0x5200A0.', hint: 'Send \'H\', \'I\', \'!\' sequentially via out 0x3f8, al.', code: '  ; TODO: transmit HI!\n  xor rdi, rdi', checks: [{ label: 'UART TX contains "HI!"', kind: 'hwUartContains' as const, expected: 'HI!' }] },
    { id: 'hw-gpio-out', title: 'GPIO Port A Output', diff: 'Easy' as const, badge: 'GPIO Master', desc: 'Configure Port A as output (DDR=0xFF at 0x520140) and latch 0x5A to OUTA (0x520141).', hint: 'mov byte [0x520140], 0xFF; mov byte [0x520141], 0x5A.', code: '  ; TODO: configure GPIO Port A\n  xor rdi, rdi', checks: [{ label: 'GPIO OUTA == 0x5A', kind: 'hwGpioOutA' as const, expected: 0x5a }] },
    { id: 'hw-pwm-ch0', title: 'PWM CH0 75% Duty', diff: 'Easy' as const, badge: 'PWM Tuner', desc: 'Enable PWM CH0 (0x520160 = 1) and set duty to 192 (~75%) at 0x520161.', hint: 'mov byte [0x520160], 1; mov byte [0x520161], 192.', code: '  ; TODO: enable PWM CH0 at duty 192\n  xor rdi, rdi', checks: [{ label: 'PWM CH0 duty == 192', kind: 'hwPwmDuty0' as const, expected: 192 }] },
    { id: 'hw-fan-boost', title: 'Cooling Fan Full Speed', diff: 'Easy' as const, badge: 'Thermal Ops', desc: 'Drive the cooling fan PWM register (0x5201C0) to 200.', hint: 'mov byte [0x5201c0], 200.', code: '  ; TODO: set cooling fan PWM to 200\n  xor rdi, rdi', checks: [{ label: 'Fan PWM == 200', kind: 'hwFanPwm' as const, expected: 200 }] },
    { id: 'hw-sd-write', title: 'Virtual SD Sector Write', diff: 'Medium' as const, badge: 'Block I/O', desc: 'Select LBA 2 (0x520200), write \'A\' to 0x520800, and issue WRITE cmd (2) to 0x520201.', hint: 'Write 2 to 0x520200, \'A\' to 0x520800, then 2 to 0x520201.', code: '  ; TODO: write sector 2 on virtual SD card\n  xor rdi, rdi', checks: [{ label: 'SD writeCount >= 1', kind: 'hwSdWrites' as const, expected: 1 }] },
    { id: 'hw-eth-loop', title: 'Ethernet Loopback Frame', diff: 'Medium' as const, badge: 'NIC Driver', desc: 'Write 4 bytes to TX buffer 0x520A00, set TX_LEN=4 (0x520228), and SEND (1 -> 0x52022A).', hint: 'Loopback is on by default so RX receives all 4 bytes automatically.', code: '  ; TODO: send 4-byte loopback Ethernet frame\n  xor rdi, rdi', checks: [{ label: 'ETH RX len == 4', kind: 'hwEthRxLen' as const, expected: 4 }] },
    { id: 'hw-scope-tri', title: 'Waveform Gen: Triangle', diff: 'Easy' as const, badge: 'Scope Tech', desc: 'Switch the Waveform Generator (0x520180) to Triangle wave (2).', hint: 'mov byte [0x520180], 2.', code: '  ; TODO: select triangle wave on 0x520180\n  xor rdi, rdi', checks: [{ label: 'Scope wave == 2 (Triangle)', kind: 'hwScopeWave' as const, expected: 2 }] },
    { id: 'hw-lcd-hello', title: 'LCD Banner: X86-64', diff: 'Easy' as const, badge: 'LCD Artist', desc: 'Write "X86-64" directly to the HD44780 LCD buffer starting at 0x520050.', hint: 'Store each ASCII character into 0x520050..0x520055.', code: '  ; TODO: display X86-64 on LCD\n  xor rdi, rdi', checks: [{ label: 'LCD contains "X86-64"', kind: 'hwLcdContains' as const, expected: 'X86-64' }] },
  ].map((c) => ({
    id: c.id,
    title: c.title,
    category: 'hardware' as const,
    difficulty: c.diff,
    badge: c.badge,
    description: c.desc,
    hint: c.hint,
    starterCode: wrapExit(c.code),
    checks: c.checks,
  })),
];

export function loadCompletedBadges(): string[] {
  try {
    const raw = localStorage.getItem(CHALLENGES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveCompletedBadges(ids: string[]): void {
  try {
    localStorage.setItem(CHALLENGES_STORAGE_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    // ignore storage errors
  }
}

export function gradeChallenge(challenge: ChallengeDef, source: string): ChallengeGradeResult {
  const prog = assembleProgram(source, 'nasm');
  if (!prog.ok) {
    const err = prog.diagnostics.find((d) => d.severity === 'error');
    return {
      challengeId: challenge.id,
      passed: false,
      details: [],
      steps: 0,
      codeBytes: prog.textBytes.length,
      error: err ? `Line ${err.line}: ${err.message}` : 'Assembly failed.',
    };
  }

  const emu = new X64Emulator(true);
  emu.loadProgram(prog, challenge.args ?? '', challenge.stdin ?? '');
  const MAX_STEPS = 50000;
  for (let i = 0; i < MAX_STEPS; i++) {
    const cont = emu.step();
    const s = emu.getSnapshot();
    if (!cont || s.status === 'exited' || s.status === 'error') break;
  }

  const snap = emu.getSnapshot();
  const hw = emu.hardware.getSnapshot();
  const details = challenge.checks.map((chk) => {
    switch (chk.kind) {
      case 'exitCode': {
        const ok = snap.exitCode === Number(chk.expected);
        return { label: chk.label, ok, actual: snap.exitCode === null ? 'not exited' : String(snap.exitCode) };
      }
      case 'stdout': {
        const ok = snap.stdout.includes(String(chk.expected));
        return { label: chk.label, ok, actual: JSON.stringify(snap.stdout.trim()) };
      }
      case 'reg': {
        const val = chk.reg ? snap.regs[chk.reg] : 0n;
        const ok = val === BigInt(chk.expected);
        return { label: chk.label, ok, actual: `0x${val.toString(16)} (${val.toString()})` };
      }
      case 'maxSteps': {
        const ok = snap.instructionsExecuted <= Number(chk.expected);
        return { label: chk.label, ok, actual: `${snap.instructionsExecuted} instructions` };
      }
      case 'maxBytes': {
        const ok = prog.textBytes.length <= Number(chk.expected);
        return { label: chk.label, ok, actual: `${prog.textBytes.length} bytes` };
      }
      case 'hwLeds': {
        const ok = hw.leds === Number(chk.expected);
        return { label: chk.label, ok, actual: `0x${hw.leds.toString(16).toUpperCase().padStart(2, '0')}` };
      }
      case 'hwLcdContains': {
        const ok = hw.lcdChars.includes(String(chk.expected));
        return { label: chk.label, ok, actual: JSON.stringify(hw.lcdChars.trim()) };
      }
      case 'hwSeg16': {
        const ok = hw.segValue16 === Number(chk.expected);
        return { label: chk.label, ok, actual: `0x${hw.segValue16.toString(16).toUpperCase().padStart(4, '0')}` };
      }
      case 'hwUartContains': {
        const ok = hw.uartTxLog.includes(String(chk.expected));
        return { label: chk.label, ok, actual: JSON.stringify(hw.uartTxLog) };
      }
      case 'hwGpioOutA': {
        const ok = hw.gpio.outA === Number(chk.expected) && hw.gpio.ddrA !== 0;
        return { label: chk.label, ok, actual: `DDR=0x${hw.gpio.ddrA.toString(16)} OUT=0x${hw.gpio.outA.toString(16)}` };
      }
      case 'hwPwmDuty0': {
        const ok = hw.pwm[0]?.enabled && hw.pwm[0]?.duty === Number(chk.expected);
        return { label: chk.label, ok, actual: `en=${hw.pwm[0]?.enabled} duty=${hw.pwm[0]?.duty}` };
      }
      case 'hwFanPwm': {
        const ok = hw.fan.pwmTarget === Number(chk.expected);
        return { label: chk.label, ok, actual: `${hw.fan.pwmTarget}` };
      }
      case 'hwSdWrites': {
        const ok = hw.sd.writeCount >= Number(chk.expected);
        return { label: chk.label, ok, actual: `${hw.sd.writeCount} write(s)` };
      }
      case 'hwEthRxLen': {
        const ok = hw.eth.rxReady && hw.eth.rxLen === Number(chk.expected);
        return { label: chk.label, ok, actual: `ready=${hw.eth.rxReady} len=${hw.eth.rxLen}` };
      }
      case 'hwScopeWave': {
        const ok = hw.scope.genWave === Number(chk.expected);
        return { label: chk.label, ok, actual: `wave=${hw.scope.genWave}` };
      }
      case 'hwRgb': {
        const packed = (hw.rgbR << 16) | (hw.rgbG << 8) | hw.rgbB;
        const ok = packed === Number(chk.expected);
        return { label: chk.label, ok, actual: `0x${packed.toString(16).toUpperCase().padStart(6, '0')}` };
      }
    }
  });

  const passed = snap.status !== 'error' && details.every((d) => d.ok);
  return {
    challengeId: challenge.id,
    passed,
    details,
    steps: snap.instructionsExecuted,
    codeBytes: prog.textBytes.length,
    error: snap.status === 'error' ? snap.lastError ?? 'Runtime error' : undefined,
  };
}
