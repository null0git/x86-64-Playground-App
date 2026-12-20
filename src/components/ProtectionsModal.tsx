import React from 'react';
import { Shield, X } from 'lucide-react';
import { MemoryProtections } from '../engine/types';

interface ProtectionsModalProps {
  open: boolean;
  onClose: () => void;
  protections: MemoryProtections;
  onChange: (next: MemoryProtections) => void;
}

const ITEMS: { key: keyof MemoryProtections; title: string; desc: string }[] = [
  {
    key: 'nx',
    title: 'NX (Non-Executable Data & Stack) + Null Guard',
    desc: 'Traps with SIGSEGV if control jumps outside .text or dereferences address 0x0.',
  },
  {
    key: 'roText',
    title: 'Read-Only .text Section',
    desc: 'Traps with SIGSEGV when an instruction tries to overwrite executable code bytes.',
  },
  {
    key: 'stackCanary',
    title: 'Stack Smashing Guard (Shadow Return Check)',
    desc: 'Detects corrupted saved return addresses on ret and halts with SIGABRT.',
  },
  {
    key: 'aslr',
    title: 'ASLR (Stack Base Randomization)',
    desc: 'Randomizes the stack base offset on every reset/run to catch hardcoded stack pointers.',
  },
  {
    key: 'unalignedWarn',
    title: 'Unaligned Memory Access Warnings',
    desc: 'Logs warnings when multi-byte loads/stores are not aligned to their operand size.',
  },
];

export const ProtectionsModal: React.FC<ProtectionsModalProps> = ({
  open,
  onClose,
  protections,
  onChange,
}) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-xl">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Shield className="h-4 w-4 text-emerald-400" />
            Memory Protections &amp; Fault Simulator
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="divide-y divide-[var(--border-hairline)]">
          {ITEMS.map((item) => {
            const on = protections[item.key];
            return (
              <label
                key={item.key}
                className="flex cursor-pointer items-start justify-between gap-3 px-4 py-3 hover:bg-[var(--bg-hover)]/50"
              >
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">{item.title}</div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{item.desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => onChange({ ...protections, [item.key]: !on })}
                  className="mt-0.5 h-4 w-4 accent-emerald-500"
                />
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
};
