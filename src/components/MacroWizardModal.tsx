import React, { useMemo, useState } from 'react';
import { X, Plus, Trash2, Copy, Check, ArrowDownToLine, Wand2, Sparkles } from 'lucide-react';
import { preprocessAssembly } from '../engine/preprocessor';

interface MacroWizardModalProps {
  open: boolean;
  onClose: () => void;
  onInsert: (code: string) => void;
}

interface WizardPreset {
  id: string;
  label: string;
  name: string;
  minArgs: number;
  maxArgs: number;
  useCond: boolean;
  condType: 'ifdef' | 'ifndef';
  condSymbol: string;
  condElse: string;
  useRep: boolean;
  repCount: string;
  useLocal: boolean;
  body: string;
  sampleCall: string;
  sampleDefine: string;
}

const PRESETS: WizardPreset[] = [
  {
    id: 'sys_write',
    label: 'sys_write',
    name: 'WRITE_STR',
    minArgs: 2,
    maxArgs: 2,
    useCond: true,
    condType: 'ifdef',
    condSymbol: 'DEBUG_LOG',
    condElse: 'nop ; release no-op',
    useRep: false,
    repCount: '1',
    useLocal: false,
    body: 'mov rax, 1\nmov rdi, 1\nlea rsi, [%1]\nmov rdx, %2\nsyscall',
    sampleCall: 'WRITE_STR msg, msg_len',
    sampleDefine: '%define DEBUG_LOG 1',
  },
  {
    id: 'prologue',
    label: 'ABI Prologue',
    name: 'ENTER_FRAME',
    minArgs: 1,
    maxArgs: 1,
    useCond: true,
    condType: 'ifndef',
    condSymbol: 'OMIT_FP',
    condElse: 'sub rsp, %1',
    useRep: false,
    repCount: '1',
    useLocal: false,
    body: 'push rbp\nmov rbp, rsp\nsub rsp, %1',
    sampleCall: 'ENTER_FRAME 32',
    sampleDefine: '',
  },
  {
    id: 'zero_loop',
    label: 'Local Label Loop',
    name: 'COUNTDOWN',
    minArgs: 2,
    maxArgs: 2,
    useCond: false,
    condType: 'ifdef',
    condSymbol: 'TRACE',
    condElse: '',
    useRep: false,
    repCount: '1',
    useLocal: true,
    body: 'mov %1, %2\n%%loop:\n  dec %1\n  jnz %%loop',
    sampleCall: 'COUNTDOWN rcx, 4',
    sampleDefine: '',
  },
  {
    id: 'unroll',
    label: 'Unrolled %rep',
    name: 'SHIFT_N',
    minArgs: 2,
    maxArgs: 2,
    useCond: false,
    condType: 'ifdef',
    condSymbol: 'FAST',
    condElse: '',
    useRep: true,
    repCount: '%2',
    useLocal: false,
    body: 'shl %1, 1',
    sampleCall: 'SHIFT_N rax, 4',
    sampleDefine: '',
  },
];

export const MacroWizardModal: React.FC<MacroWizardModalProps> = ({
  open,
  onClose,
  onInsert,
}) => {
  const [name, setName] = useState('WRITE_STR');
  const [minArgs, setMinArgs] = useState(2);
  const [maxArgs, setMaxArgs] = useState(2);
  const [body, setBody] = useState('mov rax, 1\nmov rdi, 1\nlea rsi, [%1]\nmov rdx, %2\nsyscall');
  const [useLocal, setUseLocal] = useState(false);
  const [useRep, setUseRep] = useState(false);
  const [repCount, setRepCount] = useState('2');
  const [useCond, setUseCond] = useState(true);
  const [condType, setCondType] = useState<'ifdef' | 'ifndef'>('ifdef');
  const [condSymbol, setCondSymbol] = useState('DEBUG_LOG');
  const [condElse, setCondElse] = useState('nop ; disabled');
  const [sampleDefine, setSampleDefine] = useState('%define DEBUG_LOG 1');
  const [sampleCall, setSampleCall] = useState('WRITE_STR msg, msg_len');
  const [paramValues, setParamValues] = useState<string[]>(['msg', 'msg_len', 'rcx', 'rdx']);
  const [copied, setCopied] = useState(false);

  const safeName = useMemo(
    () => (name.trim().replace(/[^_a-zA-Z0-9]/g, '_') || 'MY_MACRO'),
    [name],
  );

  const generatedMacro = useMemo(() => {
    const arity = minArgs === maxArgs ? `${minArgs}` : `${minArgs}-${maxArgs}`;
    const lines: string[] = [`%macro ${safeName} ${arity}`];
    const indent = (text: string, spaces: number) =>
      text
        .split(/\r?\n/)
        .map((l) => (l.trim() ? ' '.repeat(spaces) + l.trimEnd() : ''))
        .join('\n');

    let core = body;
    if (useLocal && !core.includes('%%')) {
      core = `%%start:\n${core}`;
    }
    if (useRep) {
      core = `%rep ${repCount.trim() || '1'}\n${indent(core, 2)}\n%endrep`;
    }
    if (useCond && condSymbol.trim()) {
      const sym = condSymbol.trim().replace(/[^_a-zA-Z0-9]/g, '_');
      const condLines = [`%${condType} ${sym}`, indent(core, 2)];
      if (condElse.trim()) {
        condLines.push('%else', indent(condElse, 2));
      }
      condLines.push('%endif');
      lines.push(indent(condLines.join('\n'), 2));
    } else {
      lines.push(indent(core, 2));
    }
    lines.push('%endmacro');
    return lines.join('\n');
  }, [safeName, minArgs, maxArgs, body, useLocal, useRep, repCount, useCond, condType, condSymbol, condElse]);

  const previewResult = useMemo(() => {
    const call = sampleCall.trim() || `${safeName} ${paramValues.slice(0, minArgs).join(', ')}`;
    const full = [sampleDefine.trim(), generatedMacro, '', '; --- Example Invocation ---', call]
      .filter((s) => s !== undefined)
      .join('\n');
    return preprocessAssembly(full);
  }, [sampleDefine, generatedMacro, sampleCall, safeName, paramValues, minArgs]);

  if (!open) return null;

  const applyPreset = (p: WizardPreset) => {
    setName(p.name);
    setMinArgs(p.minArgs);
    setMaxArgs(p.maxArgs);
    setUseCond(p.useCond);
    setCondType(p.condType);
    setCondSymbol(p.condSymbol);
    setCondElse(p.condElse);
    setUseRep(p.useRep);
    setRepCount(p.repCount);
    setUseLocal(p.useLocal);
    setBody(p.body);
    setSampleCall(p.sampleCall);
    setSampleDefine(p.sampleDefine);
  };

  const insertToken = (tok: string) => {
    setBody((prev) => (prev.endsWith('\n') || prev.length === 0 ? prev + tok : `${prev} ${tok}`));
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generatedMacro);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore
    }
  };

  const errors = previewResult.diagnostics.filter((d) => d.severity === 'error');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Wand2 className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold">NASM Macro Expansion Wizard</h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              Parameters (%1..%N, %0), %%local labels, %ifdef/%ifndef, %rep
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Presets strip */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 px-4 py-1.5 text-[11px]">
          <span className="mr-1 inline-flex items-center gap-1 text-[var(--text-muted)]">
            <Sparkles className="h-3 w-3" /> Templates:
          </span>
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p)}
              className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Main 2-column body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto lg:grid-cols-2">
          {/* Left: Builder controls */}
          <div className="space-y-3 border-b border-[var(--border-hairline)] p-4 lg:border-b-0 lg:border-r overflow-auto">
            <div className="grid grid-cols-[1fr_76px_76px] gap-2">
              <label className="space-y-1 text-[11px]">
                <span className="font-medium text-[var(--text-secondary)]">Macro Name</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="space-y-1 text-[11px]">
                <span className="font-medium text-[var(--text-secondary)]">Min Args</span>
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={minArgs}
                  onChange={(e) => {
                    const v = Math.max(0, Math.min(8, Number(e.target.value) || 0));
                    setMinArgs(v);
                    if (maxArgs < v) setMaxArgs(v);
                  }}
                  className="w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="space-y-1 text-[11px]">
                <span className="font-medium text-[var(--text-secondary)]">Max Args</span>
                <input
                  type="number"
                  min={minArgs}
                  max={8}
                  value={maxArgs}
                  onChange={(e) => setMaxArgs(Math.max(minArgs, Math.min(8, Number(e.target.value) || minArgs)))}
                  className="w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
              </label>
            </div>

            {/* Parameter token insertion bar */}
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">Quick Insert Tokens</div>
              <div className="flex flex-wrap gap-1 font-mono text-[10.5px]">
                {Array.from({ length: Math.max(1, maxArgs) }, (_, i) => `%${i + 1}`).map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => insertToken(tok)}
                    className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--syn-num)] hover:border-[var(--accent)]"
                  >
                    {tok}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => insertToken('%0')}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--syn-dir)] hover:border-[var(--accent)]"
                  title="Argument count"
                >
                  %0
                </button>
                <button
                  type="button"
                  onClick={() => insertToken('%%loop')}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--syn-label)] hover:border-[var(--accent)]"
                  title="Unique macro-local label"
                >
                  %%loop
                </button>
              </div>
            </div>

            {/* Body editor */}
            <label className="block space-y-1 text-[11px]">
              <span className="font-medium text-[var(--text-secondary)]">Macro Body (NASM instructions)</span>
              <textarea
                rows={7}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                spellCheck={false}
                className="w-full resize-y border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-2 font-mono text-[12px] leading-5 outline-none focus:border-[var(--accent)]"
              />
            </label>

            {/* Directives */}
            <div className="space-y-2 border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2.5 text-[11px]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useLocal}
                  onChange={(e) => setUseLocal(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>Prefix with unique macro-local label (<code className="font-mono text-[var(--syn-label)]">%%start:</code>)</span>
              </label>

              <div className="space-y-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useRep}
                    onChange={(e) => setUseRep(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Wrap body in <code className="font-mono text-[var(--syn-dir)]">%rep</code> loop</span>
                </label>
                {useRep && (
                  <input
                    type="text"
                    value={repCount}
                    onChange={(e) => setRepCount(e.target.value)}
                    placeholder="e.g. 4 or %2"
                    className="ml-5 w-36 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-0.5 font-mono text-[11px] outline-none"
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useCond}
                    onChange={(e) => setUseCond(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Wrap with conditional assembly directive</span>
                </label>
                {useCond && (
                  <div className="ml-5 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        value={condType}
                        onChange={(e) => setCondType(e.target.value as 'ifdef' | 'ifndef')}
                        className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[11px]"
                      >
                        <option value="ifdef">%ifdef</option>
                        <option value="ifndef">%ifndef</option>
                      </select>
                      <input
                        type="text"
                        value={condSymbol}
                        onChange={(e) => setCondSymbol(e.target.value)}
                        placeholder="SYMBOL"
                        className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-0.5 font-mono text-[11px] outline-none"
                      />
                    </div>
                    <input
                      type="text"
                      value={condElse}
                      onChange={(e) => setCondElse(e.target.value)}
                      placeholder="Optional %else branch (e.g. nop)"
                      className="w-full border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-0.5 font-mono text-[11px] outline-none"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Test Invocation */}
            <div className="space-y-1.5 text-[11px]">
              <div className="font-medium text-[var(--text-secondary)]">Live Preview Test Context</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <input
                  type="text"
                  value={sampleDefine}
                  onChange={(e) => setSampleDefine(e.target.value)}
                  placeholder="Optional %define FLAG 1"
                  className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-[11px] outline-none"
                />
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={sampleCall}
                    onChange={(e) => setSampleCall(e.target.value)}
                    placeholder="Invocation call..."
                    className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 font-mono text-[11px] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const args = paramValues.slice(0, minArgs).join(', ');
                      setSampleCall(`${safeName}${args ? ' ' + args : ''}`);
                    }}
                    className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 text-[10px] hover:bg-[var(--bg-hover)]"
                    title="Auto-fill sample invocation"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  {sampleDefine && (
                    <button
                      type="button"
                      onClick={() => setSampleDefine('')}
                      className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 text-[10px] text-[var(--text-muted)] hover:text-rose-400"
                      title="Toggle define off"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              {minArgs > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {Array.from({ length: minArgs }, (_, i) => (
                    <input
                      key={i}
                      type="text"
                      value={paramValues[i] ?? ''}
                      onChange={(e) => {
                        const next = [...paramValues];
                        next[i] = e.target.value;
                        setParamValues(next);
                        const callArgs = next.slice(0, minArgs).join(', ');
                        setSampleCall(`${safeName} ${callArgs}`);
                      }}
                      placeholder={`arg ${i + 1}`}
                      className="w-24 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] outline-none"
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Generated Macro + Expanded Preview */}
          <div className="flex min-h-0 flex-col divide-y divide-[var(--border-hairline)] bg-[var(--bg-terminal)]">
            <div className="flex flex-1 flex-col overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[10.5px] font-medium uppercase tracking-wide text-[var(--text-secondary)]">
                <span>Generated %macro Definition</span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 normal-case text-[10px] hover:bg-[var(--bg-hover)]"
                >
                  {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="flex-1 overflow-auto p-3 font-mono text-[12px] leading-5 text-[var(--syn-instr)] whitespace-pre">
                {generatedMacro}
              </pre>
            </div>

            <div className="flex flex-1 flex-col overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[10.5px] font-medium uppercase tracking-wide text-[var(--text-secondary)]">
                <span>Live Preprocessor Expansion</span>
                <span className={`font-mono normal-case text-[10px] ${errors.length ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {errors.length ? `${errors.length} error(s)` : `${previewResult.lines.length} expanded line(s)`}
                </span>
              </div>
              {errors.length > 0 ? (
                <div className="flex-1 overflow-auto p-3 font-mono text-[11.5px] text-rose-400 space-y-1">
                  {errors.map((err, i) => (
                    <div key={i}>Line {err.line}: {err.message}</div>
                  ))}
                </div>
              ) : (
                <pre className="flex-1 overflow-auto p-3 font-mono text-[12px] leading-5 text-[var(--text-primary)] whitespace-pre">
                  {previewResult.expandedText || '; (empty expansion — condition false or 0 %rep iterations)'}
                </pre>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={errors.length > 0}
            onClick={() => {
              onInsert(`${generatedMacro}\n`);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 border border-[var(--accent)] bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <ArrowDownToLine className="h-3.5 w-3.5" />
            Insert Macro into Editor
          </button>
        </div>
      </div>
    </div>
  );
};
