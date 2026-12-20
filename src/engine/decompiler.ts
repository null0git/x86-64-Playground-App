import { CompiledProgram } from './types';

export interface DecompiledLine {
  sourceLine: number;
  text: string;
  indent: number;
  kind: 'sig' | 'stmt' | 'ctrl' | 'label' | 'comment' | 'syscall';
}

const SYSCALL_SIG: Record<number, (a: Record<string, string>) => string> = {
  0: (a) => `rax = sys_read(${a.rdi ?? 'rdi'}, ${a.rsi ?? 'rsi'}, ${a.rdx ?? 'rdx'});`,
  1: (a) => `sys_write(${a.rdi ?? 'rdi'}, ${a.rsi ?? 'rsi'}, ${a.rdx ?? 'rdx'});`,
  2: (a) => `rax = sys_open(${a.rdi ?? 'rdi'}, ${a.rsi ?? 'rsi'}, ${a.rdx ?? 'rdx'});`,
  3: (a) => `sys_close(${a.rdi ?? 'rdi'});`,
  8: (a) => `rax = sys_lseek(${a.rdi ?? 'rdi'}, ${a.rsi ?? 'rsi'}, ${a.rdx ?? 'rdx'});`,
  9: (a) => `rax = sys_mmap(${a.rdi ?? 'rdi'}, ${a.rsi ?? 'rsi'}, ...);`,
  12: (a) => `rax = sys_brk(${a.rdi ?? 'rdi'});`,
  60: (a) => `return ${a.rdi ?? 'rdi'};  // sys_exit`,
  231: (a) => `exit_group(${a.rdi ?? 'rdi'});`,
};

const COND_OP: Record<string, string> = {
  je: '==', jz: '==',
  jne: '!=', jnz: '!=',
  jl: '<', jnge: '<',
  jle: '<=', jng: '<=',
  jg: '>', jnle: '>',
  jge: '>=', jnl: '>=',
  jb: '< (u)', jc: '< (u)', jnae: '< (u)',
  jbe: '<= (u)', jna: '<= (u)',
  ja: '> (u)', jnbe: '> (u)',
  jae: '>= (u)', jnc: '>= (u)', jnb: '>= (u)',
};

function cleanArg(op: string): string {
  return op.trim().replace(/^rel\s+/i, '');
}

/**
 * Generates clean, readable C-like pseudocode from assembled x86-64/32/16 instructions.
 */
export function decompileProgram(program: CompiledProgram | null): DecompiledLine[] {
  if (!program || program.instructions.length === 0) return [];
  const instrs = program.instructions;
  const addrToLabel = new Map<string, string>();
  program.symbols.forEach((addr, name) => {
    addrToLabel.set(addr.toString(16), name);
  });

  const out: DecompiledLine[] = [];
  let indent = 0;
  let lastCmp: { lhs: string; rhs: string } | null = null;
  const regConst: Record<string, string> = {};
  let inFunc = false;

  for (let i = 0; i < instrs.length; i++) {
    const ins = instrs[i];
    const lbl = addrToLabel.get(ins.address.toString(16));
    if (lbl) {
      if (!lbl.includes('.')) {
        if (inFunc) {
          out.push({ sourceLine: ins.sourceLine, text: '}', indent: 0, kind: 'sig' });
          out.push({ sourceLine: ins.sourceLine, text: '', indent: 0, kind: 'comment' });
        }
        inFunc = true;
        indent = 1;
        out.push({
          sourceLine: ins.sourceLine,
          text: `int64_t ${lbl}(int64_t rdi, int64_t rsi, int64_t rdx, int64_t rcx) {`,
          indent: 0,
          kind: 'sig',
        });
      } else {
        out.push({ sourceLine: ins.sourceLine, text: `${lbl}:`, indent: Math.max(0, indent - 1), kind: 'label' });
      }
      lastCmp = null;
    } else if (!inFunc) {
      inFunc = true;
      indent = 1;
      out.push({ sourceLine: ins.sourceLine, text: 'void _start(void) {', indent: 0, kind: 'sig' });
    }

    const m = ins.mnemonic.toLowerCase();
    const parts = ins.operandsRaw.split(',').map((p) => cleanArg(p)).filter(Boolean);
    const dst = parts[0] ?? '';
    const src = parts[1] ?? '';

    if (m === 'push' && dst === 'rbp') continue;
    if (m === 'mov' && dst === 'rbp' && src === 'rsp') continue;
    if (m === 'pop' && dst === 'rbp') continue;
    if (m === 'leave' || m === 'nop' || m === 'endbr64' || m === 'cli' || m === 'sti') continue;

    if (m === 'mov' || m === 'movq' || m === 'movl' || m === 'movabs' || m === 'movzx' || m === 'movsx') {
      regConst[dst.toLowerCase()] = src;
      out.push({ sourceLine: ins.sourceLine, text: `${dst} = ${src};`, indent, kind: 'stmt' });
    } else if (m === 'lea') {
      const inner = src.replace(/^\[|\]$/g, '');
      regConst[dst.toLowerCase()] = `&(${inner})`;
      out.push({ sourceLine: ins.sourceLine, text: `${dst} = &${inner};`, indent, kind: 'stmt' });
    } else if (m === 'xor' && dst === src) {
      regConst[dst.toLowerCase()] = '0';
      out.push({ sourceLine: ins.sourceLine, text: `${dst} = 0;`, indent, kind: 'stmt' });
    } else if (m === 'add') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} += ${src};`, indent, kind: 'stmt' });
    } else if (m === 'sub') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} -= ${src};`, indent, kind: 'stmt' });
    } else if (m === 'imul' || m === 'mul') {
      out.push({
        sourceLine: ins.sourceLine,
        text: parts.length === 3 ? `${dst} = ${src} * ${parts[2]};` : src ? `${dst} *= ${src};` : `rax *= ${dst};`,
        indent,
        kind: 'stmt',
      });
    } else if (m === 'div' || m === 'idiv') {
      out.push({ sourceLine: ins.sourceLine, text: `rax = rax / ${dst}; rdx = rax % ${dst};`, indent, kind: 'stmt' });
    } else if (m === 'and') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} &= ${src};`, indent, kind: 'stmt' });
    } else if (m === 'or') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} |= ${src};`, indent, kind: 'stmt' });
    } else if (m === 'xor') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} ^= ${src};`, indent, kind: 'stmt' });
    } else if (m === 'shl' || m === 'sal') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} <<= ${src};`, indent, kind: 'stmt' });
    } else if (m === 'shr' || m === 'sar') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} >>= ${src};`, indent, kind: 'stmt' });
    } else if (m === 'inc') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst}++;`, indent, kind: 'stmt' });
    } else if (m === 'dec') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst}--;`, indent, kind: 'stmt' });
    } else if (m === 'neg') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} = -${dst};`, indent, kind: 'stmt' });
    } else if (m === 'not') {
      out.push({ sourceLine: ins.sourceLine, text: `${dst} = ~${dst};`, indent, kind: 'stmt' });
    } else if (m === 'cmp') {
      lastCmp = { lhs: dst, rhs: src };
    } else if (m === 'test') {
      lastCmp = dst === src ? { lhs: dst, rhs: '0' } : { lhs: `(${dst} & ${src})`, rhs: '0' };
    } else if (COND_OP[m]) {
      const cond = lastCmp ? `${lastCmp.lhs} ${COND_OP[m]} ${lastCmp.rhs}` : `cond_${m}`;
      const targetAddr = ins.operands[0]?.label ? program.symbols.get(ins.operands[0].label) : undefined;
      const isBack = targetAddr !== undefined && targetAddr < ins.address;
      out.push({
        sourceLine: ins.sourceLine,
        text: isBack ? `do { /* loop */ } while (${cond}); // goto ${dst}` : `if (${cond}) goto ${dst};`,
        indent,
        kind: 'ctrl',
      });
    } else if (m === 'loop') {
      out.push({ sourceLine: ins.sourceLine, text: `if (--rcx != 0) goto ${dst};`, indent, kind: 'ctrl' });
    } else if (m === 'jmp') {
      out.push({ sourceLine: ins.sourceLine, text: `goto ${dst};`, indent, kind: 'ctrl' });
    } else if (m === 'call') {
      out.push({ sourceLine: ins.sourceLine, text: `rax = ${dst}(rdi, rsi, rdx, rcx);`, indent, kind: 'stmt' });
    } else if (m === 'ret') {
      out.push({ sourceLine: ins.sourceLine, text: `return rax;`, indent, kind: 'ctrl' });
    } else if (m === 'syscall') {
      const rawNr = regConst.rax ?? regConst.eax ?? '';
      const nr = /^0x/i.test(rawNr) ? parseInt(rawNr, 16) : parseInt(rawNr, 10);
      const text = !Number.isNaN(nr) && SYSCALL_SIG[nr]
        ? SYSCALL_SIG[nr](regConst)
        : `syscall(${regConst.rax ?? 'rax'}, ${regConst.rdi ?? 'rdi'}, ${regConst.rsi ?? 'rsi'}, ${regConst.rdx ?? 'rdx'});`;
      out.push({ sourceLine: ins.sourceLine, text, indent, kind: 'syscall' });
    } else if (m === 'int') {
      const text = dst === '0x10'
        ? `bios_putc(al);  // int 0x10`
        : dst === '0x16'
          ? `al = bios_getch();  // int 0x16`
          : dst === '0x80'
            ? `linux_i386_int80(eax, ebx, ecx, edx);`
            : `interrupt(${dst});`;
      out.push({ sourceLine: ins.sourceLine, text, indent, kind: 'syscall' });
    } else {
      out.push({
        sourceLine: ins.sourceLine,
        text: `${ins.repPrefix ? ins.repPrefix + ' ' : ''}${m}(${parts.join(', ')});`,
        indent,
        kind: 'stmt',
      });
    }
  }

  if (inFunc) {
    out.push({ sourceLine: instrs[instrs.length - 1].sourceLine, text: '}', indent: 0, kind: 'sig' });
  }
  return out;
}
