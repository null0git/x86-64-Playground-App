import React, { useMemo, useState } from 'react';
import { CPUSnapshot, GP_REGISTERS, RegisterName } from '../engine/types';
import { formatHex64, getChangedRegisters } from '../engine/emulator';

interface RegistersPanelProps {
  snapshot: CPUSnapshot;
  onInspectAddress: (addr: bigint) => void;
  onEditRegister: (reg: RegisterName, value: bigint) => void;
}

export const RegistersPanel: React.FC<RegistersPanelProps> = ({
  snapshot,
  onInspectAddress,
  onEditRegister,
}) => {
  const [editing, setEditing] = useState<RegisterName | null>(null);
  const [draft, setDraft] = useState('');
  const [radix, setRadix] = useState<'hex' | 'dec'>('hex');

  const changed = useMemo(() => getChangedRegisters(snapshot), [snapshot]);

  const flagItems: { key: keyof typeof snapshot.flags; label: string; title: string }[] = [
    { key: 'cf', label: 'CF', title: 'Carry Flag (bit 0)' },
    { key: 'pf', label: 'PF', title: 'Parity Flag (bit 2)' },
    { key: 'af', label: 'AF', title: 'Adjust Flag (bit 4)' },
    { key: 'zf', label: 'ZF', title: 'Zero Flag (bit 6)' },
    { key: 'sf', label: 'SF', title: 'Sign Flag (bit 7)' },
    { key: 'of', label: 'OF', title: 'Overflow Flag (bit 11)' },
    { key: 'df', label: 'DF', title: 'Direction Flag (bit 10)' },
  ];

  const isPointer = (r: RegisterName, v: bigint): boolean =>
    (r === 'rsp' || r === 'rbp' || r === 'rip' || r === 'rsi' || r === 'rdi') && v >= 0x400000n;

  const commitEdit = (reg: RegisterName) => {
    const raw = draft.trim().replace(/_/g, '');
    if (raw) {
      try {
        const parsed = /^0x/i.test(raw) || /^-0x/i.test(raw) ? BigInt(raw) : BigInt(raw);
        onEditRegister(reg, parsed);
      } catch {
        // Ignore invalid input
      }
    }
    setEditing(null);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-surface)]">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-[var(--text-secondary)]">
            REGISTERS
          </span>
          <span className="hidden sm:inline text-[10px] text-[var(--text-muted)]">
            double-click to edit
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRadix((r) => (r === 'hex' ? 'dec' : 'hex'))}
            title="Toggle Hex / Decimal view"
            className="font-mono text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {radix.toUpperCase()}
          </button>
          <span className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
            {formatHex64(snapshot.rflagsValue, 4)}
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-1.5 font-mono text-[11.5px] leading-[19px]">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2">
          {GP_REGISTERS.map((reg) => {
            const val = snapshot.regs[reg];
            const isChanged = changed.has(reg);
            const clickable = isPointer(reg, val);
            const isEd = editing === reg;
            const displayVal =
              radix === 'hex' ? formatHex64(val) : BigInt.asIntN(64, val).toString(10);

            return (
              <div
                key={reg}
                onClick={() => {
                  if (!isEd && clickable) onInspectAddress(val);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditing(reg);
                  setDraft(radix === 'hex' ? formatHex64(val) : BigInt.asIntN(64, val).toString(10));
                }}
                title={
                  clickable
                    ? `Click to view in memory · Double-click to edit ${reg.toUpperCase()}`
                    : `${reg.toUpperCase()} = ${BigInt.asIntN(64, val).toString(10)} · Double-click to edit`
                }
                className={`flex w-full items-center justify-between gap-2 px-1.5 py-[2px] text-left transition-colors ${
                  clickable ? 'cursor-pointer hover:bg-[var(--bg-hover)]' : 'cursor-text hover:bg-[var(--bg-hover)]/50'
                } ${isChanged ? 'bg-amber-400/12' : ''}`}
              >
                <span className="w-8 shrink-0 font-semibold uppercase text-[var(--syn-reg)]">
                  {reg}
                </span>
                {isEd ? (
                  <input
                    autoFocus
                    type="text"
                    value={draft}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => commitEdit(reg)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitEdit(reg);
                      if (e.key === 'Escape') setEditing(null);
                    }}
                    aria-label={`Edit ${reg.toUpperCase()}`}
                    className="w-full min-w-0 border border-[var(--accent)] bg-[var(--bg-terminal)] px-1 py-0 text-right font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
                  />
                ) : (
                  <span
                    className={`truncate tabular-nums ${
                      isChanged
                        ? 'font-semibold text-[var(--state-warn)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {displayVal}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Inline compact FLAGS row */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] px-1.5 pt-2">
          <span className="mr-1 text-[10.5px] font-semibold text-[var(--text-muted)]">FLAGS</span>
          {flagItems.map(({ key, label, title }) => {
            const active = snapshot.flags[key];
            const diff = snapshot.flags[key] !== snapshot.prevFlags[key];
            return (
              <span
                key={key}
                title={`${title}: ${active ? 1 : 0}`}
                className={`px-1 font-mono text-[11px] ${
                  active
                    ? 'font-semibold text-[var(--state-ok)]'
                    : 'text-[var(--text-muted)]'
                } ${diff ? 'underline decoration-[var(--state-warn)] underline-offset-2' : ''}`}
              >
                {active ? label : label.toLowerCase()}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
};
