/**
 * Interactive "NASM x86-64: From Start to Professional" Curriculum.
 * 12 progressive chapters with Why / How / When explanations, worked code,
 * and gated hands-on challenges graded live by assembleProgram + X64Emulator.
 */

import { assembleProgram } from './assembler';
import { X64Emulator } from './emulator';
import { RegisterName } from './types';

export interface AcademyCheck {
  label: string;
  kind: 'exitCode' | 'stdout' | 'reg' | 'hwLeds' | 'hwLcdContains' | 'vgaNonEmpty' | 'fbNonEmpty';
  expected: string | number;
  reg?: RegisterName;
}

export interface AcademyLessonSection {
  heading: string;
  body?: string;
  code?: string;
}

export interface AcademyChapter {
  id: string;
  number: number;
  title: string;
  level: 'Foundation' | 'Core' | 'Systems' | 'Pro';
  summary: string;
  why: string;
  how: string;
  whenToUse: string;
  keyInstructions: { mnem: string; desc: string }[];
  sections: AcademyLessonSection[];
  challengeTitle: string;
  challengePrompt: string;
  hint: string;
  starterCode: string;
  solutionCode: string;
  checks: AcademyCheck[];
}

export interface AcademyGradeResult {
  passed: boolean;
  stdout: string;
  exitCode: number | null;
  steps: number;
  leds: number;
  lcd: string;
  regs: Record<string, string>;
  details: { label: string; ok: boolean; actual: string }[];
  error?: string;
}

export const ACADEMY_STORAGE_KEY = 'x64_playground_academy_v1';

export const ACADEMY_CHAPTERS: AcademyChapter[] = [
  {
    id: 'ch01-numbers',
    number: 1,
    title: 'Number Systems: Binary, Hex & Octal',
    level: 'Foundation',
    summary: 'How CPUs store every number, letter, and instruction using base-2, base-16, base-8, and two\'s complement.',
    why: 'Computers have no concept of decimal digits — every transistor is either OFF (0) or ON (1). Understanding binary and hexadecimal lets you read memory dumps, bitmasks, colors, and hardware registers fluently.',
    how: 'Group binary bits by 4 to get hex (0b1010 = 0xA = 10), or by 3 to get octal (0o17 = 15). Signed negatives use two\'s complement: flip all bits and add 1.',
    whenToUse: 'Whenever writing bitmasks (0xFF), hardware addresses (0x520020), RGB colors (0xRRGGBB), or debugging signed overflow.',
    keyInstructions: [
      { mnem: 'mov', desc: 'Load a binary (0b), hex (0x), octal (0o), or decimal literal into a register' },
      { mnem: 'not', desc: 'One\'s complement: flip every 0 to 1 and every 1 to 0' },
      { mnem: 'inc', desc: 'Add 1 — combined with NOT gives two\'s complement negation' },
    ],
    sections: [
      {
        heading: 'Base Conversion Cheat Sheet',
        body: 'Decimal 42 equals Binary 0b00101010, Hex 0x2A, and Octal 0o52. Notice 1 hex digit = 4 bits (a nibble), and 2 hex digits = 1 byte (0x00..0xFF).',
        code: `mov al, 42        ; decimal\nmov bl, 0x2A      ; hexadecimal (same value!)\nmov cl, 0b101010  ; binary (same value!)`,
      },
      {
        heading: 'Two\'s Complement Negatives',
        body: 'In an 8-bit signed byte, +10 is 0x0A. Flipping bits gives 0xF5, adding 1 gives 0xF6 (-10). Notice 0x0A + 0xF6 = 0x100 (0 in 8 bits).',
      },
    ],
    challengeTitle: 'Mastery: Convert & Exit with 0x2A (42)',
    challengePrompt: 'Load 0b00101010 (hex 0x2A = decimal 42) into rdi and exit via sys_exit (rax=60).',
    hint: 'Replace 0 with 0x2A or 0b101010.',
    starterCode: `section .text\nglobal _start\n_start:\n  mov rdi, 0 ; TODO: set to binary 0b101010 or hex 0x2A\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .text\nglobal _start\n_start:\n  mov rdi, 0x2A\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'Exit code == 42 (0x2A)', kind: 'exitCode', expected: 42 }],
  },
  {
    id: 'ch02-registers',
    number: 2,
    title: 'CPU Anatomy, Registers & First Program',
    level: 'Foundation',
    summary: 'Meet the 16 general-purpose 64-bit registers, RIP, RFLAGS, and how Linux syscalls exit cleanly.',
    why: 'Registers live directly inside the CPU core and are hundreds of times faster than RAM. Every assembly program moves data between registers and memory.',
    how: 'rax holds return values & syscall numbers. rdi/rsi/rdx/rcx/r8/r9 pass arguments. Sub-registers alias the low bits: rax (64), eax (32), ax (16), al (8).',
    whenToUse: 'In every single program — starting with loading rax=60 and rdi=exit_code before invoking syscall.',
    keyInstructions: [
      { mnem: 'mov dst, src', desc: 'Copy src into dst (32-bit writes zero-extend upper 32 bits!)' },
      { mnem: 'xor r, r', desc: 'Fastest, smallest idiom to zero a register' },
      { mnem: 'syscall', desc: 'Ask the OS kernel to perform write (1), read (0), exit (60), etc.' },
    ],
    sections: [
      {
        heading: 'Register Sizing (RAX / EAX / AX / AL)',
        body: 'Writing eax automatically zeroes the upper 32 bits of rax, which avoids partial-register stalls on modern x86-64 CPUs.',
        code: `mov rax, 0x1122334455667788\nmov eax, 99 ; rax is now 0x0000000000000063`,
      },
    ],
    challengeTitle: 'Mastery: Exit with Code 7',
    challengePrompt: 'Set rdi to 7 and exit cleanly with syscall 60.',
    hint: 'mov edi, 7; mov eax, 60; syscall.',
    starterCode: `section .text\nglobal _start\n_start:\n  ; TODO: return exit code 7\n  xor rdi, rdi\n  mov eax, 60\n  syscall\n`,
    solutionCode: `section .text\nglobal _start\n_start:\n  mov edi, 7\n  mov eax, 60\n  syscall\n`,
    checks: [
      { label: 'Exit code == 7', kind: 'exitCode', expected: 7 },
      { label: 'RAX == 60', kind: 'reg', reg: 'rax', expected: 60 },
    ],
  },
  {
    id: 'ch03-arithmetic',
    number: 3,
    title: 'Arithmetic, Bitwise Ops & CPU Flags',
    level: 'Foundation',
    summary: 'Master add, sub, mul, div, and, or, xor, shifts, and how ZF, SF, CF, and OF drive decisions.',
    why: 'High-level operators (+, -, *, /, &, |, ^, <<, >>) all lower directly to these ALU instructions.',
    how: 'add/sub update CF/ZF/SF/OF. Unsigned div divides rdx:rax by the operand, putting quotient in rax and remainder in rdx (ALWAYS clear rdx first!).',
    whenToUse: 'Use shl/shr for fast power-of-2 math, xor for toggling/zeroing, and and for masking bits.',
    keyInstructions: [
      { mnem: 'add / sub', desc: 'Integer addition / subtraction updating status flags' },
      { mnem: 'imul / div', desc: 'Signed multiply / unsigned divide (quot=rax, rem=rdx)' },
      { mnem: 'and / or / xor', desc: 'Bitwise mask, set, and toggle operations' },
      { mnem: 'shl / shr', desc: 'Logical shift left (×2^k) and right (÷2^k)' },
    ],
    sections: [
      {
        heading: 'Division Gotcha',
        body: 'Because div uses the 128-bit pair rdx:rax, forgetting xor rdx, rdx causes wrong answers or #DE divide-overflow faults!',
        code: `mov rax, 25\nxor rdx, rdx\nmov rcx, 4\ndiv rcx      ; rax = 6, rdx = 1`,
      },
    ],
    challengeTitle: 'Mastery: (12 * 5 + 4) >> 1 = 32',
    challengePrompt: 'Compute ((12 * 5) + 4) / 2 = 32 using ALU instructions and exit with it.',
    hint: 'mov rax, 12; imul rax, 5; add rax, 4; shr rax, 1; mov rdi, rax.',
    starterCode: `section .text\nglobal _start\n_start:\n  mov rax, 12\n  ; TODO: multiply by 5, add 4, shift right 1\n  mov rdi, rax\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .text\nglobal _start\n_start:\n  mov rax, 12\n  imul rax, 5\n  add rax, 4\n  shr rax, 1\n  mov rdi, rax\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'Exit code == 32', kind: 'exitCode', expected: 32 }],
  },
  {
    id: 'ch04-branches',
    number: 4,
    title: 'Comparisons, Branching & Loops',
    level: 'Core',
    summary: 'Build if/else, while, and for loops using cmp, test, and conditional jumps (je/jne/jg/jl/ja/jb).',
    why: 'Straight-line code cannot make decisions or repeat work. Conditional branches turn raw ALU ops into algorithms.',
    how: 'cmp a, b computes a - b without storing it, setting flags. Signed jumps use g/l (jg, jl, jge, jle); unsigned jumps use a/b (ja, jb).',
    whenToUse: 'Use test r, r + jz to check for zero (shorter than cmp r, 0). Remember signed vs unsigned!',
    keyInstructions: [
      { mnem: 'cmp a, b', desc: 'Compare a and b via subtraction (sets ZF, SF, OF, CF)' },
      { mnem: 'test a, b', desc: 'Bitwise AND setting ZF/SF without modifying a' },
      { mnem: 'je / jne / jg / jl', desc: 'Conditional jumps on equality or signed order' },
    ],
    sections: [
      {
        heading: 'Canonical Counting Loop',
        body: 'Counting down to zero with dec + jnz avoids an extra cmp instruction inside every iteration.',
        code: `  xor rax, rax\n  mov rcx, 5\n.loop:\n  add rax, rcx\n  dec rcx\n  jnz .loop ; rax = 15`,
      },
    ],
    challengeTitle: 'Mastery: Sum 1..10 in a Loop',
    challengePrompt: 'Use a loop to sum 1 + 2 + ... + 10 = 55 and exit with 55.',
    hint: 'add rax, rcx inside .sum before dec rcx; jnz .sum.',
    starterCode: `section .text\nglobal _start\n_start:\n  xor rax, rax\n  mov rcx, 10\n.sum:\n  ; TODO: accumulate rcx into rax\n  dec rcx\n  jnz .sum\n  mov rdi, rax\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .text\nglobal _start\n_start:\n  xor rax, rax\n  mov rcx, 10\n.sum:\n  add rax, rcx\n  dec rcx\n  jnz .sum\n  mov rdi, rax\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'Exit code == 55', kind: 'exitCode', expected: 55 }],
  },
  {
    id: 'ch05-memory',
    number: 5,
    title: 'Data Sections, Arrays & Addressing',
    level: 'Core',
    summary: 'Declare bytes/words/dwords/qwords with db/dw/dd/dq, constants with equ, and index arrays using [base + index*scale + disp].',
    why: 'Real programs process buffers, tables, and structs in RAM — far bigger than 16 registers.',
    how: 'Use section .data for initialized data, section .bss for zeroed space, and RIP-relative lea reg, [rel label] for position-independent code.',
    whenToUse: 'Use scale *1, *2, *4, *8 in memory brackets to index byte/word/dword/qword arrays in a single instruction.',
    keyInstructions: [
      { mnem: 'db / dw / dd / dq', desc: 'Emit 1, 2, 4, or 8 byte values into .data' },
      { mnem: 'lea dst, [addr]', desc: 'Load effective address without reading memory' },
      { mnem: 'movzx', desc: 'Load smaller byte/word zero-extended into 64-bit register' },
    ],
    sections: [
      {
        heading: 'Scaled Index Addressing',
        body: 'In x86-64, [rbx + rcx*4 + 8] computes base + index×4 + 8 in dedicated address-generation hardware.',
      },
    ],
    challengeTitle: 'Mastery: Load 4th Element of Array',
    challengePrompt: 'Read the element at index 3 (value 40) from nums and exit with 40.',
    hint: 'lea rsi, [rel nums]; movzx rdi, byte [rsi + 3].',
    starterCode: `section .data\n  nums db 10, 20, 30, 40, 50\n\nsection .text\nglobal _start\n_start:\n  lea rsi, [rel nums]\n  xor rdi, rdi ; TODO: load byte at [rsi + 3]\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .data\n  nums db 10, 20, 30, 40, 50\n\nsection .text\nglobal _start\n_start:\n  lea rsi, [rel nums]\n  movzx rdi, byte [rsi + 3]\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'Exit code == 40', kind: 'exitCode', expected: 40 }],
  },
  {
    id: 'ch06-strings',
    number: 6,
    title: 'Strings & Text Processing',
    level: 'Core',
    summary: 'Inspect ASCII bytes, compute lengths with equ $ - msg, copy/scan strings, and print to stdout.',
    why: 'Text I/O is how CLI tools, parsers, compilers, and debuggers communicate.',
    how: 'NASM lets you compute length automatically with msg_len equ $ - msg. Pass fd=1, buf=rsi, len=rdx to sys_write (rax=1).',
    whenToUse: 'Always prefer $ - label over hardcoding byte counts — it never goes out of sync when you edit the text.',
    keyInstructions: [
      { mnem: 'lodsb / stosb', desc: 'Load/store byte at [rsi]/[rdi] and auto-advance pointer' },
      { mnem: 'movsb', desc: 'Copy byte from [rsi] to [rdi]' },
      { mnem: 'syscall (rax=1)', desc: 'sys_write(fd=1, buf=rsi, count=rdx)' },
    ],
    sections: [
      {
        heading: 'Printing "Hello, NASM!"',
        body: 'In ASCII, newline is byte 10 (0x0A). Uppercase \'A\' is 65; lowercase \'a\' is 97 (difference 32 = bit 5).',
        code: `mov rax, 1\nmov rdi, 1\nlea rsi, [rel msg]\nmov rdx, msg_len\nsyscall`,
      },
    ],
    challengeTitle: 'Mastery: Print "HELLO" to Stdout',
    challengePrompt: 'Print "HELLO" to stdout using sys_write and exit 0.',
    hint: 'Set rax=1, rdi=1, lea rsi, [rel msg], mov rdx, msg_len, syscall.',
    starterCode: `section .data\n  msg db "HELLO", 10\n  msg_len equ $ - msg\n\nsection .text\nglobal _start\n_start:\n  ; TODO: sys_write msg to stdout (fd=1)\n  xor rdi, rdi\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .data\n  msg db "HELLO", 10\n  msg_len equ $ - msg\n\nsection .text\nglobal _start\n_start:\n  mov rax, 1\n  mov rdi, 1\n  lea rsi, [rel msg]\n  mov rdx, msg_len\n  syscall\n  xor rdi, rdi\n  mov rax, 60\n  syscall\n`,
    checks: [
      { label: 'Stdout contains HELLO', kind: 'stdout', expected: 'HELLO' },
      { label: 'Exit code == 0', kind: 'exitCode', expected: 0 },
    ],
  },
  {
    id: 'ch07-stack-abi',
    number: 7,
    title: 'The Stack, Functions & ABI',
    level: 'Core',
    summary: 'Write reusable functions with push/pop/call/ret, stack frames, and System V AMD64 calling conventions.',
    why: 'Functions decompose complex software into testable units, and following the ABI lets assembly link seamlessly with C/Rust.',
    how: 'The stack grows DOWNWARD (push subtracts 8 from rsp). call pushes the return address; ret pops it back into rip. Callee-saved regs: rbx, rbp, r12–r15.',
    whenToUse: 'Always pop in reverse LIFO order and preserve callee-saved registers before returning.',
    keyInstructions: [
      { mnem: 'push / pop', desc: 'Push/pop 64-bit value on stack (rsp -= 8 / rsp += 8)' },
      { mnem: 'call / ret', desc: 'Push return address & jump / pop return address & resume' },
    ],
    sections: [
      {
        heading: 'Standard Function Prologue / Epilogue',
        body: 'Save rbp, anchor frame pointer, reserve locals with sub rsp, N, then tear down with mov rsp, rbp; pop rbp; ret.',
      },
    ],
    challengeTitle: 'Mastery: Call double_val(21)',
    challengePrompt: 'Call double_val with rdi=21, return rax = rdi * 2, and exit with 42.',
    hint: 'Inside double_val: lea rax, [rdi + rdi]; ret.',
    starterCode: `section .text\nglobal _start\ndouble_val:\n  ; TODO: return rdi * 2 in rax\n  xor rax, rax\n  ret\n\n_start:\n  mov rdi, 21\n  call double_val\n  mov rdi, rax\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .text\nglobal _start\ndouble_val:\n  lea rax, [rdi + rdi]\n  ret\n\n_start:\n  mov rdi, 21\n  call double_val\n  mov rdi, rax\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'Exit code == 42', kind: 'exitCode', expected: 42 }],
  },
  {
    id: 'ch08-macros',
    number: 8,
    title: 'Macros, Expressions & Preprocessor',
    level: 'Systems',
    summary: 'Eliminate boilerplate with %define, %macro/%endmacro, %ifdef, and compile-time AST math expressions.',
    why: 'Macros let you build readable, zero-overhead abstractions that expand directly into inline instructions.',
    how: '%define BASE 0x520000 creates text constants. %macro NAME count uses %1, %2 for parameters and %%label for unique local labels.',
    whenToUse: 'When repeating identical syscall/MMIO patterns or parameterizing bit widths and buffer sizes.',
    keyInstructions: [
      { mnem: '%define', desc: 'Compile-time constant or expression alias' },
      { mnem: '%macro / %endmacro', desc: 'Multi-instruction parameterized template' },
      { mnem: 'times N db val', desc: 'Repeat a data directive N times' },
    ],
    sections: [
      {
        heading: 'Parameterized Macro Example',
        code: `%macro EXIT 1\n  mov rdi, %1\n  mov rax, 60\n  syscall\n%endmacro\n\nEXIT (10 + 5) * 2 ; exits 30`,
      },
    ],
    challengeTitle: 'Mastery: Use %define Expression',
    challengePrompt: 'Define ANSWER as (6 * 7 + 8) and exit with ANSWER (50).',
    hint: '%define ANSWER (6 * 7 + 8)',
    starterCode: `%define ANSWER 0 ; TODO: (6 * 7 + 8)\n\nsection .text\nglobal _start\n_start:\n  mov rdi, ANSWER\n  mov rax, 60\n  syscall\n`,
    solutionCode: `%define ANSWER (6 * 7 + 8)\n\nsection .text\nglobal _start\n_start:\n  mov rdi, ANSWER\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'Exit code == 50', kind: 'exitCode', expected: 50 }],
  },
  {
    id: 'ch09-syscalls',
    number: 9,
    title: 'Syscalls, Buffers & OS Interaction',
    level: 'Systems',
    summary: 'Talk directly to the Linux x86-64 ABI: sys_read, sys_write, sys_brk, and Virtual Filesystem syscalls.',
    why: 'Understanding syscalls bridges the gap between bare instructions and real OS applications.',
    how: 'Load syscall number in rax, args in rdi, rsi, rdx, r10, r8, r9, then execute syscall. Return value lands in rax.',
    whenToUse: 'Any time your program reads stdin, writes stdout/stderr, allocates heap memory, or opens files.',
    keyInstructions: [
      { mnem: 'rax=0', desc: 'sys_read(fd, buf, count)' },
      { mnem: 'rax=1', desc: 'sys_write(fd, buf, count)' },
      { mnem: 'rax=60', desc: 'sys_exit(status)' },
    ],
    sections: [
      {
        heading: 'Buffer Output Pattern',
        body: 'Allocate mutable space in .bss or .data, write your transformed bytes there, then pass the address to sys_write.',
      },
    ],
    challengeTitle: 'Mastery: Build & Write "SYS"',
    challengePrompt: 'Write the 3 bytes "SYS" into out_buf, print it via sys_write, and exit 0.',
    hint: 'mov byte [rdi], \'S\'; mov byte [rdi+1], \'Y\'; mov byte [rdi+2], \'S\'.',
    starterCode: `section .data\n  out_buf db "___"\n\nsection .text\nglobal _start\n_start:\n  lea rdi, [rel out_buf]\n  ; TODO: store 'S', 'Y', 'S' into out_buf\n  mov rax, 1\n  mov rsi, rdi\n  mov rdi, 1\n  mov rdx, 3\n  syscall\n  xor rdi, rdi\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .data\n  out_buf db "___"\n\nsection .text\nglobal _start\n_start:\n  lea rdi, [rel out_buf]\n  mov byte [rdi], 'S'\n  mov byte [rdi + 1], 'Y'\n  mov byte [rdi + 2], 'S'\n  mov rax, 1\n  mov rsi, rdi\n  mov rdi, 1\n  mov rdx, 3\n  syscall\n  xor rdi, rdi\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'Stdout contains SYS', kind: 'stdout', expected: 'SYS' }],
  },
  {
    id: 'ch10-simd',
    number: 10,
    title: 'Floating-Point & SIMD Vectors',
    level: 'Systems',
    summary: 'Process 4 floats or 16 bytes in a single instruction using 128-bit XMM / 256-bit YMM registers.',
    why: 'Modern CPUs achieve massive throughput in audio, physics, ML, and graphics by doing math on whole vectors at once.',
    how: 'Load data with movaps/movdqu into xmm0..xmm15, operate with addps/mulps/pxor, and store back to memory.',
    whenToUse: 'Hot inner loops over arrays of pixels, audio samples, matrices, or text scans.',
    keyInstructions: [
      { mnem: 'movdqu / movups', desc: 'Load/store unaligned 128-bit XMM vector' },
      { mnem: 'addps', desc: 'Add 4×32-bit IEEE floats in parallel' },
      { mnem: 'pxor', desc: 'Fast 128-bit vector XOR / zeroing' },
    ],
    sections: [
      {
        heading: 'SIMD Mental Model',
        body: 'Instead of looping 16 times to XOR 16 bytes, pxor xmm0, xmm1 transforms all 16 bytes simultaneously in a single instruction.',
      },
    ],
    challengeTitle: 'Mastery: Parallel 128-bit Vector XOR',
    challengePrompt: 'Use pxor to XOR vec_a (0xAA) with vec_b (0xFF) into vec_a, then exit with the first byte (0x55 = 85).',
    hint: 'movdqu xmm0, [rel vec_a]; movdqu xmm1, [rel vec_b]; pxor xmm0, xmm1; movdqu [rel vec_a], xmm0.',
    starterCode: `section .data\n  vec_a dd 0xAA, 0, 0, 0\n  vec_b dd 0xFF, 0, 0, 0\n\nsection .text\nglobal _start\n_start:\n  movdqu xmm0, [rel vec_a]\n  movdqu xmm1, [rel vec_b]\n  ; TODO: pxor xmm0, xmm1 and store back to vec_a\n  mov edi, [rel vec_a]\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .data\n  vec_a dd 0xAA, 0, 0, 0\n  vec_b dd 0xFF, 0, 0, 0\n\nsection .text\nglobal _start\n_start:\n  movdqu xmm0, [rel vec_a]\n  movdqu xmm1, [rel vec_b]\n  pxor xmm0, xmm1\n  movdqu [rel vec_a], xmm0\n  mov edi, [rel vec_a]\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'Exit code == 85 (0x55)', kind: 'exitCode', expected: 85 }],
  },
  {
    id: 'ch11-gui',
    number: 11,
    title: 'Building GUIs: VGA & Framebuffer',
    level: 'Pro',
    summary: 'Draw colored text directly to VGA memory (0xB8000) and pixels/shapes to the 32-bit RGBA Framebuffer (0x500000).',
    why: 'Every graphical OS, boot menu, and game engine starts by writing pixel values into a memory-mapped framebuffer.',
    how: 'VGA text cells are 2 bytes each: [char, color_attr]. Framebuffer pixels at 0x500000 are 32-bit RGBA (0xAABBGGRR). Switch to the Display tab to see your art live!',
    whenToUse: 'Bare-metal UIs, custom graphics renderers, retro demos, and visual debuggers.',
    keyInstructions: [
      { mnem: 'mov word [0xB8000], ax', desc: 'Plot one colored ASCII character in VGA text mode' },
      { mnem: 'mov dword [0x500000], eax', desc: 'Plot one RGBA pixel in the graphics framebuffer' },
    ],
    sections: [
      {
        heading: 'VGA Color Attribute Byte',
        body: 'Low nibble = foreground (0..15), high nibble = background. 0x1F is bright white text on blue background.',
        code: `mov rbx, 0xB8000\nmov byte [rbx], 'G'\nmov byte [rbx + 1], 0x1F`,
      },
    ],
    challengeTitle: 'Mastery: Draw to VGA Memory',
    challengePrompt: 'Write character \'A\' with color attribute 0x2F (white on green) to VGA address 0xB8000.',
    hint: 'mov byte [0xB8000], \'A\'; mov byte [0xB8001], 0x2F.',
    starterCode: `section .text\nglobal _start\n_start:\n  mov rbx, 0xB8000\n  ; TODO: write 'A' and color 0x2F\n  xor rdi, rdi\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .text\nglobal _start\n_start:\n  mov rbx, 0xB8000\n  mov byte [rbx], 'A'\n  mov byte [rbx + 1], 0x2F\n  xor rdi, rdi\n  mov rax, 60\n  syscall\n`,
    checks: [{ label: 'VGA memory contains drawn cell', kind: 'vgaNonEmpty', expected: 1 }],
  },
  {
    id: 'ch12-hardware',
    number: 12,
    title: 'Hardware Drivers: MMIO, PIO & Peripherals',
    level: 'Pro',
    summary: 'Control LEDs, LCDs, OLEDs, UART, PIT/PIC interrupts, GPIO, PWM, Fan, Sensors, SD Card, and Ethernet straight from NASM.',
    why: 'Embedded firmware and OS kernel drivers talk directly to silicon registers — no frameworks, just reads and writes to documented addresses.',
    how: 'Use mov [0x520020], val for MMIO registers and out port, al / in al, port for x86 PIO ports (like 0x80 LEDs, 0x3F8 COM1 UART, 0x20 PIC).',
    whenToUse: 'Microcontrollers, robotics, device drivers, BIOS/UEFI bring-up, and hardware CTF labs.',
    keyInstructions: [
      { mnem: 'out 0x80, al', desc: 'Write POST byte directly to the 8-LED bar via PIO' },
      { mnem: 'mov [0x520050], al', desc: 'Write ASCII straight into HD44780 16×2 LCD RAM' },
      { mnem: 'mov [0x520101], al', desc: 'Configure PIC Interrupt Mask Register (IMR)' },
    ],
    sections: [
      {
        heading: 'Core Peripheral Quick Map',
        body: 'LEDs: 0x520020 · RGB: 0x520021..23 · 7-Seg: 0x520034 · LCD: 0x520050 · OLED: 0x520400 · PIC: 0x520100 · PIT: 0x520110 · RTC: 0x520120 · GPIO: 0x520140 · PWM: 0x520160 · Scope: 0x520180 · Fan: 0x5201C0 · SD: 0x520200 · ETH: 0x520220.',
      },
    ],
    challengeTitle: 'Final Capstone: Bring Up the Board',
    challengePrompt: 'Light the LED bar (0x520020) with 0xFF and display "PRO" on the 16×2 LCD (0x520050).',
    hint: 'mov byte [0x520020], 0xFF, then write P, R, O to 0x520050..52.',
    starterCode: `section .text\nglobal _start\n_start:\n  ; TODO: turn on all 8 LEDs (0xFF -> 0x520020)\n  ; TODO: print "PRO" on LCD (0x520050..52)\n  xor rdi, rdi\n  mov rax, 60\n  syscall\n`,
    solutionCode: `section .text\nglobal _start\n_start:\n  mov byte [0x520020], 0xFF\n  mov byte [0x520050], 'P'\n  mov byte [0x520051], 'R'\n  mov byte [0x520052], 'O'\n  xor rdi, rdi\n  mov rax, 60\n  syscall\n`,
    checks: [
      { label: 'LED bar == 0xFF', kind: 'hwLeds', expected: 0xff },
      { label: 'LCD contains "PRO"', kind: 'hwLcdContains', expected: 'PRO' },
    ],
  },
];

export function loadAcademyCompleted(): string[] {
  try {
    const raw = localStorage.getItem(ACADEMY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveAcademyCompleted(ids: string[]): void {
  try {
    localStorage.setItem(ACADEMY_STORAGE_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    // ignore storage errors
  }
}

export function runAndGradeAcademy(chapter: AcademyChapter, source: string): AcademyGradeResult {
  const prog = assembleProgram(source, 'nasm');
  const errs = prog.diagnostics.filter((d) => d.severity === 'error');
  if (!prog.ok || errs.length > 0) {
    return {
      passed: false,
      stdout: '',
      exitCode: null,
      steps: 0,
      leds: 0,
      lcd: '',
      regs: {},
      details: [],
      error: errs[0] ? `Line ${errs[0].line}: ${errs[0].message}` : 'Assembly failed.',
    };
  }

  const emu = new X64Emulator(true);
  emu.loadProgram(prog);
  emu.run(new Set(), 50000);

  const snap = emu.getSnapshot();
  const hw = emu.hardware.getSnapshot();
  const vgaHasData = emu.getVgaText().some((b, i) => (i % 2 === 0 && b !== 0 && b !== 0x20));
  const fbHasData = emu.getFramebuffer().some((b) => b !== 0);

  const details = chapter.checks.map((chk) => {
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
      case 'hwLeds': {
        const ok = hw.leds === Number(chk.expected);
        return { label: chk.label, ok, actual: `0x${hw.leds.toString(16).toUpperCase().padStart(2, '0')}` };
      }
      case 'hwLcdContains': {
        const ok = hw.lcdChars.includes(String(chk.expected));
        return { label: chk.label, ok, actual: JSON.stringify(hw.lcdChars.trim()) };
      }
      case 'vgaNonEmpty': {
        return { label: chk.label, ok: vgaHasData, actual: vgaHasData ? 'VGA text drawn' : 'empty' };
      }
      case 'fbNonEmpty': {
        return { label: chk.label, ok: fbHasData, actual: fbHasData ? 'pixels drawn' : 'empty' };
      }
    }
  });

  const passed = snap.status !== 'error' && details.every((d) => d.ok);
  const regs: Record<string, string> = {
    rax: `0x${snap.regs.rax.toString(16)}`,
    rdi: `0x${snap.regs.rdi.toString(16)}`,
    rsi: `0x${snap.regs.rsi.toString(16)}`,
    rdx: `0x${snap.regs.rdx.toString(16)}`,
    rsp: `0x${snap.regs.rsp.toString(16)}`,
  };

  return {
    passed,
    stdout: snap.stdout,
    exitCode: snap.exitCode,
    steps: snap.instructionsExecuted,
    leds: hw.leds,
    lcd: hw.lcdChars.slice(0, 16).trim(),
    regs,
    details,
    error: snap.status === 'error' ? snap.lastError ?? 'Runtime error' : undefined,
  };
}
