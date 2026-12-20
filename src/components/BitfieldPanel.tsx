import React, { useMemo, useState } from 'react';

type CalcOp = 'add' | 'sub' | 'and' | 'or' | 'xor' | 'shl' | 'shr' | 'sar';

function parseBig(raw: string): bigint {
  const s = raw.trim();
  if (!s) return 0n;
  try {
    if (/^-?0x[0-9a-f]+$/i.test(s)) return BigInt(s);
    if (/^-?0b[01]+$/i.test(s)) return BigInt(s);
    if (/^-?\d+$/.test(s)) return BigInt(s);
  } catch {
    return 0n;
  }
  return 0n;
}

export const BitfieldPanel: React.FC = () => {
  const [width, setWidth] = useState<8 | 16 | 32 | 64>(32);
  const [val, setVal] = useState<bigint>(0x41424344n);
  const [rhsRaw, setRhsRaw] = useState('1');
  const [op, setOp] = useState<CalcOp>('add');

  const mask = (1n << BigInt(width)) - 1n;
  const masked = val & mask;
  const signed = BigInt.asIntN(width, masked);

  const floatInfo = useMemo(() => {
    const buf = new ArrayBuffer(8);
    const dv = new DataView(buf);
    dv.setBigUint64(0, masked, true);
    const f32 = dv.getFloat32(0, true);
    const f64 = dv.getFloat64(0, true);
    let ascii = '';
    const n = Math.min(8, width / 8);
    for (let i = 0; i < n; i++) {
      const b = dv.getUint8(i);
      ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
    }
    return { f32, f64, ascii };
  }, [masked, width]);

  const preview = useMemo(() => {
    const rhs = parseBig(rhsRaw) & mask;
    let res = 0n;
    let cf = false;
    let of = false;
    const sb = 1n << BigInt(width - 1);
    if (op === 'add') {
      const full = masked + rhs;
      res = full & mask;
      cf = full > mask;
      of = ((masked ^ res) & (rhs ^ res) & sb) !== 0n;
    } else if (op === 'sub') {
      res = (masked - rhs) & mask;
      cf = masked < rhs;
      of = ((masked ^ rhs) & (masked ^ res) & sb) !== 0n;
    } else if (op === 'and') {
      res = masked & rhs;
    } else if (op === 'or') {
      res = masked | rhs;
    } else if (op === 'xor') {
      res = masked ^ rhs;
    } else if (op === 'shl') {
      const sh = Number(rhs & 63n);
      res = (masked << BigInt(sh)) & mask;
      cf = sh > 0 && ((masked >> BigInt(Math.max(0, width - sh))) & 1n) === 1n;
    } else if (op === 'shr') {
      const sh = Number(rhs & 63n);
      res = masked >> BigInt(sh);
      cf = sh > 0 && ((masked >> BigInt(sh - 1)) & 1n) === 1n;
    } else if (op === 'sar') {
      const sh = Number(rhs & 63n);
      res = (BigInt.asIntN(width, masked) >> BigInt(sh)) & mask;
      cf = sh > 0 && ((masked >> BigInt(sh - 1)) & 1n) === 1n;
    }
    const zf = res === 0n;
    const sf = (res & sb) !== 0n;
    let ones = 0;
    for (let i = 0; i < 8; i++) if (((res >> BigInt(i)) & 1n) === 1n) ones++;
    const pf = ones % 2 === 0;
    return { res, cf, of, zf, sf, pf };
  }, [masked, rhsRaw, op, width, mask]);

  const toggleBit = (bit: number) => {
    setVal((prev) => (prev ^ (1n << BigInt(bit))) & mask);
  };

  return (
    <div className="flex h-full flex-col overflow-auto bg-[var(--bg-surface)] p-2.5 text-xs space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {([8, 16, 32, 64] as const).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setWidth(w)}
              className={`border px-2 py-0.5 font-mono text-[10.5px] ${
                width === w
                  ? 'border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--text-primary)]'
                  : 'border-[var(--border-hairline)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {w}-bit
            </button>
          ))}
        </div>
        <input
          type="text"
          value={'0x' + masked.toString(16)}
          onChange={(e) => setVal(parseBig(e.target.value) & mask)}
          aria-label="Calculator hex input"
          className="w-44 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
        />
      </div>

      {/* Clickable bit grid */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2">
        <div className="mb-1 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
          Click bits to toggle (MSB → LSB)
        </div>
        <div className="flex flex-wrap gap-1">
          {Array.from({ length: width }, (_, i) => width - 1 - i).map((bit) => {
            const on = ((masked >> BigInt(bit)) & 1n) === 1n;
            return (
              <button
                key={bit}
                type="button"
                onClick={() => toggleBit(bit)}
                title={`Bit ${bit} (2^${bit})`}
                className={`flex h-6 w-5 flex-col items-center justify-center border font-mono text-[10px] leading-none transition-colors ${
                  on
                    ? 'border-emerald-500/70 bg-emerald-600/25 text-emerald-300 font-bold'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span>{on ? '1' : '0'}</span>
                <span className="text-[7px] opacity-60">{bit}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Simultaneous representation decoder */}
      <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] sm:grid-cols-3">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2 py-1">
          <div className="text-[9.5px] text-[var(--text-muted)]">HEX</div>
          <div className="truncate text-[var(--text-primary)]">0x{masked.toString(16).toUpperCase()}</div>
        </div>
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2 py-1">
          <div className="text-[9.5px] text-[var(--text-muted)]">UNSIGNED</div>
          <div className="truncate text-[var(--text-primary)]">{masked.toString()}</div>
        </div>
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2 py-1">
          <div className="text-[9.5px] text-[var(--text-muted)]">SIGNED</div>
          <div className="truncate text-[var(--text-primary)]">{signed.toString()}</div>
        </div>
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2 py-1">
          <div className="text-[9.5px] text-[var(--text-muted)]">FLOAT32</div>
          <div className="truncate text-sky-300">{Number.isFinite(floatInfo.f32) ? floatInfo.f32.toPrecision(6) : String(floatInfo.f32)}</div>
        </div>
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2 py-1">
          <div className="text-[9.5px] text-[var(--text-muted)]">FLOAT64</div>
          <div className="truncate text-sky-300">{width === 64 ? (Number.isFinite(floatInfo.f64) ? floatInfo.f64.toPrecision(6) : String(floatInfo.f64)) : '— (64-bit)'}</div>
        </div>
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2 py-1">
          <div className="text-[9.5px] text-[var(--text-muted)]">ASCII (LE)</div>
          <div className="truncate text-amber-300">"{floatInfo.ascii}"</div>
        </div>
      </div>

      {/* ALU Flag Previewer */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2 space-y-1.5">
        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
          ALU Operation &amp; RFLAGS Preview
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={op}
            onChange={(e) => setOp(e.target.value as CalcOp)}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px]"
          >
            {(['add', 'sub', 'and', 'or', 'xor', 'shl', 'shr', 'sar'] as CalcOp[]).map((c) => (
              <option key={c} value={c}>{c.toUpperCase()}</option>
            ))}
          </select>
          <input
            type="text"
            value={rhsRaw}
            onChange={(e) => setRhsRaw(e.target.value)}
            placeholder="rhs (dec/0x)"
            className="w-28 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-0.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
          />
          <span className="font-mono text-[11px] text-emerald-400">
            → 0x{preview.res.toString(16).toUpperCase()} ({BigInt.asIntN(width, preview.res).toString()})
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[10.5px]">
          {[
            ['CF', preview.cf],
            ['OF', preview.of],
            ['ZF', preview.zf],
            ['SF', preview.sf],
            ['PF', preview.pf],
          ].map(([k, on]) => (
            <span
              key={k as string}
              className={`border px-1.5 py-0.5 ${
                on
                  ? 'border-amber-500/60 bg-amber-500/20 text-amber-300 font-bold'
                  : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
              }`}
            >
              {k}={on ? 1 : 0}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
