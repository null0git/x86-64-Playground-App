import {
  CPUSnapshot,
  CompiledProgram,
  GP_REGISTERS,
  MemoryProtections,
  MemoryWatchpoint,
  ProjectBundle,
  TraceEntry,
  VfsFile,
  WatchItem,
  WorkspaceTab,
} from './types';
import { formatHex64 } from './emulator';

function escHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function serializeProjectBundle(input: {
  tabs: WorkspaceTab[];
  activeTabId: string;
  vfsFiles: VfsFile[];
  watchItems: WatchItem[];
  watchpoints: MemoryWatchpoint[];
  protections: MemoryProtections;
}): string {
  const bundle: ProjectBundle = {
    format: 'x64proj',
    version: 1,
    exportedAt: new Date().toISOString(),
    ...input,
  };
  return JSON.stringify(bundle, null, 2);
}

export function parseProjectBundle(raw: string): ProjectBundle | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ProjectBundle>;
    if (parsed.format !== 'x64proj' || !Array.isArray(parsed.tabs) || parsed.tabs.length === 0) {
      return null;
    }
    return {
      format: 'x64proj',
      version: parsed.version ?? 1,
      exportedAt: parsed.exportedAt ?? new Date().toISOString(),
      tabs: parsed.tabs,
      activeTabId: parsed.activeTabId ?? parsed.tabs[0].id,
      vfsFiles: Array.isArray(parsed.vfsFiles) ? parsed.vfsFiles : [],
      watchItems: Array.isArray(parsed.watchItems) ? parsed.watchItems : [],
      watchpoints: Array.isArray(parsed.watchpoints) ? parsed.watchpoints : [],
      protections: parsed.protections ?? {
        nx: true,
        roText: true,
        stackCanary: false,
        aslr: false,
        unalignedWarn: true,
      },
    };
  } catch {
    return null;
  }
}

export function traceToCsv(trace: TraceEntry[]): string {
  const header = 'step,address,line,instruction,flags,memReads,memWrites,changedRegs';
  const rows = trace.map((t) => {
    const instr = `"${(t.mnemonic + ' ' + t.operandsRaw).trim().replace(/"/g, '""')}"`;
    const changed = `"${Object.entries(t.changedRegs)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')}"`;
    return `${t.step},${t.address},${t.line},${instr},${t.flags},${t.memReads},${t.memWrites},${changed}`;
  });
  return [header, ...rows].join('\n');
}

export function buildHtmlDebugReport(opts: {
  tab: WorkspaceTab;
  snapshot: CPUSnapshot;
  program: CompiledProgram | null;
  trace: TraceEntry[];
}): string {
  const { tab, snapshot, program, trace } = opts;
  const regRows = GP_REGISTERS.map(
    (r) =>
      `<tr><td class="k">${r}</td><td class="v">${formatHex64(snapshot.regs[r])}</td><td>${BigInt.asIntN(64, snapshot.regs[r]).toString()}</td></tr>`,
  ).join('');

  const disRows = (program?.instructions ?? [])
    .map((ins) => {
      const hex = Array.from(ins.bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(' ');
      return `<tr><td class="a">${formatHex64(ins.address, 6)}</td><td class="h">${hex}</td><td class="m">${escHtml((ins.repPrefix ? ins.repPrefix + ' ' : '') + ins.mnemonic + ' ' + ins.operandsRaw)}</td><td>L${ins.sourceLine}</td></tr>`;
    })
    .join('');

  const traceRows = trace
    .slice(-200)
    .map(
      (t) =>
        `<tr><td>${t.step}</td><td class="a">${escHtml(t.address)}</td><td>${escHtml(t.mnemonic + ' ' + t.operandsRaw)}</td><td>${escHtml(t.flags)}</td><td class="c">${escHtml(Object.entries(t.changedRegs).map(([k, v]) => `${k}=${v}`).join(' '))}</td></tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Debug Report — ${escHtml(tab.name)}</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; background: #0f1117; color: #e2e8f0; margin: 0; padding: 24px; }
  h1 { margin: 0 0 6px; font-size: 20px; }
  .meta { color: #94a3b8; font-size: 12px; margin-bottom: 20px; font-family: ui-monospace, monospace; }
  .grid { display: grid; grid-template-columns: 320px 1fr; gap: 16px; margin-bottom: 16px; }
  .card { background: #161922; border: 1px solid #262b38; padding: 14px; }
  .card h2 { margin: 0 0 10px; font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: #94a3b8; }
  table { width: 100%; border-collapse: collapse; font-family: ui-monospace, monospace; font-size: 12px; }
  td, th { padding: 3px 6px; border-bottom: 1px solid #202532; text-align: left; }
  .k { color: #7dd3fc; font-weight: 600; }
  .v, .a { color: #cbd5e1; }
  .h { color: #64748b; }
  .m { color: #fbbf24; }
  .c { color: #34d399; }
  pre { margin: 0; background: #0c0e14; padding: 12px; overflow: auto; font-family: ui-monospace, monospace; font-size: 12px; line-height: 1.5; border: 1px solid #202532; }
  @media (max-width: 820px) { .grid { grid-template-columns: 1fr; } }
</style>
</head>
<body>
  <h1>x86-64 Playground — Debug Report</h1>
  <div class="meta">${escHtml(tab.name)} · ${escHtml(snapshot.cpuMode)} · ${escHtml(tab.dialect)} · status=${escHtml(snapshot.status)} · exit=${snapshot.exitCode ?? 'none'} · instr=${snapshot.instructionsExecuted} · estCycles=${snapshot.estCycles.toFixed(1)} · read=${snapshot.memReadBytes}B · write=${snapshot.memWriteBytes}B</div>
  <div class="grid">
    <div class="card">
      <h2>Registers</h2>
      <table><tbody>${regRows}</tbody></table>
    </div>
    <div class="card">
      <h2>Source Code</h2>
      <pre>${escHtml(tab.code)}</pre>
    </div>
  </div>
  <div class="card" style="margin-bottom:16px">
    <h2>Stdout</h2>
    <pre>${escHtml(snapshot.stdout || '(empty)')}</pre>
  </div>
  <div class="card" style="margin-bottom:16px">
    <h2>Disassembly &amp; Machine Code</h2>
    <table><thead><tr><th>Addr</th><th>Bytes</th><th>Instruction</th><th>Line</th></tr></thead><tbody>${disRows}</tbody></table>
  </div>
  ${trace.length > 0 ? `<div class="card"><h2>Execution Trace (last ${Math.min(trace.length, 200)} steps)</h2><table><thead><tr><th>#</th><th>Addr</th><th>Instr</th><th>Flags</th><th>Changes</th></tr></thead><tbody>${traceRows}</tbody></table></div>` : ''}
</body>
</html>`;
}
