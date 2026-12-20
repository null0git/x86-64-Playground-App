import React, { useMemo, useState } from 'react';
import { AssembledInstruction, CompiledProgram } from '../engine/types';
import { formatHex64 } from '../engine/emulator';

interface EncodingPanelProps {
  program: CompiledProgram | null;
  currentRip: bigint;
  onJumpToLine: (line: number) => void;
}

const fmtByte = (b: number) => b.toString(16).toUpperCase().padStart(2, '0');
const fmtBits = (b: number) => b.toString(2).padStart(8, '0');

export const EncodingPanel: React.FC<EncodingPanelProps> = ({
  program,
  currentRip,
  onJumpToLine,
}) => {
  const instructions = useMemo(() => program?.instructions ?? [], [program]);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const activeIdx = useMemo(() => {
    if (selectedIdx !== null && selectedIdx < instructions.length) return selectedIdx;
    const atRip = instructions.findIndex((i) => i.address === currentRip);
    return atRip >= 0 ? atRip : 0;
  }, [selectedIdx, instructions, currentRip]);

  const instr: AssembledInstruction | undefined = instructions[activeIdx];
  const enc = instr?.encoding;

  if (!instr || !enc) {
    return (
      <div className="p-3 text-xs text-[var(--text-muted)]">
        Assemble a program to inspect exact REX / ModR/M / SIB / Disp / Imm byte encodings.
      </div>
    );
  }

  const sections: { label: string; bytes: number[]; color: string }[] = [
    { label: 'Prefix / VEX', bytes: enc.prefix, color: 'border-violet-500/50 bg-violet-500/15 text-violet-300' },
    { label: 'REX', bytes: enc.rex !== null ? [enc.rex] : [], color: 'border-amber-500/50 bg-amber-500/15 text-amber-300' },
    { label: 'Opcode', bytes: enc.opcode, color: 'border-sky-500/50 bg-sky-500/15 text-sky-300' },
    { label: 'ModR/M', bytes: enc.modrm !== null ? [enc.modrm] : [], color: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300' },
    { label: 'SIB', bytes: enc.sib !== null ? [enc.sib] : [], color: 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300' },
    { label: 'Disp', bytes: enc.disp, color: 'border-orange-500/50 bg-orange-500/15 text-orange-300' },
    { label: 'Imm', bytes: enc.imm, color: 'border-rose-500/50 bg-rose-500/15 text-rose-300' },
  ].filter((sec) => sec.bytes.length > 0);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Top selector list (compact) */}
      <div className="max-h-[42%] shrink-0 overflow-auto border-b border-[var(--border-hairline)] font-mono text-[11px]">
        {instructions.map((ins, idx) => {
          const hex = Array.from(ins.bytes).map(fmtByte).join(' ');
          const isSel = idx === activeIdx;
          const isCur = ins.address === currentRip;
          return (
            <button
              key={ins.address.toString()}
              type="button"
              onClick={() => {
                setSelectedIdx(idx);
                onJumpToLine(ins.sourceLine);
              }}
              className={`flex w-full items-center gap-2 border-b border-[var(--border-hairline)]/40 px-2 py-0.5 text-left hover:bg-[var(--bg-hover)] ${
                isSel ? 'bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              <span className={`w-16 shrink-0 tabular-nums ${isCur ? 'text-emerald-400 font-semibold' : 'text-[var(--text-muted)]'}`}>
                {formatHex64(ins.address, 6).replace(/^0x/, '')}
              </span>
              <span className="w-32 shrink-0 truncate text-[var(--text-muted)]">{hex}</span>
              <span className="flex-1 truncate">
                <span className="text-[var(--syn-instr)]">{ins.repPrefix ? `${ins.repPrefix} ` : ''}{ins.mnemonic}</span>{' '}
                {ins.operandsRaw}
              </span>
              <span className="shrink-0 text-[10px] text-[var(--text-muted)] tabular-nums">
                {ins.bytes.length}B · ~{ins.estCycles ?? 1}c
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected instruction breakdown */}
      <div className="flex-1 overflow-auto p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="font-mono text-[13px] font-semibold text-[var(--text-primary)]">
            {instr.repPrefix ? `${instr.repPrefix} ` : ''}{instr.mnemonic}{' '}
            <span className="font-normal text-[var(--text-secondary)]">{instr.operandsRaw}</span>
          </div>
          <div className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums whitespace-nowrap">
            {instr.bytes.length} byte(s) · ~{instr.estCycles ?? 1} cycle(s) · L{instr.sourceLine}
          </div>
        </div>

        {/* Color-coded byte chips */}
        <div className="flex flex-wrap gap-2">
          {sections.map((sec) => (
            <div key={sec.label} className={`border px-2 py-1 ${sec.color}`}>
              <div className="text-[9.5px] uppercase tracking-wider opacity-80">{sec.label}</div>
              <div className="mt-0.5 font-mono text-[12px] font-semibold tracking-wider">
                {sec.bytes.map(fmtByte).join(' ')}
              </div>
              <div className="mt-0.5 font-mono text-[9.5px] opacity-75">
                {sec.bytes.map(fmtBits).join(' ')}
              </div>
            </div>
          ))}
        </div>

        {/* REX bit breakdown */}
        {enc.rex !== null && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2 font-mono text-[11px]">
            <div className="text-[10px] uppercase tracking-wider text-amber-400 mb-1">
              REX Prefix (0x{fmtByte(enc.rex)} = 0100 WRXB)
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                { b: 'W', v: (enc.rex >> 3) & 1, d: '64-bit operand' },
                { b: 'R', v: (enc.rex >> 2) & 1, d: 'ModRM.reg ext' },
                { b: 'X', v: (enc.rex >> 1) & 1, d: 'SIB.index ext' },
                { b: 'B', v: enc.rex & 1, d: 'ModRM.rm/op ext' },
              ].map((bit) => (
                <div key={bit.b} className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1">
                  <div className="font-bold text-[var(--text-primary)]">{bit.b}={bit.v}</div>
                  <div className="text-[9.5px] text-[var(--text-muted)]">{bit.d}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ModR/M bit breakdown */}
        {enc.modrm !== null && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2 font-mono text-[11px]">
            <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1">
              ModR/M Byte (0x{fmtByte(enc.modrm)} = {fmtBits(enc.modrm)})
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1">
                <div className="font-bold">mod = {((enc.modrm >> 6) & 3).toString(2).padStart(2, '0')}</div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {((enc.modrm >> 6) & 3) === 3 ? 'Register direct' : ((enc.modrm >> 6) & 3) === 0 ? '[reg] / RIP-rel' : ((enc.modrm >> 6) & 3) === 1 ? '[reg+disp8]' : '[reg+disp32]'}
                </div>
              </div>
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1">
                <div className="font-bold">reg = {((enc.modrm >> 3) & 7).toString(2).padStart(3, '0')}</div>
                <div className="text-[9.5px] text-[var(--text-muted)]">reg/opcode ext ({(enc.modrm >> 3) & 7})</div>
              </div>
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1">
                <div className="font-bold">rm = {(enc.modrm & 7).toString(2).padStart(3, '0')}</div>
                <div className="text-[9.5px] text-[var(--text-muted)]">
                  {(enc.modrm & 7) === 4 && ((enc.modrm >> 6) & 3) !== 3 ? 'SIB follows' : `r/m (${enc.modrm & 7})`}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Notes */}
        {enc.notes.length > 0 && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 p-2 font-mono text-[10.5px] text-[var(--text-secondary)] space-y-0.5">
            {enc.notes.map((n, i) => (
              <div key={i}>• {n}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
