import React, { useMemo, useRef } from 'react';
import { AssemblerDialect, Diagnostic } from '../engine/types';

interface AsmEditorProps {
  code: string;
  onChange: (value: string) => void;
  dialect: AssemblerDialect;
  breakpoints: Set<number>;
  onToggleBreakpoint: (line: number) => void;
  currentLine: number | null;
  diagnostics: Diagnostic[];
  onCursorMove?: (line: number, col: number) => void;
}

const INSTRUCTIONS = new Set([
  'mov', 'movabs', 'movzx', 'movsx', 'movsxd', 'lea', 'xchg',
  'push', 'pop', 'pushfq', 'popfq', 'add', 'sub', 'inc', 'dec',
  'neg', 'not', 'mul', 'imul', 'div', 'idiv', 'and', 'or', 'xor',
  'test', 'cmp', 'shl', 'sal', 'shr', 'sar', 'rol', 'ror',
  'jmp', 'je', 'jz', 'jne', 'jnz', 'jl', 'jnge', 'jle', 'jng',
  'jg', 'jnle', 'jge', 'jnl', 'jb', 'jc', 'jnae', 'jbe', 'jna',
  'ja', 'jnbe', 'jae', 'jnc', 'jnb', 'js', 'jns', 'jo', 'jno',
  'jp', 'jpe', 'jnp', 'jpo', 'call', 'ret', 'leave', 'loop',
  'nop', 'hlt', 'int', 'int3', 'syscall', 'cdq', 'cqo', 'cdqe',
  'cbw', 'cwde', 'cmove', 'cmovne', 'cmovl', 'cmovg', 'cmovb',
  'cmova', 'sete', 'setne', 'setl', 'setg', 'setb', 'seta',
  'movq', 'movl', 'movw', 'movb', 'addq', 'addl', 'subq', 'subl',
  'xorq', 'xorl', 'orq', 'andq', 'cmpq', 'cmpl', 'cmpb', 'leaq',
  'pushq', 'popq', 'incq', 'decq', 'imulq', 'shlq', 'shrq', 'sarq',
]);

const DIRECTIVES = new Set([
  'section', 'segment', 'global', 'extern', 'equ', 'db', 'dw', 'dd', 'dq',
  'resb', 'resw', 'resd', 'resq', 'format', 'entry', 'bits', 'align',
  'readable', 'writeable', 'executable', 'rel', 'byte', 'word', 'dword',
  'qword', 'ptr', 'offset',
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
]);

function highlightLine(line: string, dialect: AssemblerDialect): React.ReactNode[] {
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

      if (line[j] === ':') {
        nodes.push(
          <span key={k++} style={{ color: 'var(--syn-label)', fontWeight: 600 }}>
            {word}:
          </span>,
        );
        i = j + 1;
        continue;
      }

      if (word.startsWith('.') && isGas && [
        '.section', '.text', '.data', '.bss', '.rodata', '.globl', '.global',
        '.ascii', '.asciz', '.string', '.byte', '.word', '.long', '.quad',
        '.equ', '.skip', '.space', '.align', '.intel_syntax', '.att_syntax',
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
          <span key={k++} style={{ color: 'var(--syn-reg)' }}>
            {word}
          </span>,
        );
      } else if (INSTRUCTIONS.has(lower)) {
        nodes.push(
          <span key={k++} style={{ color: 'var(--syn-instr)', fontWeight: 500 }}>
            {word}
          </span>,
        );
      } else if (word.startsWith('.')) {
        nodes.push(
          <span key={k++} style={{ color: 'var(--syn-label)' }}>
            {word}
          </span>,
        );
      } else {
        nodes.push(<React.Fragment key={k++}>{word}</React.Fragment>);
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
  onToggleBreakpoint,
  currentLine,
  diagnostics,
  onCursorMove,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const lines = useMemo(() => code.split('\n'), [code]);

  const errorLines = useMemo(() => {
    const map = new Map<number, Diagnostic>();
    for (const d of diagnostics) {
      if (!map.has(d.line) || d.severity === 'error') {
        map.set(d.line, d);
      }
    }
    return map;
  }, [diagnostics]);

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
    if (!onCursorMove) return;
    const pos = target.selectionStart;
    const before = target.value.slice(0, pos);
    const split = before.split('\n');
    onCursorMove(split.length, split[split.length - 1].length + 1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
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
      {/* Gutter: breakpoint toggle + line numbers */}
      <div
        ref={gutterRef}
        className="w-12 shrink-0 overflow-hidden border-r border-[var(--border-hairline)] bg-[var(--bg-elevated)] py-2 font-mono text-[12px] leading-[20px] text-[var(--text-muted)] select-none"
      >
        {lines.map((_, idx) => {
          const lineNo = idx + 1;
          const hasBp = breakpoints.has(lineNo);
          const isCur = currentLine === lineNo;
          const diag = errorLines.get(lineNo);
          return (
            <button
              key={lineNo}
              type="button"
              onClick={() => onToggleBreakpoint(lineNo)}
              title={
                diag
                  ? `${diag.severity.toUpperCase()}: ${diag.message} (click to toggle breakpoint)`
                  : `Toggle breakpoint on line ${lineNo}`
              }
              className={`group flex h-[20px] w-full items-center justify-end gap-1 pr-2 text-right transition-colors hover:bg-[var(--bg-hover)] ${
                isCur
                  ? 'bg-emerald-500/15 text-[var(--state-ok)] font-semibold'
                  : diag?.severity === 'error'
                    ? 'bg-red-500/12 text-[var(--state-err)]'
                    : ''
              }`}
            >
              <span className="flex h-2.5 w-2.5 items-center justify-center">
                {hasBp ? (
                  <span className="h-2 w-2 rounded-full bg-red-500" aria-label="Breakpoint" />
                ) : isCur ? (
                  <span className="text-[10px] leading-none text-[var(--state-ok)]" aria-label="Current instruction">
                    ▸
                  </span>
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
                  isCur
                    ? 'bg-emerald-500/14'
                    : hasBp
                      ? 'bg-red-500/10'
                      : diag?.severity === 'error'
                        ? 'bg-red-500/10 underline decoration-red-500 decoration-wavy underline-offset-2'
                        : ''
                }`}
              >
                {highlightLine(line, dialect)}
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
          onClick={(e) => reportCursor(e.currentTarget)}
          onKeyUp={(e) => reportCursor(e.currentTarget)}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label="x86-64 Assembly Editor"
          className="asm-editor-layer relative z-10 h-full w-full resize-none overflow-auto bg-transparent px-3 py-2 text-transparent caret-[var(--text-primary)] outline-none selection:bg-blue-500/30"
        />
      </div>
    </div>
  );
};
