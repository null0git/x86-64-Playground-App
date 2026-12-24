import React, { useMemo, useRef } from 'react';
import { AssemblerDialect, CpuMode, Diagnostic, GP_REGISTERS, RegisterName } from '../engine/types';
import { CompletionItem, getCompletions, getSyscallHint } from '../engine/autocomplete';
import { extractLineMnemonic, getMnemonicSupport, MnemonicSupportInfo } from '../engine/supportMatrix';

interface AsmEditorProps {
  code: string;
  onChange: (value: string) => void;
  dialect: AssemblerDialect;
  cpuMode?: CpuMode;
  breakpoints: Set<number>;
  breakpointConditions?: Record<number, string>;
  onToggleBreakpoint: (line: number) => void;
  currentLine: number | null;
  coveredLines?: number[];
  diagnostics: Diagnostic[];
  ghostAnnotation?: { line: number; text: string } | null;
  regs?: Record<RegisterName, bigint>;
  onCursorMove?: (line: number, col: number) => void;
  onRunToLine?: (line: number) => void;
  focusLineRequest?: { line: number; seq: number } | null;
  onRenameSymbol?: (oldName: string, newName: string) => void;
}

const INSTRUCTIONS = new Set([
  'mov', 'movabs', 'movzx', 'movsx', 'movsxd', 'lea', 'xchg',
  'push', 'pop', 'pushfq', 'popfq', 'add', 'sub', 'inc', 'dec',
  'neg', 'not', 'mul', 'imul', 'div', 'idiv', 'and', 'or', 'xor',
  'test', 'cmp', 'shl', 'sal', 'shr', 'sar', 'rol', 'ror', 'rcl', 'rcr',
  'jmp', 'je', 'jz', 'jne', 'jnz', 'jl', 'jnge', 'jle', 'jng',
  'jg', 'jnle', 'jge', 'jnl', 'jb', 'jc', 'jnae', 'jbe', 'jna',
  'ja', 'jnbe', 'jae', 'jnc', 'jnb', 'js', 'jns', 'jo', 'jno',
  'jp', 'jpe', 'jnp', 'jpo', 'call', 'ret', 'leave', 'loop',
  'nop', 'hlt', 'int', 'int3', 'syscall', 'cdq', 'cqo', 'cdqe',
  'cbw', 'cwde', 'cmove', 'cmovz', 'cmovne', 'cmovnz', 'cmovl', 'cmovnge',
  'cmovle', 'cmovng', 'cmovg', 'cmovnle', 'cmovge', 'cmovnl', 'cmovb',
  'cmovnae', 'cmovc', 'cmovbe', 'cmovna', 'cmova', 'cmovnbe', 'cmovae',
  'cmovnb', 'cmovnc', 'cmovs', 'cmovns', 'cmovo', 'cmovno', 'cmovp',
  'cmovpe', 'cmovnp', 'cmovpo', 'sete', 'setne', 'setl', 'setg', 'setb', 'seta',
  'movq', 'movl', 'movw', 'movb', 'addq', 'addl', 'subq', 'subl',
  'xorq', 'xorl', 'orq', 'andq', 'cmpq', 'cmpl', 'cmpb', 'leaq',
  'pushq', 'popq', 'incq', 'decq', 'imulq', 'shlq', 'shrq', 'sarq',
  'rep', 'repe', 'repz', 'repne', 'repnz', 'cld', 'std',
  'movsb', 'movsw', 'movsd', 'movsq', 'stosb', 'stosw', 'stosd', 'stosq',
  'cmpsb', 'scasb', 'bswap', 'popcnt', 'tzcnt', 'lzcnt', 'cmpxchg',
  'movaps', 'movups', 'movdqa', 'movdqu', 'addps', 'subps', 'mulps', 'divps',
  'addsd', 'subsd', 'mulsd', 'divsd', 'pxor', 'xorps', 'por', 'pand',
  'paddd', 'psubd', 'pcmpeqd',
  'movss', 'addss', 'subss', 'mulss', 'divss', 'comiss', 'ucomiss', 'comisd', 'ucomisd',
  'cmpps', 'shufps', 'sqrtps', 'sqrtsd', 'cvtsi2sd', 'cvttsd2si',
  'vmovaps', 'vaddps', 'vsubps', 'vmulps', 'vdivps', 'vpxor', 'vxorps',
]);

const DIRECTIVES = new Set([
  'section', 'segment', 'global', 'extern', 'equ', 'db', 'dw', 'dd', 'dq',
  'resb', 'resw', 'resd', 'resq', 'format', 'entry', 'bits', 'align',
  'readable', 'writeable', 'executable', 'rel', 'byte', 'word', 'dword',
  'qword', 'xmmword', 'ymmword', 'yword', 'ptr', 'offset',
]);

const REGISTERS = new Set([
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

function highlightLine(
  line: string,
  dialect: AssemblerDialect,
  activeWord?: string | null,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let k = 0;
  const isGas = dialect === 'gas-att' || dialect === 'gas-intel';

  while (i < line.length) {
    const ch = line[i];

    // Comments
    if (ch === ';' || (isGas && ch === '#') || (ch === '/' && line[i + 1] === '/')) {
      nodes.push(
        <span key={k++} style={{ color: 'var(--syn-comment)' }}>
          {line.slice(i)}
        </span>,
      );
      break;
    }

    // String literals
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      nodes.push(
        <span key={k++} style={{ color: 'var(--syn-str)' }}>
          {line.slice(i, j)}
        </span>,
      );
      i = j;
      continue;
    }

    // AT&T register (%rax) or immediate ($1)
    if (ch === '%' && /[a-zA-Z]/.test(line[i + 1] || '')) {
      let j = i + 1;
      while (j < line.length && /[a-zA-Z0-9]/.test(line[j])) j++;
      nodes.push(
        <span key={k++} style={{ color: 'var(--syn-reg)' }}>
          {line.slice(i, j)}
        </span>,
      );
      i = j;
      continue;
    }

    if (ch === '$' && /[0-9a-zA-Z_-]/.test(line[i + 1] || '')) {
      let j = i + 1;
      while (j < line.length && /[0-9a-zA-Z_.]/.test(line[j])) j++;
      nodes.push(
        <span key={k++} style={{ color: 'var(--syn-num)' }}>
          {line.slice(i, j)}
        </span>,
      );
      i = j;
      continue;
    }

    // Numbers (hex / binary / decimal)
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[0-9a-fA-FxXbBhH_]/.test(line[j])) j++;
      nodes.push(
        <span key={k++} style={{ color: 'var(--syn-num)' }}>
          {line.slice(i, j)}
        </span>,
      );
      i = j;
      continue;
    }

    // Identifiers, labels, directives, instructions, registers
    if (/[._a-zA-Z]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[._a-zA-Z0-9]/.test(line[j])) j++;
      const word = line.slice(i, j);
      const lower = word.toLowerCase();

      const isMatch = activeWord && activeWord.length >= 2 && word === activeWord;
      const wrap = (node: React.ReactNode) =>
        isMatch ? (
          <mark
            key={k++}
            className="bg-amber-400/25 text-inherit rounded-[1px] ring-1 ring-amber-400/40"
          >
            {node}
          </mark>
        ) : (
          node
        );

      if (line[j] === ':') {
        nodes.push(
          wrap(
            <span key={k++} style={{ color: 'var(--syn-label)', fontWeight: 600 }}>
              {word}:
            </span>,
          ),
        );
        i = j + 1;
        continue;
      }

      if (word.startsWith('.') && isGas && [
        '.section', '.text', '.data', '.bss', '.rodata', '.globl', '.global',
        '.ascii', '.asciz', '.string', '.byte', '.word', '.long', '.quad',
        '.equ', '.skip', '.space', '.align', '.intel_syntax', '.att_syntax',
        '.include',
      ].includes(lower)) {
        nodes.push(
          <span key={k++} style={{ color: 'var(--syn-dir)' }}>
            {word}
          </span>,
        );
      } else if (DIRECTIVES.has(lower)) {
        nodes.push(
          <span key={k++} style={{ color: 'var(--syn-dir)' }}>
            {word}
          </span>,
        );
      } else if (REGISTERS.has(lower)) {
        nodes.push(
          wrap(
            <span key={k++} style={{ color: 'var(--syn-reg)' }}>
              {word}
            </span>,
          ),
        );
      } else if (INSTRUCTIONS.has(lower)) {
        nodes.push(
          <span key={k++} style={{ color: 'var(--syn-instr)', fontWeight: 500 }}>
            {word}
          </span>,
        );
      } else if (word.startsWith('.')) {
        nodes.push(
          wrap(
            <span key={k++} style={{ color: 'var(--syn-label)' }}>
              {word}
            </span>,
          ),
        );
      } else {
        nodes.push(wrap(<React.Fragment key={k++}>{word}</React.Fragment>));
      }
      i = j;
      continue;
    }

    nodes.push(<React.Fragment key={k++}>{ch}</React.Fragment>);
    i++;
  }

  return nodes.length > 0 ? nodes : [' '];
}

export const AsmEditor: React.FC<AsmEditorProps> = ({
  code,
  onChange,
  dialect,
  breakpoints,
  breakpointConditions,
  onToggleBreakpoint,
  currentLine,
  coveredLines,
  diagnostics,
  onCursorMove,
  onRunToLine,
  focusLineRequest,
  onRenameSymbol,
  cpuMode = 'x86-64',
  ghostAnnotation,
  regs,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [activeWord, setActiveWord] = React.useState<string | null>(null);
  const [hoverReg, setHoverReg] = React.useState<{ name: RegisterName; value: string } | null>(null);
  const [cursorLine, setCursorLine] = React.useState<number>(1);
  const [renameTarget, setRenameTarget] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState('');
  const [acOpen, setAcOpen] = React.useState(false);
  const [acItems, setAcItems] = React.useState<CompletionItem[]>([]);
  const [acIdx, setAcIdx] = React.useState(0);
  const [acRange, setAcRange] = React.useState<{ start: number; end: number }>({ start: 0, end: 0 });

  const lines = useMemo(() => code.split('\n'), [code]);

  const lineSupport = useMemo(() => {
    const map = new Map<number, MnemonicSupportInfo>();
    for (let i = 0; i < lines.length; i++) {
      const mn = extractLineMnemonic(lines[i], dialect);
      if (!mn) continue;
      const info = getMnemonicSupport(mn, dialect);
      if (info.status === 'emulated' || info.status === 'native-only') {
        map.set(i + 1, info);
      }
    }
    return map;
  }, [lines, dialect]);
  const coveredSet = useMemo(() => new Set(coveredLines ?? []), [coveredLines]);
  const syscallHint = useMemo(() => getSyscallHint(code, cursorLine, cpuMode), [code, cursorLine, cpuMode]);

  // Index label, %macro, %define, and equ definitions for instant Ctrl+Click Go-to-Definition
  const symbolDefLines = useMemo(() => {
    const map = new Map<string, number>();
    lines.forEach((raw, idx) => {
      const lineNo = idx + 1;
      const t = raw.trim();
      const lbl = t.match(/^([._a-zA-Z][._a-zA-Z0-9]*)\s*:/);
      if (lbl) map.set(lbl[1], lineNo);
      const mac = t.match(/^%(?:macro|define|assign)\s+([_a-zA-Z][_a-zA-Z0-9]*)/i);
      if (mac) map.set(mac[1], lineNo);
      const equ = t.match(/^([._a-zA-Z][._a-zA-Z0-9]*)\s+(?:equ|db|dw|dd|dq|resb|resw|resd|resq)\b/i);
      if (equ) map.set(equ[1], lineNo);
    });
    return map;
  }, [lines]);

  const errorLines = useMemo(() => {
    const map = new Map<number, Diagnostic>();
    for (const d of diagnostics) {
      if (!map.has(d.line) || d.severity === 'error') {
        map.set(d.line, d);
      }
    }
    return map;
  }, [diagnostics]);

  const jumpToLine = (lineNo: number) => {
    const clamped = Math.max(1, Math.min(lines.length, lineNo));
    const ta = textareaRef.current;
    if (!ta) return;
    let offset = 0;
    for (let i = 0; i < clamped - 1; i++) offset += lines[i].length + 1;
    ta.focus();
    ta.setSelectionRange(offset, offset);
    const targetTop = Math.max(0, (clamped - 4) * 20);
    ta.scrollTop = targetTop;
    if (preRef.current) preRef.current.scrollTop = targetTop;
    if (gutterRef.current) gutterRef.current.scrollTop = targetTop;
    onCursorMove?.(clamped, 1);
  };

  React.useEffect(() => {
    if (focusLineRequest) {
      jumpToLine(focusLineRequest.line);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusLineRequest?.seq]);

  const wordAtCursor = (text: string, pos: number): string | null => {
    let l = pos;
    let r = pos;
    while (l > 0 && /[._a-zA-Z0-9]/.test(text[l - 1])) l--;
    while (r < text.length && /[._a-zA-Z0-9]/.test(text[r])) r++;
    const w = text.slice(l, r);
    return /^[._a-zA-Z][._a-zA-Z0-9]*$/.test(w) && !REGISTERS.has(w.toLowerCase()) && !INSTRUCTIONS.has(w.toLowerCase())
      ? w
      : null;
  };

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (preRef.current) {
      preRef.current.scrollTop = el.scrollTop;
      preRef.current.scrollLeft = el.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = el.scrollTop;
    }
  };

  const reportCursor = (target: HTMLTextAreaElement) => {
    const pos = target.selectionStart;
    const w = wordAtCursor(target.value, pos);
    setActiveWord(w);
    // Quick register value preview
    if (regs) {
      let l = pos;
      let r = pos;
      while (l > 0 && /[a-zA-Z0-9]/.test(target.value[l - 1])) l--;
      while (r < target.value.length && /[a-zA-Z0-9]/.test(target.value[r])) r++;
      const tok = target.value.slice(l, r).toLowerCase();
      if (GP_REGISTERS.includes(tok as RegisterName)) {
        const v = regs[tok as RegisterName];
        setHoverReg({ name: tok as RegisterName, value: `0x${v.toString(16)} (${BigInt.asIntN(64, v).toString()})` });
      } else {
        setHoverReg(null);
      }
    }
    const before = target.value.slice(0, pos);
    const split = before.split('\n');
    setCursorLine(split.length);
    if (onCursorMove) {
      onCursorMove(split.length, split[split.length - 1].length + 1);
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    setAcOpen(false);
    reportCursor(ta);
    if (e.ctrlKey || e.metaKey) {
      const w = wordAtCursor(ta.value, ta.selectionStart);
      if (w && symbolDefLines.has(w)) {
        e.preventDefault();
        jumpToLine(symbolDefLines.get(w)!);
      }
    }
  };

  const applyCompletion = (item: CompletionItem) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const next = code.slice(0, acRange.start) + item.label + code.slice(acRange.end);
    onChange(next);
    setAcOpen(false);
    const caret = acRange.start + item.label.length;
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = caret;
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (acOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAcIdx((i) => (i + 1) % Math.max(1, acItems.length));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAcIdx((i) => (i - 1 + acItems.length) % Math.max(1, acItems.length));
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        if (acItems[acIdx]) applyCompletion(acItems[acIdx]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAcOpen(false);
        return;
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      const ta = e.currentTarget;
      const pos = ta.selectionStart;
      let start = pos;
      while (start > 0 && /[._%a-zA-Z0-9]/.test(code[start - 1])) start--;
      const prefix = code.slice(start, pos);
      const list = getCompletions(code, prefix, 14);
      if (list.length > 0) {
        setAcItems(list);
        setAcIdx(0);
        setAcRange({ start, end: pos });
        setAcOpen(true);
      }
      return;
    }
    if (e.key === 'F2') {
      const w = wordAtCursor(code, e.currentTarget.selectionStart);
      if (w && symbolDefLines.has(w) && onRenameSymbol) {
        e.preventDefault();
        setRenameTarget(w);
        setRenameDraft(w);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'F10' && onRunToLine) {
      e.preventDefault();
      const before = e.currentTarget.value.slice(0, e.currentTarget.selectionStart);
      onRunToLine(before.split('\n').length);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = code.slice(0, start) + '    ' + code.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 4;
      });
    } else if (e.key === 'Enter') {
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const lineStart = code.lastIndexOf('\n', start - 1) + 1;
      const curLine = code.slice(lineStart, start);
      const indentMatch = curLine.match(/^(\s+)/);
      const extraIndent = /:\s*$/.test(curLine) ? '    ' : '';
      const indent = (indentMatch ? indentMatch[1] : '') + extraIndent;
      if (indent) {
        e.preventDefault();
        const next = code.slice(0, start) + '\n' + indent + code.slice(ta.selectionEnd);
        onChange(next);
        requestAnimationFrame(() => {
          ta.selectionStart = ta.selectionEnd = start + 1 + indent.length;
        });
      }
    }
  };

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-[var(--bg-surface)] select-text">
      {/* Inline F2 Rename Symbol bar */}
      {renameTarget && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const next = renameDraft.trim();
            if (next && next !== renameTarget && onRenameSymbol) {
              onRenameSymbol(renameTarget, next);
            }
            setRenameTarget(null);
          }}
          className="absolute right-10 top-2 z-30 flex items-center gap-1.5 border border-[var(--accent)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] shadow-lg"
        >
          <span className="font-mono text-[var(--text-muted)]">Rename {renameTarget} →</span>
          <input
            type="text"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setRenameTarget(null)}
            className="w-28 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)] outline-none"
          />
          <button
            type="submit"
            className="bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-medium text-white"
          >
            Apply
          </button>
        </form>
      )}

      {/* Gutter: coverage bar + breakpoint toggle + line numbers */}
      <div
        ref={gutterRef}
        className="w-12 shrink-0 overflow-hidden border-r border-[var(--border-hairline)] bg-[var(--bg-elevated)] py-2 font-mono text-[12px] leading-[20px] text-[var(--text-muted)] select-none"
      >
        {lines.map((_, idx) => {
          const lineNo = idx + 1;
          const hasBp = breakpoints.has(lineNo);
          const bpCond = breakpointConditions?.[lineNo]?.trim();
          const isCur = currentLine === lineNo;
          const isCovered = coveredSet.has(lineNo);
          const diag = errorLines.get(lineNo);
          const sup = lineSupport.get(lineNo);
          const supHint = sup ? ` · ${sup.mnemonic.toUpperCase()}: ${sup.status}` : '';
          return (
            <button
              key={lineNo}
              type="button"
              onClick={() => onToggleBreakpoint(lineNo)}
              title={
                diag
                  ? `${diag.severity.toUpperCase()}: ${diag.message}${supHint} (click to toggle breakpoint)`
                  : bpCond
                    ? `Conditional breakpoint: ${bpCond}${supHint} (edit in Watch tab)`
                    : isCovered
                      ? `Line ${lineNo} executed${supHint} (click to toggle breakpoint · Ctrl+F10 run to cursor)`
                      : `Line ${lineNo}${supHint} · Click to toggle breakpoint · F2 rename`
              }
              className={`group flex h-[20px] w-full items-center justify-end gap-1 pr-2 text-right transition-colors hover:bg-[var(--bg-hover)] ${
                isCovered && !isCur ? 'border-l-2 border-l-emerald-500/70' : 'border-l-2 border-l-transparent'
              } ${
                isCur
                  ? 'bg-emerald-500/15 text-[var(--state-ok)] font-semibold'
                  : diag?.severity === 'error'
                    ? 'bg-red-500/12 text-[var(--state-err)]'
                    : ''
              }`}
            >
              <span className="flex h-2.5 w-2.5 items-center justify-center">
                {diag?.severity === 'error' ? (
                  <span
                    className="text-[10px] font-bold leading-none text-red-500"
                    aria-label="Error"
                  >
                    ×
                  </span>
                ) : hasBp ? (
                  <span
                    className={`h-2 w-2 rounded-full ${bpCond ? 'bg-amber-400' : 'bg-red-500'}`}
                    aria-label={bpCond ? 'Conditional breakpoint' : 'Breakpoint'}
                  />
                ) : isCur ? (
                  <span className="text-[10px] leading-none text-[var(--state-ok)]" aria-label="Current instruction">
                    ▸
                  </span>
                ) : sup?.status === 'native-only' ? (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-amber-400/80"
                    aria-label="Native-only instruction"
                  />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500/0 transition-colors group-hover:bg-red-500/40" />
                )}
              </span>
              <span className="tabular-nums">{lineNo}</span>
            </button>
          );
        })}
      </div>

      {/* Editor surface */}
      <div className="relative flex-1 overflow-hidden">
        {/* Highlighted code layer */}
        <pre
          ref={preRef}
          aria-hidden="true"
          className="asm-editor-layer pointer-events-none absolute inset-0 m-0 overflow-hidden px-3 py-2 text-[var(--text-primary)]"
        >
          {lines.map((line, idx) => {
            const lineNo = idx + 1;
            const isCur = currentLine === lineNo;
            const hasBp = breakpoints.has(lineNo);
            const diag = errorLines.get(lineNo);
            return (
              <div
                key={lineNo}
                className={`-mx-3 h-[20px] px-3 ${
                  diag?.severity === 'error'
                    ? 'bg-red-500/18 underline decoration-red-500 decoration-wavy underline-offset-[3px]'
                    : isCur
                      ? 'bg-emerald-500/14'
                      : hasBp
                        ? 'bg-red-500/10'
                        : diag?.severity === 'warning'
                          ? 'bg-amber-500/10 underline decoration-amber-400/80 decoration-dotted underline-offset-[3px]'
                          : ''
                }`}
              >
                {highlightLine(line, dialect, activeWord)}
                {lineSupport.get(lineNo)?.status === 'native-only' && (
                  <span className="ml-3 font-mono text-[10px] text-amber-400/85 select-none">
                    [native-only]
                  </span>
                )}
                {ghostAnnotation && ghostAnnotation.line === lineNo && (
                  <span className="ml-4 font-mono italic text-[11px] text-emerald-400/75 select-none">
                    ; {ghostAnnotation.text}
                  </span>
                )}
              </div>
            );
          })}
        </pre>

        {/* Editable textarea layer */}
        <textarea
          ref={textareaRef}
          value={code}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          onClick={handleClick}
          onKeyUp={(e) => reportCursor(e.currentTarget)}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label="x86-64 Assembly Editor"
          className="asm-editor-layer relative z-10 h-full w-full resize-none overflow-auto bg-transparent px-3 py-2 text-transparent caret-[var(--text-primary)] outline-none selection:bg-blue-500/30"
        />
      </div>

      {/* Compact live execution-path minimap */}
      <div
        className="relative hidden sm:flex w-6 shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 py-1 cursor-pointer select-none"
        title="Execution-path minimap (click to jump)"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const pct = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
          jumpToLine(Math.floor(pct * lines.length) + 1);
        }}
      >
        {lines.map((line, idx) => {
          const lineNo = idx + 1;
          const isCur = currentLine === lineNo;
          const hasBp = breakpoints.has(lineNo);
          const isCov = coveredSet.has(lineNo);
          const hasErr = errorLines.get(lineNo)?.severity === 'error';
          const lenPct = Math.min(100, Math.max(12, Math.round((line.trim().length / 44) * 100)));
          const color = hasErr
            ? 'bg-red-500'
            : isCur
              ? 'bg-emerald-400'
              : hasBp
                ? 'bg-amber-400'
                : isCov
                  ? 'bg-emerald-500/45'
                  : line.trim().length > 0
                    ? 'bg-[var(--text-muted)]/25'
                    : 'bg-transparent';
          return (
            <div key={lineNo} className="flex-1 min-h-[2px] max-h-[5px] px-[3px] flex items-center">
              <div className={`h-[2px] ${color}`} style={{ width: `${lenPct}%` }} />
            </div>
          );
        })}
      </div>

      {/* Ctrl+Space Autocomplete Popup */}
      {acOpen && acItems.length > 0 && (
        <div className="absolute left-16 top-10 z-30 w-64 max-h-56 overflow-auto border border-[var(--accent)] bg-[var(--bg-elevated)] shadow-2xl font-mono text-[11px]">
          {acItems.map((it, idx) => (
            <button
              key={it.label + idx}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                applyCompletion(it);
              }}
              className={`flex w-full items-center justify-between gap-2 px-2 py-1 text-left ${
                idx === acIdx
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <span className="font-semibold truncate">{it.label}</span>
              <span className="shrink-0 text-[9.5px] opacity-75">{it.detail ?? it.kind}</span>
            </button>
          ))}
        </div>
      )}

      {/* Syscall / Register inline hint pill (hidden when bottom error banner is showing) */}
      {!diagnostics.some((d) => d.severity === 'error') && (syscallHint || hoverReg) && (
        <div className="pointer-events-none absolute bottom-1 right-8 z-20 flex items-center gap-2">
          {hoverReg && (
            <span className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/95 px-2 py-0.5 font-mono text-[10.5px] text-sky-300 shadow">
              {hoverReg.name} = {hoverReg.value}
            </span>
          )}
          {syscallHint && (
            <span className="border border-[var(--accent)]/50 bg-[var(--bg-elevated)]/95 px-2 py-0.5 font-mono text-[10.5px] text-emerald-300 shadow">
              {syscallHint}
            </span>
          )}
        </div>
      )}

      {/* Compact inline diagnostic bar showing exact error & fix hint */}
      {(() => {
        const firstErr = diagnostics.find((d) => d.severity === 'error');
        if (!firstErr) return null;
        const errCount = diagnostics.filter((d) => d.severity === 'error').length;
        return (
          <button
            type="button"
            onClick={() => jumpToLine(firstErr.line)}
            title="Click to jump to error line"
            className="absolute bottom-1 left-12 right-8 z-20 flex items-center gap-2 border border-red-500/60 bg-red-950/95 px-2.5 py-1 text-left font-mono text-[11px] text-red-200 shadow-lg hover:bg-red-900/95"
          >
            <span className="shrink-0 font-bold text-red-400">
              {errCount} {errCount === 1 ? 'ERROR' : 'ERRORS'}
            </span>
            <span className="shrink-0 tabular-nums text-red-300">L{firstErr.line}:</span>
            <span className="truncate">{firstErr.message}</span>
          </button>
        );
      })()}
    </div>
  );
};
