import { CpuMode } from './types';
import { LINUX_SYSCALLS } from './syscallsLinux';

export interface CompletionItem {
  label: string;
  kind: 'instr' | 'reg' | 'symbol' | 'macro' | 'dir';
  detail?: string;
}

const ALL_MNEMONICS: [string, string][] = [
  ['mov', 'Copy src → dst'],
  ['movabs', 'Load 64-bit immediate into reg'],
  ['movzx', 'Zero-extend move'],
  ['movsx', 'Sign-extend move'],
  ['lea', 'Load effective address'],
  ['push', 'Push onto stack'],
  ['pop', 'Pop from stack'],
  ['add', 'Integer add'],
  ['sub', 'Integer subtract'],
  ['inc', 'Increment by 1'],
  ['dec', 'Decrement by 1'],
  ['imul', 'Signed multiply'],
  ['mul', 'Unsigned multiply'],
  ['idiv', 'Signed divide'],
  ['div', 'Unsigned divide'],
  ['and', 'Bitwise AND'],
  ['or', 'Bitwise OR'],
  ['xor', 'Bitwise XOR'],
  ['not', 'Bitwise NOT'],
  ['neg', 'Two’s complement negate'],
  ['shl', 'Shift left'],
  ['shr', 'Logical shift right'],
  ['sar', 'Arithmetic shift right'],
  ['cmp', 'Compare (dst - src)'],
  ['test', 'Bitwise test (dst & src)'],
  ['jmp', 'Unconditional jump'],
  ['je', 'Jump if equal (ZF=1)'],
  ['jne', 'Jump if not equal (ZF=0)'],
  ['jg', 'Jump if greater (signed)'],
  ['jge', 'Jump if ≥ (signed)'],
  ['jl', 'Jump if less (signed)'],
  ['jle', 'Jump if ≤ (signed)'],
  ['ja', 'Jump if above (unsigned)'],
  ['jae', 'Jump if ≥ (unsigned)'],
  ['jb', 'Jump if below (unsigned)'],
  ['jbe', 'Jump if ≤ (unsigned)'],
  ['call', 'Call procedure'],
  ['ret', 'Return from procedure'],
  ['leave', 'Tear down stack frame'],
  ['loop', 'Decrement rcx and loop'],
  ['syscall', 'Linux x86-64 syscall'],
  ['int', 'Software interrupt (0x80 / 0x10)'],
  ['nop', 'No operation'],
  ['hlt', 'Halt CPU'],
  ['cli', 'Clear interrupt flag'],
  ['sti', 'Set interrupt flag'],
  ['cld', 'Clear direction flag'],
  ['rep movsb', 'Repeat byte copy'],
  ['rep stosb', 'Repeat byte fill'],
  ['lodsb', 'Load byte [rsi] → al'],
  ['bswap', 'Reverse byte order'],
  ['popcnt', 'Count set bits'],
  ['cmpxchg', 'Compare and exchange'],
  ['movaps', 'SSE aligned 4×f32 move'],
  ['addps', 'SSE packed 4×f32 add'],
  ['sqrtps', 'SSE packed 4×f32 sqrt'],
  ['sqrtsd', 'SSE scalar f64 sqrt'],
  ['comisd', 'Compare scalar f64'],
  ['cvtsi2sd', 'Convert int → f64'],
  ['cvttsd2si', 'Truncate f64 → int'],
  ['vmovaps', 'AVX2 256-bit aligned move'],
  ['vaddps', 'AVX2 packed 8×f32 add'],
  ['vpxor', 'AVX2 256-bit XOR'],
];

const ALL_REGS = [
  'rax', 'rbx', 'rcx', 'rdx', 'rsi', 'rdi', 'rbp', 'rsp',
  'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15',
  'eax', 'ebx', 'ecx', 'edx', 'esi', 'edi', 'ebp', 'esp',
  'ax', 'bx', 'cx', 'dx', 'si', 'di', 'bp', 'sp',
  'al', 'ah', 'bl', 'bh', 'cl', 'ch', 'dl', 'dh',
  'xmm0', 'xmm1', 'xmm2', 'xmm3', 'ymm0', 'ymm1', 'ymm2', 'ymm3',
];

const ALL_DIRS = [
  'section .text', 'section .data', 'section .bss', 'global _start',
  'org 0x7c00', 'db', 'dw', 'dd', 'dq', 'resb', 'resq', 'equ',
  '%macro', '%endmacro', '%rep', '%endrep', '%define', '%include',
];

export function getCompletions(
  code: string,
  prefix: string,
  limit = 14,
): CompletionItem[] {
  const p = prefix.toLowerCase();
  const items: CompletionItem[] = [];
  const seen = new Set<string>();

  const push = (item: CompletionItem) => {
    const key = item.label.toLowerCase();
    if (seen.has(key)) return;
    if (p && !key.startsWith(p)) return;
    seen.add(key);
    items.push(item);
  };

  // Extract user labels, macros, defines, equs
  for (const raw of code.split('\n')) {
    const t = raw.trim();
    const lbl = t.match(/^([._a-zA-Z][._a-zA-Z0-9]*)\s*:/);
    if (lbl) push({ label: lbl[1], kind: 'symbol', detail: 'label' });
    const mac = t.match(/^%macro\s+([_a-zA-Z][_a-zA-Z0-9]*)/i);
    if (mac) push({ label: mac[1], kind: 'macro', detail: '%macro' });
    const def = t.match(/^%(?:define|assign)\s+([_a-zA-Z][_a-zA-Z0-9]*)/i);
    if (def) push({ label: def[1], kind: 'macro', detail: '%define' });
    const equ = t.match(/^([._a-zA-Z][._a-zA-Z0-9]*)\s+(?:equ|db|dw|dd|dq|resb|resq)\b/i);
    if (equ) push({ label: equ[1], kind: 'symbol', detail: 'data/equ' });
  }

  for (const [mn, desc] of ALL_MNEMONICS) {
    push({ label: mn, kind: 'instr', detail: desc });
  }
  for (const r of ALL_REGS) {
    push({ label: r, kind: 'reg', detail: 'register' });
  }
  for (const d of ALL_DIRS) {
    push({ label: d, kind: 'dir', detail: 'directive' });
  }

  return items.slice(0, limit);
}

const I386_SYSCALLS: Record<number, string> = {
  1: 'sys_exit(ebx=status)',
  3: 'sys_read(ebx=fd, ecx=buf, edx=count)',
  4: 'sys_write(ebx=fd, ecx=buf, edx=count)',
  5: 'sys_open(ebx=path, ecx=flags, edx=mode)',
  6: 'sys_close(ebx=fd)',
  19: 'sys_lseek(ebx=fd, ecx=offset, edx=whence)',
  45: 'sys_brk(ebx=addr)',
};

export function getSyscallHint(
  code: string,
  cursorLine: number,
  cpuMode: CpuMode = 'x86-64',
): string | null {
  const lines = code.split('\n');
  const cur = (lines[cursorLine - 1] ?? '').trim().toLowerCase();
  if (!cur.includes('syscall') && !cur.includes('int 0x80') && !cur.includes('int 0x10') && !cur.includes('int 0x16')) {
    return null;
  }

  if (cur.includes('int 0x10')) {
    return 'BIOS Video int 0x10: ah=0x0E teletype (al=char) → prints to Terminal & VGA 0xB8000';
  }
  if (cur.includes('int 0x16')) {
    return 'BIOS Keyboard int 0x16: ah=0x00 wait key → returns ASCII in al';
  }

  // Scan up to 8 lines upward for mov rax/eax, <num>
  let num: number | null = null;
  for (let i = cursorLine - 2; i >= Math.max(0, cursorLine - 9); i--) {
    const l = lines[i].trim().toLowerCase();
    const m = l.match(/mov(?:q|l)?\s+(?:%?[er]ax|\$?(\d+|0x[0-9a-f]+))\s*,\s*(?:%?[er]ax|\$?(\d+|0x[0-9a-f]+))/);
    if (m) {
      const rawNum = m[1] ?? m[2];
      if (rawNum) {
        num = rawNum.startsWith('0x') ? parseInt(rawNum, 16) : parseInt(rawNum, 10);
        break;
      }
    }
  }

  if (cur.includes('int 0x80') || cpuMode === 'x86-32') {
    if (num !== null && I386_SYSCALLS[num]) {
      return `int 0x80 #${num}: ${I386_SYSCALLS[num]}`;
    }
    return 'Linux i386 int 0x80: eax=nr (1=exit, 3=read, 4=write, 5=open, 6=close) · ebx, ecx, edx';
  }

  if (num !== null) {
    const found = LINUX_SYSCALLS.find((sc) => sc.num === num);
    if (found) {
      const args = found.args && found.args.length > 0 ? found.args : 'none';
      return `syscall #${found.num} ${found.name}(${args})`;
    }
  }
  return 'Linux x86-64 syscall: rax=nr · rdi, rsi, rdx, r10, r8, r9';
}
