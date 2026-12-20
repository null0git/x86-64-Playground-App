import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { decompileProgram } from '../engine/decompiler';
import { CompiledProgram } from '../engine/types';

interface DecompilerPanelProps {
  program: CompiledProgram | null;
  activeLine?: number;
  onJumpToLine: (line: number) => void;
}

export const DecompilerPanel: React.FC<DecompilerPanelProps> = ({
  program,
  activeLine,
  onJumpToLine,
}) => {
  const [copied, setCopied] = useState(false);
  const lines = useMemo(() => decompileProgram(program), [program]);

  const handleCopy = async () => {
    if (!lines.length) return;
    const text = lines.map((l) => `${'  '.repeat(l.indent)}${l.text}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  const kindColor = (kind: string) => {
    switch (kind) {
      case 'sig':
        return 'font-semibold text-sky-400';
      case 'ctrl':
        return 'text-amber-400';
      case 'syscall':
        return 'text-emerald-400';
      case 'label':
        return 'text-[var(--syn-label)]';
      case 'comment':
        return 'text-[var(--syn-comment)]';
      default:
        return 'text-[var(--text-primary)]';
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)]">
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
        <span>C-like Pseudocode (Offline Decompiler)</span>
        <button
          type="button"
          onClick={handleCopy}
          disabled={!lines.length}
          className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
        >
          {copied ? <Check className="h-3 w-3 text-[var(--state-ok)]" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy C'}
        </button>
      </div>

      <div className="flex-1 overflow-auto bg-[var(--bg-terminal)] p-2 font-mono text-[11.5px] leading-[19px]">
        {lines.length === 0 ? (
          <div className="p-2 text-xs text-[var(--text-muted)]">
            Assemble a valid program to lift its instructions into readable C-like pseudocode.
          </div>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, i) => {
                const isActive = activeLine !== undefined && activeLine === line.sourceLine && line.text.trim() !== '';
                return (
                  <tr
                    key={`${i}-${line.sourceLine}`}
                    onClick={() => line.sourceLine > 0 && onJumpToLine(line.sourceLine)}
                    title={line.sourceLine > 0 ? `Jump to assembly line ${line.sourceLine}` : undefined}
                    className={`cursor-pointer hover:bg-[var(--bg-hover)]/45 ${
                      isActive ? 'bg-emerald-500/15' : ''
                    }`}
                  >
                    <td className="w-9 select-none pr-3 text-right text-[10.5px] text-[var(--text-muted)] tabular-nums">
                      {line.sourceLine > 0 ? line.sourceLine : ''}
                    </td>
                    <td className={`whitespace-pre ${kindColor(line.kind)}`}>
                      {'  '.repeat(line.indent)}
                      {line.text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
