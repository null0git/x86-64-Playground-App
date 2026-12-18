import React, { useMemo, useState } from 'react';
import { X, Search, Copy, Check } from 'lucide-react';
import { LINUX_CATEGORIES, LINUX_SYSCALLS } from '../engine/syscallsLinux';
import { WINDOWS_CATEGORIES, WINDOWS_SYSCALLS } from '../engine/syscallsWindows';

interface ReferenceModalProps {
  open: boolean;
  onClose: () => void;
}

type RefTab = 'linux' | 'windows' | 'abi' | 'flags';

const ABI_COMPARISON = [
  { role: 'Syscall Number', linux: 'rax', windows: 'rax (SSN)' },
  { role: 'Argument 1', linux: 'rdi', windows: 'r10 (copied from rcx by stub)' },
  { role: 'Argument 2', linux: 'rsi', windows: 'rdx' },
  { role: 'Argument 3', linux: 'rdx', windows: 'r8' },
  { role: 'Argument 4', linux: 'r10 (rcx in C calls)', windows: 'r9' },
  { role: 'Argument 5', linux: 'r8', windows: '[rsp + 0x28] (stack)' },
  { role: 'Argument 6', linux: 'r9', windows: '[rsp + 0x30] (stack)' },
  { role: 'Return Value', linux: 'rax (negative = -errno)', windows: 'rax (NTSTATUS; 0 = SUCCESS)' },
  { role: 'Shadow Space', linux: 'None (128B red zone in C)', windows: '32 bytes (0x20) caller-allocated' },
  { role: 'Clobbered', linux: 'rcx, r11', windows: 'rcx, r11' },
  { role: 'Callee-Saved', linux: 'rbx, rbp, r12–r15', windows: 'rbx, rbp, rdi, rsi, r12–r15' },
];

const FLAGS_ROWS = [
  { flag: 'CF', bit: 0, name: 'Carry Flag', meaning: 'Unsigned overflow / borrow on add, sub, cmp, shift' },
  { flag: 'PF', bit: 2, name: 'Parity Flag', meaning: 'Set if least-significant byte has an even number of 1 bits' },
  { flag: 'AF', bit: 4, name: 'Auxiliary Carry', meaning: 'Carry/borrow out of bit 3 (BCD arithmetic)' },
  { flag: 'ZF', bit: 6, name: 'Zero Flag', meaning: 'Set if result equals zero (used by je / jne / test)' },
  { flag: 'SF', bit: 7, name: 'Sign Flag', meaning: 'Copy of most-significant bit (negative in two’s complement)' },
  { flag: 'DF', bit: 10, name: 'Direction Flag', meaning: '0 = forward, 1 = backward for string ops (cld / std)' },
  { flag: 'OF', bit: 11, name: 'Overflow Flag', meaning: 'Signed overflow (used by jl / jle / jg / jge)' },
];

export const ReferenceModal: React.FC<ReferenceModalProps> = ({ open, onClose }) => {
  const [tab, setTab] = useState<RefTab>('linux');
  const [query, setQuery] = useState('');
  const [linuxCat, setLinuxCat] = useState('All');
  const [winCat, setWinCat] = useState('All');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const filteredLinux = useMemo(() => {
    const q = query.trim().toLowerCase();
    return LINUX_SYSCALLS.filter((s) => {
      if (linuxCat !== 'All' && s.cat !== linuxCat) return false;
      if (!q) return true;
      const hex = '0x' + s.num.toString(16);
      return (
        s.name.toLowerCase().includes(q) ||
        String(s.num) === q ||
        String(s.num).includes(q) ||
        hex.includes(q) ||
        s.args.toLowerCase().includes(q) ||
        s.cat.toLowerCase().includes(q)
      );
    });
  }, [query, linuxCat]);

  const filteredWindows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return WINDOWS_SYSCALLS.filter((s) => {
      if (winCat !== 'All' && s.cat !== winCat) return false;
      if (!q) return true;
      const hex = '0x' + s.ssn.toString(16).padStart(4, '0');
      const shortHex = '0x' + s.ssn.toString(16);
      return (
        s.name.toLowerCase().includes(q) ||
        String(s.ssn) === q ||
        hex.includes(q) ||
        shortHex.includes(q) ||
        s.args.toLowerCase().includes(q) ||
        s.cat.toLowerCase().includes(q)
      );
    });
  }, [query, winCat]);

  const copyStub = async (key: string, stub: string) => {
    try {
      await navigator.clipboard.writeText(stub);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1400);
    } catch {
      // Clipboard unavailable
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ref-modal-title"
    >
      <div className="flex h-[84vh] w-full max-w-4xl flex-col overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="ref-modal-title" className="text-[13px] font-semibold text-[var(--text-primary)] whitespace-nowrap">
              Reference
            </h2>
            <div className="flex items-center gap-0.5">
              {([
                { id: 'linux', label: `Linux (${LINUX_SYSCALLS.length})` },
                { id: 'windows', label: `Windows NT (${WINDOWS_SYSCALLS.length})` },
                { id: 'abi', label: 'ABI' },
                { id: 'flags', label: 'RFLAGS' },
              ] as { id: RefTab; label: string }[]).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setQuery('');
                  }}
                  className={`px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    tab === t.id
                      ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reference"
            className="p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Linux x86-64 Syscalls */}
        {tab === 'linux' && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5">
              <div className="flex min-w-[200px] flex-1 items-center gap-2">
                <Search className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search number (e.g. 59), hex (0x3b), name (execve), or arg..."
                  className="flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
              </div>
              <select
                value={linuxCat}
                onChange={(e) => setLinuxCat(e.target.value)}
                aria-label="Filter Linux syscall category"
                className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] outline-none"
              >
                {LINUX_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                {filteredLinux.length} shown
              </span>
            </div>

            <div className="flex-1 overflow-auto px-3 py-2">
              <table className="w-full border-collapse font-mono text-[11.5px]">
                <thead className="sticky top-0 bg-[var(--bg-surface)]">
                  <tr className="border-b border-[var(--border-hairline)] text-left text-[11px] text-[var(--text-muted)]">
                    <th className="py-1.5 pr-2">Dec</th>
                    <th className="py-1.5 pr-3">Hex</th>
                    <th className="py-1.5 pr-3">Name</th>
                    <th className="py-1.5 pr-3">Arguments (rdi, rsi, rdx, r10, r8, r9)</th>
                    <th className="py-1.5 pr-2 font-sans font-medium">Group</th>
                    <th className="py-1.5 w-8" />
                  </tr>
                </thead>
                <tbody>
                  {filteredLinux.map((s) => {
                    const key = `lx-${s.num}`;
                    const stub = `; sys_${s.name}(${s.args})\nmov rax, ${s.num}\nsyscall`;
                    return (
                      <tr
                        key={key}
                        className="border-b border-[var(--border-hairline)]/35 hover:bg-[var(--bg-hover)]/50"
                      >
                        <td className="py-1 pr-2 text-[var(--syn-num)] tabular-nums">{s.num}</td>
                        <td className="py-1 pr-3 text-[var(--text-muted)] tabular-nums">
                          0x{s.num.toString(16)}
                        </td>
                        <td className="py-1 pr-3 font-medium text-[var(--syn-instr)] whitespace-nowrap">
                          {s.name}
                        </td>
                        <td className="py-1 pr-3 text-[var(--syn-reg)]">{s.args}</td>
                        <td className="py-1 pr-2 font-sans text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                          {s.cat}
                        </td>
                        <td className="py-1 text-right">
                          <button
                            type="button"
                            onClick={() => copyStub(key, stub)}
                            title={`Copy syscall stub for ${s.name}`}
                            className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            {copiedKey === key ? (
                              <Check className="h-3 w-3 text-[var(--state-ok)]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Windows x64 NT Syscalls */}
        {tab === 'windows' && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
              Windows x64 <span className="font-mono text-[var(--text-primary)]">ntdll.dll</span> native syscalls (<span className="font-mono">rax=SSN, r10=arg1, rdx=arg2, r8=arg3, r9=arg4</span>). SSNs shown are reference values for common Windows 10 22H2 / 11 builds — SSNs shift across Windows builds, so resolve dynamically at runtime for portable code.
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5">
              <div className="flex min-w-[200px] flex-1 items-center gap-2">
                <Search className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search SSN (0x0018), Nt* name (NtAllocateVirtualMemory), or arg..."
                  className="flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                />
              </div>
              <select
                value={winCat}
                onChange={(e) => setWinCat(e.target.value)}
                aria-label="Filter Windows syscall category"
                className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] outline-none"
              >
                {WINDOWS_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                {filteredWindows.length} shown
              </span>
            </div>

            <div className="flex-1 overflow-auto px-3 py-2">
              <table className="w-full border-collapse font-mono text-[11.5px]">
                <thead className="sticky top-0 bg-[var(--bg-surface)]">
                  <tr className="border-b border-[var(--border-hairline)] text-left text-[11px] text-[var(--text-muted)]">
                    <th className="py-1.5 pr-3">SSN</th>
                    <th className="py-1.5 pr-3">Name (Nt* / Zw*)</th>
                    <th className="py-1.5 pr-3">Parameters (r10, rdx, r8, r9, stack...)</th>
                    <th className="py-1.5 pr-2 font-sans font-medium">Group</th>
                    <th className="py-1.5 w-8" />
                  </tr>
                </thead>
                <tbody>
                  {filteredWindows.map((s) => {
                    const key = `win-${s.name}`;
                    const hex = '0x' + s.ssn.toString(16).padStart(4, '0');
                    const stub = `; ${s.name}(${s.args})\nmov r10, rcx\nmov eax, ${hex}\nsyscall\nret`;
                    return (
                      <tr
                        key={key}
                        className="border-b border-[var(--border-hairline)]/35 hover:bg-[var(--bg-hover)]/50"
                      >
                        <td className="py-1 pr-3 text-[var(--syn-num)] tabular-nums whitespace-nowrap">
                          {hex}
                        </td>
                        <td className="py-1 pr-3 font-medium text-[var(--syn-instr)] whitespace-nowrap">
                          {s.name}
                        </td>
                        <td className="py-1 pr-3 text-[var(--syn-reg)]">{s.args}</td>
                        <td className="py-1 pr-2 font-sans text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                          {s.cat}
                        </td>
                        <td className="py-1 text-right">
                          <button
                            type="button"
                            onClick={() => copyStub(key, stub)}
                            title={`Copy Windows syscall stub for ${s.name}`}
                            className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            {copiedKey === key ? (
                              <Check className="h-3 w-3 text-[var(--state-ok)]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ABI Comparison */}
        {tab === 'abi' && (
          <div className="flex-1 overflow-auto p-3">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-left text-[11px] text-[var(--text-muted)]">
                  <th className="py-1.5 pr-3 font-sans font-medium">Role</th>
                  <th className="py-1.5 pr-3">Linux x86-64 (SysV)</th>
                  <th className="py-1.5">Windows x64 (NT / Fastcall)</th>
                </tr>
              </thead>
              <tbody>
                {ABI_COMPARISON.map((r) => (
                  <tr key={r.role} className="border-b border-[var(--border-hairline)]/40">
                    <td className="py-1.5 pr-3 font-sans text-[var(--text-primary)]">{r.role}</td>
                    <td className="py-1.5 pr-3 text-[var(--syn-instr)]">{r.linux}</td>
                    <td className="py-1.5 text-[var(--syn-reg)]">{r.windows}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* RFLAGS */}
        {tab === 'flags' && (
          <div className="flex-1 overflow-auto p-3">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-left text-[11px] text-[var(--text-muted)]">
                  <th className="py-1.5 pr-3">Flag</th>
                  <th className="py-1.5 pr-3">Bit</th>
                  <th className="py-1.5 pr-3 font-sans font-medium">Name</th>
                  <th className="py-1.5 font-sans font-medium">When Set</th>
                </tr>
              </thead>
              <tbody>
                {FLAGS_ROWS.map((f) => (
                  <tr key={f.flag} className="border-b border-[var(--border-hairline)]/40">
                    <td className="py-1.5 pr-3 font-semibold text-[var(--state-ok)]">{f.flag}</td>
                    <td className="py-1.5 pr-3 text-[var(--syn-num)] tabular-nums">{f.bit}</td>
                    <td className="py-1.5 pr-3 font-sans text-[var(--text-primary)]">{f.name}</td>
                    <td className="py-1.5 font-sans text-[var(--text-secondary)]">{f.meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
