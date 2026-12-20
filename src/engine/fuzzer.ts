import { CompiledProgram, MemoryProtections, VfsFile } from './types';
import { X64Emulator } from './emulator';

export interface FuzzCaseResult {
  id: string;
  label: string;
  args: string;
  stdin: string;
  status: string;
  exitCode: number | null;
  fault: string | null;
  warnings: number;
  instructions: number;
  crashed: boolean;
  stdoutPreview: string;
}

export interface FuzzSummary {
  total: number;
  passed: number;
  crashes: number;
  timeouts: number;
  warnings: number;
  cases: FuzzCaseResult[];
}

const DEFAULT_CORPUS: { label: string; args: string; stdin: string }[] = [
  { label: 'Empty inputs', args: '', stdin: '' },
  { label: 'Zero', args: '0', stdin: '0\n' },
  { label: 'One', args: '1', stdin: '1\n' },
  { label: 'Negative (-1)', args: '-1', stdin: '-1\n' },
  { label: 'INT64_MAX', args: '9223372036854775807', stdin: '9223372036854775807\n' },
  { label: 'INT64_MIN', args: '-9223372036854775808', stdin: '-9223372036854775808\n' },
  { label: 'Hex 0x41414141', args: '0x41414141', stdin: 'AAAA\n' },
  { label: 'Multiple args', args: 'foo bar baz 42', stdin: 'hello world\n' },
  { label: 'Long stdin (128B)', args: 'long', stdin: 'A'.repeat(128) + '\n' },
  { label: 'NUL / control bytes', args: 'ctrl', stdin: '\x01\x02\x03\xff\n' },
  { label: 'Whitespace only', args: '   ', stdin: '   \t\n' },
  { label: 'Unicode UTF-8', args: 'utf8', stdin: 'café 🚀\n' },
];

export function runFuzzer(
  program: CompiledProgram,
  vfsFiles: VfsFile[],
  protections: MemoryProtections,
  extraCount = 12,
  maxSteps = 40000,
): FuzzSummary {
  const corpus = [...DEFAULT_CORPUS];
  let seed = 0x1337beef;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed;
  };
  for (let i = 0; i < extraCount; i++) {
    const r = rand();
    const n = (r % 2 === 0 ? 1 : -1) * (r & 0xffff);
    const len = (r % 24) + 1;
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789!@#$%';
    let s = '';
    for (let j = 0; j < len; j++) s += chars[rand() % chars.length];
    corpus.push({
      label: `Rand #${i + 1} (${n})`,
      args: `${n} ${s.slice(0, 6)}`,
      stdin: `${s}\n`,
    });
  }

  const cases: FuzzCaseResult[] = [];
  let crashes = 0;
  let timeouts = 0;
  let warnTotal = 0;

  for (let i = 0; i < corpus.length; i++) {
    const c = corpus[i];
    const emu = new X64Emulator(true);
    emu.setVfsFiles(vfsFiles);
    emu.setProtections(protections);
    emu.loadProgram(program, c.args, c.stdin);
    emu.sendStdinEof();
    emu.run(new Set(), maxSteps);
    const s = emu.getSnapshot();
    const timedOut = s.status === 'paused' && s.instructionsExecuted >= maxSteps;
    const crashed = s.status === 'error' || Boolean(s.lastFault) || (s.exitCode !== null && s.exitCode >= 128);
    if (crashed) crashes++;
    if (timedOut) timeouts++;
    warnTotal += s.warnings.length;
    cases.push({
      id: `fuzz-${i}`,
      label: c.label,
      args: c.args,
      stdin: c.stdin,
      status: timedOut ? 'timeout' : s.status,
      exitCode: s.exitCode,
      fault: s.lastFault ?? (timedOut ? `Exceeded ${maxSteps} instructions` : s.lastError),
      warnings: s.warnings.length,
      instructions: s.instructionsExecuted,
      crashed: crashed || timedOut,
      stdoutPreview: s.stdout.replace(/\n/g, '\\n').slice(0, 48),
    });
  }

  return {
    total: cases.length,
    passed: cases.length - crashes - timeouts,
    crashes,
    timeouts,
    warnings: warnTotal,
    cases,
  };
}
