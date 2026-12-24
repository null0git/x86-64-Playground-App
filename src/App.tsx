import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  StepForward,
  StepBack,
  CornerDownRight,
  RotateCcw,
  Square,
  Hammer,
  FolderOpen,
  Save,
  X,
  Sun,
  Moon,
  Download,
  BookOpen,
  BookMarked,
  WifiOff,
  Search,
  Plus,
  FileDown,
  Shield,
  Package,
  Palette,
  Blocks,
  Wand2,
  GraduationCap,
} from 'lucide-react';
import {
  AssemblerDialect,
  BenchmarkResult,
  CPUSnapshot,
  CompiledProgram,
  CpuMode,
  ElfInfo,
  GP_REGISTERS,
  MemoryProtections,
  MemoryWatchpoint,
  RegisterName,
  TestCase,
  TestResult,
  TraceEntry,
  VfsFile,
  WatchItem,
  WorkspaceTab,
} from './engine/types';
import { EXAMPLE_PROGRAMS } from './engine/examples';
import { assembleProgram, DATA_BASE } from './engine/assembler';
import { formatHex64, formatXmmHex, X64Emulator } from './engine/emulator';
import { evalDebugExpr, formatWatchValue } from './engine/expr';
import { parseElf64 } from './engine/elf';
import {
  buildHtmlDebugReport,
  parseProjectBundle,
  serializeProjectBundle,
} from './engine/bundle';
import { AsmEditor } from './components/AsmEditor';
import { RegistersPanel } from './components/RegistersPanel';
import { InspectorTab, MemoryPanel } from './components/MemoryPanel';
import { ConsolePanel, ConsoleTab } from './components/ConsolePanel';
import { DesktopBuildModal } from './components/DesktopBuildModal';
import { ReferenceModal } from './components/ReferenceModal';
import { ProtectionsModal } from './components/ProtectionsModal';
import { ThemeSettingsModal } from './components/ThemeSettingsModal';
import { MacroWizardModal } from './components/MacroWizardModal';
import { VisualStudioModal } from './components/VisualStudioModal';
import { CommandPalette, PaletteAction } from './components/CommandPalette';
import {
  CUSTOM_THEME_STORAGE_KEY,
  CustomThemeState,
  applyThemeToDocument,
  loadSavedCustomTheme,
} from './engine/themes';
import { useOnlineStatus, usePWAInstall } from './hooks/usePWAInstall';
import { useDesktopBridge } from './hooks/useDesktopBridge';
import { handleGdbServerCommand } from './engine/gdbRemote';

const STORAGE_KEY = 'x64_playground_workspace_v1';
const THEME_KEY = 'x64_playground_theme';
const LOW_RAM_KEY = 'x64_playground_low_ram';
const WATCH_KEY = 'x64_playground_watches_v1';
const WATCHPOINTS_KEY = 'x64_playground_watchpoints_v1';
const VFS_KEY = 'x64_playground_vfs_v1';
const PROTECTIONS_KEY = 'x64_playground_protections_v1';

const DEFAULT_PROTECTIONS: MemoryProtections = {
  nx: true,
  roText: true,
  stackCanary: false,
  aslr: false,
  unalignedWarn: true,
};

const CPU_MODE_LABELS: Record<CpuMode, string> = {
  'x86-64': '64b',
  'x86-32': '32b',
  'real-16': '16b',
};

const DEFAULT_VFS_FILES: VfsFile[] = [
  { path: '/notes.txt', content: 'Hello from offline VFS!\n' },
];

const DIALECT_LABELS: Record<AssemblerDialect, string> = {
  nasm: 'NASM',
  'gas-intel': 'GAS (Intel)',
  'gas-att': 'GAS (AT&T)',
  fasm: 'FASM',
};

function defaultTabs(): WorkspaceTab[] {
  const hello = EXAMPLE_PROGRAMS[0];
  return [
    {
      id: 'tab-main',
      name: 'main.asm',
      dialect: hello.dialect,
      code: hello.code,
      args: hello.args,
    },
  ];
}

function loadSavedTabs(): WorkspaceTab[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultTabs();
    const parsed = JSON.parse(raw) as WorkspaceTab[];
    if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].code !== undefined) {
      return parsed;
    }
  } catch {
    // Fallback cleanly
  }
  return defaultTabs();
}

function loadSavedWatches(): WatchItem[] {
  try {
    const raw = localStorage.getItem(WATCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as WatchItem[];
    if (Array.isArray(parsed)) {
      return parsed.filter((w) => w && typeof w.id === 'string' && typeof w.expr === 'string');
    }
  } catch {
    // ignore
  }
  return [];
}

function loadSavedWatchpoints(): MemoryWatchpoint[] {
  try {
    const raw = localStorage.getItem(WATCHPOINTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MemoryWatchpoint[];
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (wp) => wp && typeof wp.id === 'string' && typeof wp.addrExpr === 'string',
      );
    }
  } catch {
    // ignore
  }
  return [];
}

function loadSavedVfsFiles(): VfsFile[] {
  try {
    const raw = localStorage.getItem(VFS_KEY);
    if (!raw) return DEFAULT_VFS_FILES;
    const parsed = JSON.parse(raw) as VfsFile[];
    if (Array.isArray(parsed)) {
      return parsed.filter((f) => f && typeof f.path === 'string' && typeof f.content === 'string');
    }
  } catch {
    // ignore
  }
  return DEFAULT_VFS_FILES;
}

function loadSavedProtections(): MemoryProtections {
  try {
    const raw = localStorage.getItem(PROTECTIONS_KEY);
    if (!raw) return DEFAULT_PROTECTIONS;
    const parsed = JSON.parse(raw) as Partial<MemoryProtections>;
    return { ...DEFAULT_PROTECTIONS, ...parsed };
  } catch {
    return DEFAULT_PROTECTIONS;
  }
}

function detectCpuModeFromSource(code: string): CpuMode | undefined {
  if (/^\s*\[?\s*bits\s+16\s*\]?/im.test(code) || /^\s*org\s+0x7c00\b/im.test(code)) {
    return 'real-16';
  }
  if (/^\s*\[?\s*bits\s+32\s*\]?/im.test(code)) {
    return 'x86-32';
  }
  return undefined;
}

function starterCodeForDialect(dialect: AssemblerDialect): string {
  if (dialect === 'gas-att') {
    return `.section .text\n.globl _start\n_start:\n    mov $60, %rax\n    xor %rdi, %rdi\n    syscall\n`;
  }
  if (dialect === 'gas-intel') {
    return `.intel_syntax noprefix\n.section .text\n.globl _start\n_start:\n    mov rax, 60\n    xor rdi, rdi\n    syscall\n`;
  }
  if (dialect === 'fasm') {
    return `format ELF64 executable 3\nentry _start\n\nsegment readable executable\n_start:\n    mov rax, 60\n    xor rdi, rdi\n    syscall\n`;
  }
  return `section .text\nglobal _start\n\n_start:\n    mov rax, 60\n    xor rdi, rdi\n    syscall\n`;
}

export default function App() {
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const desktop = useDesktopBridge();

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  const [customTheme, setCustomTheme] = useState<CustomThemeState>(loadSavedCustomTheme);

  const [lowRamMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(LOW_RAM_KEY);
      return saved ? saved === 'true' : true;
    } catch {
      return true;
    }
  });

  const [tabs, setTabs] = useState<WorkspaceTab[]>(loadSavedTabs);
  const [activeTabId, setActiveTabId] = useState<string>(() => loadSavedTabs()[0].id);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );

  const emuRef = useRef<X64Emulator | null>(null);
  if (!emuRef.current) {
    emuRef.current = new X64Emulator(lowRamMode);
  }

  const [program, setProgram] = useState<CompiledProgram | null>(null);
  const [snapshot, setSnapshot] = useState<CPUSnapshot>(() => emuRef.current!.getSnapshot());
  const [breakpoints, setBreakpoints] = useState<Set<number>>(new Set());
  const [breakpointConditions, setBreakpointConditions] = useState<Record<number, string>>({});
  const [watchItems, setWatchItems] = useState<WatchItem[]>(loadSavedWatches);
  const [watchpoints, setWatchpoints] = useState<MemoryWatchpoint[]>(loadSavedWatchpoints);
  const [vfsFiles, setVfsFiles] = useState<VfsFile[]>(loadSavedVfsFiles);
  const [protections, setProtections] = useState<MemoryProtections>(loadSavedProtections);
  const [benchmarks, setBenchmarks] = useState<BenchmarkResult[]>([]);
  const [liveTrace, setLiveTrace] = useState<TraceEntry[]>([]);
  const [baselineTrace, setBaselineTrace] = useState<TraceEntry[]>([]);
  const [testResults, setTestResults] = useState<TestResult[]>([]);
  const [focusLineReq, setFocusLineReq] = useState<{ line: number; seq: number } | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('disasm');
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('output');
  const [memoryAddress, setMemoryAddress] = useState<bigint>(DATA_BASE);
  const [elfInfo, setElfInfo] = useState<ElfInfo | null>(null);
  const [cursor, setCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [stdinQueue, setStdinQueue] = useState('');
  const [gdbServerRunning, setGdbServerRunning] = useState(false);
  const [gdbServerClients, setGdbServerClients] = useState(0);
  const [gdbServerLog, setGdbServerLog] = useState<string[]>([]);

  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [tabNameDraft, setTabNameDraft] = useState('');

  const [showExamples, setShowExamples] = useState(false);
  const [showRefModal, setShowRefModal] = useState(false);
  const [showBuildModal, setShowBuildModal] = useState(false);
  const [showProtectionsModal, setShowProtectionsModal] = useState(false);
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showMacroWizard, setShowMacroWizard] = useState(false);
  const [showVisualStudio, setShowVisualStudio] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [heatmapEnabled, setHeatmapEnabled] = useState(true);
  const [heatVersion, setHeatVersion] = useState(0);
  const [memSnapVersion, setMemSnapVersion] = useState(0);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [draggingWindow, setDraggingWindow] = useState(false);
  const [gdbLog, setGdbLog] = useState<string[]>([
    'x86-64 offline debugger ready. Type "help" for commands.',
  ]);

  // Resizable split ratios
  const [rightPaneWidth, setRightPaneWidth] = useState(46); // percent
  const [consoleHeight, setConsoleHeight] = useState(195); // px
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bundleInputRef = useRef<HTMLInputElement>(null);

  // Sync dark mode class and custom theme CSS tokens on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    applyThemeToDocument(root, customTheme, darkMode);
    try {
      localStorage.setItem(THEME_KEY, darkMode ? 'dark' : 'light');
      localStorage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(customTheme));
    } catch {
      // ignore
    }
  }, [darkMode, customTheme]);

  // Persist workspace tabs offline in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs));
    } catch {
      // ignore quota
    }
  }, [tabs]);

  // Persist watch expressions offline in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(WATCH_KEY, JSON.stringify(watchItems));
    } catch {
      // ignore quota
    }
  }, [watchItems]);

  // Persist watchpoints & sync with emulator
  useEffect(() => {
    emuRef.current?.setWatchpoints(watchpoints);
    try {
      localStorage.setItem(WATCHPOINTS_KEY, JSON.stringify(watchpoints));
    } catch {
      // ignore
    }
  }, [watchpoints]);

  // Persist VFS files & sync with emulator
  useEffect(() => {
    emuRef.current?.setVfsFiles(vfsFiles);
    try {
      localStorage.setItem(VFS_KEY, JSON.stringify(vfsFiles));
    } catch {
      // ignore
    }
  }, [vfsFiles]);

  // Persist memory protections & sync with emulator
  useEffect(() => {
    emuRef.current?.setProtections(protections);
    try {
      localStorage.setItem(PROTECTIONS_KEY, JSON.stringify(protections));
    } catch {
      // ignore
    }
  }, [protections]);

  // Build %include map from all workspace tabs so multi-file includes resolve offline
  const includesMap = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const tab of tabs) {
      map[tab.name] = tab.code;
    }
    return map;
  }, [tabs]);

  // Sync low-RAM mode with emulator
  useEffect(() => {
    emuRef.current?.setLowRamMode(lowRamMode);
    setSnapshot(emuRef.current!.getSnapshot());
    try {
      localStorage.setItem(LOW_RAM_KEY, String(lowRamMode));
    } catch {
      // ignore
    }
  }, [lowRamMode]);

  const lastBuiltSigRef = useRef<string>('');
  const activeCpuMode: CpuMode = activeTab.cpuMode ?? 'x86-64';
  const currentSourceSig = `${activeTab.id}::${activeTab.dialect}::${activeCpuMode}::${activeTab.code}`;
  const [liveDiagnostics, setLiveDiagnostics] = useState<CompiledProgram['diagnostics']>([]);

  const syncTraceAndSnapshot = useCallback(() => {
    const snap = emuRef.current!.getSnapshot();
    setSnapshot(snap);
    setLiveTrace(emuRef.current!.getTrace());
    return snap;
  }, []);

  const assembleCurrent = useCallback(
    (autoSwitchConsole = false, customStdin?: string): CompiledProgram => {
      const compiled = assembleProgram(activeTab.code, activeTab.dialect, includesMap, activeCpuMode);
      lastBuiltSigRef.current = `${activeTab.id}::${activeTab.dialect}::${activeCpuMode}::${activeTab.code}`;
      setProgram(compiled);
      setLiveDiagnostics(compiled.diagnostics);
      emuRef.current!.setVfsFiles(vfsFiles);
      emuRef.current!.setWatchpoints(watchpoints);
      emuRef.current!.setProtections(protections);
      emuRef.current!.setTraceRecording(true);
      emuRef.current!.loadProgram(compiled, activeTab.args, customStdin ?? stdinQueue);
      syncTraceAndSnapshot();
      setMemSnapVersion((v) => v + 1);
      if (compiled.elfBytes) {
        setElfInfo(parseElf64(activeTab.name.replace(/\.[^.]+$/, '') + '.elf', compiled.elfBytes));
      } else if (activeCpuMode !== 'x86-64') {
        setElfInfo(null);
      }
      if (!compiled.ok && autoSwitchConsole) {
        setConsoleTab('problems');
      }
      return compiled;
    },
    [activeTab.id, activeTab.code, activeTab.dialect, activeTab.args, activeTab.name, activeCpuMode, stdinQueue, includesMap, vfsFiles, watchpoints, protections, syncTraceAndSnapshot],
  );

  // Initial assembly on mount so debugger panels are immediately populated
  useEffect(() => {
    assembleCurrent(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced live syntax/semantic checking so mistakes turn red as you type
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const check = assembleProgram(activeTab.code, activeTab.dialect, includesMap, activeCpuMode);
      setLiveDiagnostics(check.diagnostics);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeTab.code, activeTab.dialect, activeCpuMode, includesMap]);

  const handleRun = useCallback(() => {
    const currentStatus = snapshot.status;
    let compiled = program;
    const isDirty = lastBuiltSigRef.current !== currentSourceSig;
    if (isDirty || !compiled || !compiled.ok || currentStatus === 'exited' || currentStatus === 'idle' || currentStatus === 'error') {
      compiled = assembleCurrent(true);
      if (!compiled.ok) return;
    }
    emuRef.current!.run(breakpoints, 250000, breakpointConditions);
    const snap = syncTraceAndSnapshot();
    if (snap.status === 'exited' || snap.stdout.length > 0 || snap.status === 'waiting_input' || snap.lastFault) {
      setConsoleTab('output');
    }
  }, [snapshot.status, program, currentSourceSig, assembleCurrent, breakpoints, breakpointConditions, syncTraceAndSnapshot]);

  const handleStepInto = useCallback(() => {
    let compiled = program;
    const isDirty = lastBuiltSigRef.current !== currentSourceSig;
    if (isDirty || !compiled || !compiled.ok || snapshot.status === 'idle' || snapshot.status === 'error') {
      compiled = assembleCurrent(true);
      if (!compiled.ok) return;
    }
    if (snapshot.status === 'exited') {
      emuRef.current!.loadProgram(compiled, activeTab.args, stdinQueue);
    }
    emuRef.current!.step();
    syncTraceAndSnapshot();
  }, [program, currentSourceSig, snapshot.status, assembleCurrent, activeTab.args, stdinQueue, syncTraceAndSnapshot]);

  const handleStepOver = useCallback(() => {
    let compiled = program;
    const isDirty = lastBuiltSigRef.current !== currentSourceSig;
    if (isDirty || !compiled || !compiled.ok || snapshot.status === 'idle' || snapshot.status === 'error') {
      compiled = assembleCurrent(true);
      if (!compiled.ok) return;
    }
    if (snapshot.status === 'exited') {
      emuRef.current!.loadProgram(compiled, activeTab.args, stdinQueue);
    }
    emuRef.current!.stepOver(breakpoints, breakpointConditions);
    syncTraceAndSnapshot();
  }, [program, currentSourceSig, snapshot.status, assembleCurrent, activeTab.args, stdinQueue, breakpoints, breakpointConditions, syncTraceAndSnapshot]);

  const handleStepBack = useCallback(() => {
    if (emuRef.current!.stepBack()) {
      setSnapshot(emuRef.current!.getSnapshot());
    }
  }, []);

  const handleStepForward = useCallback(() => {
    if (emuRef.current!.stepForward()) {
      setSnapshot(emuRef.current!.getSnapshot());
    }
  }, []);

  const handleScrubTo = useCallback((index: number) => {
    emuRef.current!.scrubTo(index);
    setSnapshot(emuRef.current!.getSnapshot());
  }, []);

  const handleEditRegister = useCallback((reg: RegisterName, val: bigint) => {
    emuRef.current!.setRegisterValue(reg, val);
    setSnapshot(emuRef.current!.getSnapshot());
  }, []);

  const handleRestart = useCallback(() => {
    assembleCurrent(false);
  }, [assembleCurrent]);

  const handleStop = useCallback(() => {
    if (program) {
      emuRef.current!.loadProgram(program, activeTab.args, stdinQueue);
      setSnapshot(emuRef.current!.getSnapshot());
    }
  }, [program, activeTab.args, stdinQueue]);

  const handleRunGdbCommand = useCallback(
    (rawCmd: string) => {
      const cmd = rawCmd.trim();
      const lower = cmd.toLowerCase();
      const append = (...lines: string[]) =>
        setGdbLog((prev) => [...prev.slice(-180), `(gdb) ${cmd}`, ...lines]);

      if (lower === 'clear') {
        setGdbLog(['Cleared. Type "help" for commands.']);
        return;
      }
      if (lower === 'help' || lower === 'h') {
        append(
          'Commands:',
          '  info reg | regs         Print all GP registers & RFLAGS',
          '  x/16bx <addr|$reg|sym>  Examine bytes in hex + ASCII',
          '  x/4gx <addr|$reg|sym>   Examine 64-bit qwords',
          '  set $rax = 0x42         Patch a register live',
          '  b <line> [if <cond>]    Add breakpoint (optional condition)',
          '  del <line>              Remove breakpoint',
          '  si | ni | sb | sf | c   Step in, over, back, forward, continue',
          '  reset | clear           Reset CPU or clear console',
        );
        return;
      }
      if (lower === 'info reg' || lower === 'info registers' || lower === 'regs') {
        const s = emuRef.current!.getSnapshot();
        const lines: string[] = [];
        for (let i = 0; i < GP_REGISTERS.length; i += 2) {
          const r1 = GP_REGISTERS[i];
          const r2 = GP_REGISTERS[i + 1];
          const left = `${r1.padEnd(4)} ${formatHex64(s.regs[r1])}`;
          const right = r2 ? `   ${r2.padEnd(4)} ${formatHex64(s.regs[r2])}` : '';
          lines.push(left + right);
        }
        lines.push(`rflags ${formatHex64(s.rflagsValue, 4)}`);
        append(...lines);
        return;
      }
      if (lower === 'si' || lower === 's') {
        handleStepInto();
        const s = emuRef.current!.getSnapshot();
        append(`RIP = ${formatHex64(s.regs.rip, 6)} (line ${s.currentLine ?? '?'})`);
        return;
      }
      if (lower === 'ni' || lower === 'n') {
        handleStepOver();
        const s = emuRef.current!.getSnapshot();
        append(`RIP = ${formatHex64(s.regs.rip, 6)} (line ${s.currentLine ?? '?'})`);
        return;
      }
      if (lower === 'sb' || lower === 'back') {
        const ok = emuRef.current!.stepBack();
        const s = emuRef.current!.getSnapshot();
        setSnapshot(s);
        append(ok ? `Rewound to RIP = ${formatHex64(s.regs.rip, 6)} (line ${s.currentLine ?? '?'})` : 'History empty.');
        return;
      }
      if (lower === 'sf' || lower === 'fwd' || lower === 'forward') {
        const ok = emuRef.current!.stepForward();
        const s = emuRef.current!.getSnapshot();
        setSnapshot(s);
        append(ok ? `Stepped forward to RIP = ${formatHex64(s.regs.rip, 6)} (line ${s.currentLine ?? '?'})` : 'Already at latest frame.');
        return;
      }
      if (lower === 'c' || lower === 'continue' || lower === 'r' || lower === 'run') {
        handleRun();
        const s = emuRef.current!.getSnapshot();
        append(`Status: ${s.status}${s.exitCode !== null ? ` (exit ${s.exitCode})` : ''}${s.lastBreakpointNote ? ` — ${s.lastBreakpointNote}` : ''}`);
        return;
      }
      if (lower === 'reset') {
        handleStop();
        append('Process reset.');
        return;
      }
      const bpCond = cmd.match(/^b(?:reak)?\s+(\d+)\s+if\s+(.+)$/i);
      if (bpCond) {
        const ln = parseInt(bpCond[1], 10);
        const cond = bpCond[2].trim();
        setBreakpoints((prev) => new Set(prev).add(ln));
        setBreakpointConditions((prev) => ({ ...prev, [ln]: cond }));
        append(`Conditional breakpoint set at line ${ln} (if ${cond})`);
        return;
      }
      const bpAdd = lower.match(/^b(?:reak)?\s+(\d+)$/);
      if (bpAdd) {
        const ln = parseInt(bpAdd[1], 10);
        setBreakpoints((prev) => new Set(prev).add(ln));
        append(`Breakpoint set at line ${ln}`);
        return;
      }
      const bpDel = lower.match(/^del(?:ete)?\s+(\d+)$/);
      if (bpDel) {
        const ln = parseInt(bpDel[1], 10);
        setBreakpoints((prev) => {
          const next = new Set(prev);
          next.delete(ln);
          return next;
        });
        setBreakpointConditions((prev) => {
          const next = { ...prev };
          delete next[ln];
          return next;
        });
        append(`Breakpoint deleted at line ${ln}`);
        return;
      }
      const setMatch = cmd.match(/^set\s+\$([a-z0-9]+)\s*=\s*(.+)$/i);
      if (setMatch) {
        const reg = setMatch[1].toLowerCase() as RegisterName;
        if (!GP_REGISTERS.includes(reg)) {
          append(`Unknown register: ${reg}`);
          return;
        }
        try {
          const val = BigInt(setMatch[2].trim());
          emuRef.current!.setRegisterValue(reg, val);
          setSnapshot(emuRef.current!.getSnapshot());
          append(`$${reg} = ${formatHex64(val)}`);
        } catch {
          append(`Invalid value: ${setMatch[2]}`);
        }
        return;
      }
      const xMatch = cmd.match(/^x\/(\d+)([bg])x?\s+(.+)$/i);
      if (xMatch) {
        const count = Math.min(Number(xMatch[1]), 64);
        const unit = xMatch[2].toLowerCase();
        const targetRaw = xMatch[3].trim();
        const s = emuRef.current!.getSnapshot();
        let addr: bigint | null = null;
        const cleanReg = targetRaw.replace(/^\$/, '').toLowerCase() as RegisterName;
        if (GP_REGISTERS.includes(cleanReg)) addr = s.regs[cleanReg];
        else if (program?.symbols.has(targetRaw)) addr = program.symbols.get(targetRaw)!;
        else {
          try {
            addr = BigInt(targetRaw.startsWith('0x') ? targetRaw : '0x' + targetRaw);
          } catch {
            addr = null;
          }
        }
        if (addr === null) {
          append(`Cannot resolve address: ${targetRaw}`);
          return;
        }
        if (unit === 'b') {
          const bytes = emuRef.current!.readBytes(addr, count);
          const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join(' ');
          const ascii = Array.from(bytes).map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join('');
          append(`${formatHex64(addr, 8)}:  ${hex}  |${ascii}|`);
        } else {
          const bytes = emuRef.current!.readBytes(addr, count * 8);
          const lines: string[] = [];
          for (let i = 0; i < count; i++) {
            let v = 0n;
            for (let b = 0; b < 8; b++) v |= BigInt(bytes[i * 8 + b]) << BigInt(b * 8);
            lines.push(`${formatHex64(addr + BigInt(i * 8), 8)}:  ${formatHex64(v)}`);
          }
          append(...lines);
        }
        return;
      }

      append(`Unknown command "${cmd}". Type "help".`);
    },
    [handleStepInto, handleStepOver, handleRun, handleStop, program],
  );

  const handleSendStdin = useCallback(
    (text: string) => {
      const cur = emuRef.current!.getSnapshot();
      if (cur.status === 'waiting_input') {
        emuRef.current!.appendStdin(text);
        emuRef.current!.run(breakpoints, 250000, breakpointConditions);
        syncTraceAndSnapshot();
      } else {
        setStdinQueue((prev) => prev + text);
        emuRef.current!.appendStdin(text);
        setSnapshot(emuRef.current!.getSnapshot());
      }
    },
    [breakpoints, breakpointConditions, syncTraceAndSnapshot],
  );

  const handleSendEof = useCallback(() => {
    emuRef.current!.sendStdinEof();
    const cur = emuRef.current!.getSnapshot();
    if (cur.status === 'paused' || cur.status === 'running') {
      emuRef.current!.run(breakpoints, 250000, breakpointConditions);
    }
    syncTraceAndSnapshot();
  }, [breakpoints, breakpointConditions, syncTraceAndSnapshot]);

  const handleSendKey = useCallback(
    (code: number) => {
      emuRef.current!.pushKey(code);
      const cur = emuRef.current!.getSnapshot();
      if (cur.status === 'waiting_input' || cur.status === 'paused') {
        emuRef.current!.run(breakpoints, 50000, breakpointConditions);
      }
      syncTraceAndSnapshot();
    },
    [breakpoints, breakpointConditions, syncTraceAndSnapshot],
  );

  const getMemAccessLog = useCallback(() => emuRef.current!.getMemAccessLog(), []);

  const handleClearMemAccessLog = useCallback(() => {
    emuRef.current!.clearMemAccessLog();
    setSnapshot(emuRef.current!.getSnapshot());
  }, []);

  const handleSyncHardware = useCallback(() => {
    setSnapshot(emuRef.current!.getSnapshot());
  }, []);

  const handleStartGdbServer = useCallback(
    async (port: number) => {
      const msg = await desktop.startGdbServer(port);
      setGdbServerRunning(true);
      setGdbServerLog((prev) => [...prev.slice(-120), `Server started: ${msg}`]);
      return msg;
    },
    [desktop],
  );

  const handleStopGdbServer = useCallback(async () => {
    const msg = await desktop.stopGdbServer();
    setGdbServerRunning(false);
    setGdbServerClients(0);
    setGdbServerLog((prev) => [...prev.slice(-120), 'Server stopped.']);
    return msg;
  }, [desktop]);

  const gdbContextRef = useRef({
    program,
    breakpoints,
    breakpointConditions,
    syncTraceAndSnapshot,
  });
  gdbContextRef.current = {
    program,
    breakpoints,
    breakpointConditions,
    syncTraceAndSnapshot,
  };

  useEffect(() => {
    if (!desktop.isTauri) return;
    desktop.getGdbServerStatus().then((st) => {
      setGdbServerRunning(st.running);
      setGdbServerClients(st.clients);
    });
  }, [desktop]);

  useEffect(() => {
    if (!desktop.isTauri || !gdbServerRunning) return;
    const unsub = desktop.subscribeGdbServerEvents(
      (id, payload) => {
        const ctx = gdbContextRef.current;
        let reply = 'E01';
        try {
          reply = handleGdbServerCommand(
            payload,
            emuRef.current!,
            ctx.program,
            ctx.breakpoints,
            ctx.breakpointConditions,
            (nextBp) => setBreakpoints(nextBp),
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          reply = payload.startsWith('q') || payload.startsWith('Q') || payload.startsWith('v') ? '' : 'E01';
          setGdbServerLog((prev) => [...prev.slice(-120), `! Error handling '${payload}': ${msg}`]);
        }
        // Reply immediately so slow React state syncs can never cause a GDB timeout
        desktop.gdbServerReply(id, reply).catch(() => {});
        setGdbServerLog((prev) => [
          ...prev.slice(-120),
          `← ${payload}`,
          `→ ${reply.length > 80 ? reply.slice(0, 80) + '…' : reply}`,
        ]);
        ctx.syncTraceAndSnapshot();
      },
      (status, clients) => {
        setGdbServerClients(clients);
        setGdbServerLog((prev) => [...prev.slice(-120), `Client ${status} (active: ${clients})`]);
      },
      (message) => {
        setGdbServerLog((prev) => [...prev.slice(-120), message]);
      },
      true,
    );
    return unsub;
  }, [desktop, gdbServerRunning]);

  const handleClearOutput = useCallback(() => {
    setSnapshot((prev) => ({ ...prev, stdout: '', lastError: null, lastFault: null, warnings: [] }));
  }, []);

  const updateActiveTab = useCallback(
    (patch: Partial<WorkspaceTab>) => {
      setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, ...patch } : t)));
    },
    [activeTab.id],
  );

  const handleSaveFile = useCallback(async () => {
    const fileName =
      activeTab.name.endsWith('.asm') || activeTab.name.endsWith('.s') || activeTab.name.endsWith('.fasm')
        ? activeTab.name
        : `${activeTab.name}.asm`;
    if (desktop.isTauri) {
      const saved = await desktop.saveNativeFile(fileName, activeTab.code);
      if (saved) return;
    }
    const blob = new Blob([activeTab.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeTab.code, activeTab.name, desktop]);

  const handleExportElf = useCallback(() => {
    const compiled = program?.ok ? program : assembleCurrent(true);
    if (!compiled.elfBytes) return;
    const copy = new Uint8Array(compiled.elfBytes.length);
    copy.set(compiled.elfBytes);
    const blob = new Blob([copy], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeTab.name.replace(/\.[^.]+$/, '') || 'program';
    a.click();
    URL.revokeObjectURL(url);
  }, [program, assembleCurrent, activeTab.name]);

  const applyImportedBundle = useCallback(
    (raw: string) => {
      const bundle = parseProjectBundle(raw);
      if (!bundle) return false;
      setTabs(bundle.tabs);
      const nextActive = bundle.tabs.find((t) => t.id === bundle.activeTabId) ?? bundle.tabs[0];
      setActiveTabId(nextActive.id);
      setVfsFiles(bundle.vfsFiles);
      setWatchItems(bundle.watchItems);
      setWatchpoints(bundle.watchpoints);
      setProtections(bundle.protections);
      return true;
    },
    [],
  );

  const openTextSourceInTab = useCallback(
    (name: string, text: string) => {
      const lower = name.toLowerCase();
      if (lower.endsWith('.x64proj')) {
        applyImportedBundle(text);
        return;
      }
      const dialect: AssemblerDialect = lower.endsWith('.fasm')
        ? 'fasm'
        : lower.endsWith('.s')
          ? text.includes('%rax') || text.includes('.globl')
            ? 'gas-att'
            : 'gas-intel'
          : 'nasm';
      const cpuMode = detectCpuModeFromSource(text);
      const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      setTabs((prev) => [...prev, { id, name, dialect, cpuMode, args: '', code: text }]);
      setActiveTabId(id);
      desktop.recordRecentFile(name, dialect, text);
    },
    [applyImportedBundle, desktop],
  );

  // Auto-open CLI-passed or double-clicked files in packaged Tauri builds
  useEffect(() => {
    if (desktop.launchFiles.length === 0) return;
    desktop.launchFiles.forEach((f) => openTextSourceInTab(f.name, f.content));
    desktop.clearLaunchFiles();
  }, [desktop, openTextSourceInTab]);

  const handleOpenFileObj = useCallback(async (file: File) => {
    const lower = file.name.toLowerCase();
    const isSource =
      lower.endsWith('.asm') ||
      lower.endsWith('.s') ||
      lower.endsWith('.nasm') ||
      lower.endsWith('.fasm') ||
      lower.endsWith('.inc') ||
      lower.endsWith('.x64proj') ||
      lower.endsWith('.txt');

    if (isSource) {
      const text = await file.text();
      openTextSourceInTab(file.name, text);
      return;
    }

    // Treat as binary / ELF64
    const buf = new Uint8Array(await file.arrayBuffer());
    const info = parseElf64(file.name, buf);
    setElfInfo(info);
    setInspectorTab('elf');
  }, [openTextSourceInTab]);

  const handleTriggerOpenFile = useCallback(async () => {
    if (desktop.isTauri) {
      const picked = await desktop.openNativeFile();
      if (picked) {
        openTextSourceInTab(picked.name, picked.content);
        return;
      }
    }
    fileInputRef.current?.click();
  }, [desktop, openTextSourceInTab]);

  const handleExportBundle = useCallback(async () => {
    const json = serializeProjectBundle({
      tabs,
      activeTabId,
      vfsFiles,
      watchItems,
      watchpoints,
      protections,
    });
    const fileName = `${activeTab.name.replace(/\.[^.]+$/, '') || 'workspace'}.x64proj`;
    if (desktop.isTauri) {
      const saved = await desktop.saveNativeFile(fileName, json);
      if (saved) return;
    }
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }, [tabs, activeTabId, vfsFiles, watchItems, watchpoints, protections, activeTab.name, desktop]);

  const handleExportHtmlReport = useCallback(async () => {
    const s = emuRef.current!.getSnapshot();
    const html = buildHtmlDebugReport({
      tab: activeTab,
      snapshot: s,
      program,
      trace: emuRef.current!.getTrace(),
    });
    const fileName = `${activeTab.name.replace(/\.[^.]+$/, '') || 'session'}-report.html`;
    if (desktop.isTauri) {
      const saved = await desktop.saveNativeFile(fileName, html);
      if (saved) return;
    }
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeTab, program, desktop]);

  const handleCaptureBenchmark = useCallback(
    (slotLabel: string) => {
      const s = emuRef.current!.getSnapshot();
      const branches = s.branchStats.reduce((sum, st) => sum + st.taken + st.notTaken, 0);
      const branchesTaken = s.branchStats.reduce((sum, st) => sum + st.taken, 0);
      const entry: BenchmarkResult = {
        id: `bench-${Date.now()}`,
        name: `${slotLabel} (${activeTab.name})`,
        capturedAt: Date.now(),
        instructions: s.instructionsExecuted,
        estCycles: s.estCycles,
        memReadBytes: s.memReadBytes,
        memWriteBytes: s.memWriteBytes,
        branches,
        branchesTaken,
        codeBytes: program?.textBytes.length ?? 0,
        exitCode: s.exitCode,
        stdout: s.stdout,
      };
      setBenchmarks((prev) => (prev.length >= 2 ? [prev[1], entry] : [...prev, entry]));
    },
    [activeTab.name, program],
  );

  const handlePinBaselineTrace = useCallback(() => {
    setBaselineTrace(emuRef.current!.getTrace());
  }, []);

  const handleClearDisplay = useCallback(() => {
    emuRef.current!.clearDisplay();
    setSnapshot(emuRef.current!.getSnapshot());
  }, []);

  const getFramebuffer = useCallback(() => emuRef.current!.getFramebuffer(), []);
  const getVgaText = useCallback(() => emuRef.current!.getVgaText(), []);

  const switchToTab = useCallback(
    (target: WorkspaceTab) => {
      setActiveTabId(target.id);
      setBreakpoints(new Set());
      setBreakpointConditions({});
      setTestResults([]);
      const mode: CpuMode = target.cpuMode ?? 'x86-64';
      const nextIncludes: Record<string, string> = { ...includesMap, [target.name]: target.code };
      const compiled = assembleProgram(target.code, target.dialect, nextIncludes, mode);
      lastBuiltSigRef.current = `${target.id}::${target.dialect}::${mode}::${target.code}`;
      setProgram(compiled);
      setLiveDiagnostics(compiled.diagnostics);
      emuRef.current!.setVfsFiles(vfsFiles);
      emuRef.current!.setWatchpoints(watchpoints);
      emuRef.current!.setProtections(protections);
      emuRef.current!.setTraceRecording(true);
      emuRef.current!.loadProgram(compiled, target.args, stdinQueue);
      syncTraceAndSnapshot();
      setMemSnapVersion((v) => v + 1);
      if (compiled.elfBytes) {
        setElfInfo(parseElf64(target.name.replace(/\.[^.]+$/, '') + '.elf', compiled.elfBytes));
      } else if (mode !== 'x86-64') {
        setElfInfo(null);
      }
    },
    [stdinQueue, includesMap, vfsFiles, watchpoints, protections, syncTraceAndSnapshot],
  );

  const handleNewTab = useCallback(() => {
    const idx = tabs.length + 1;
    const ext =
      activeTab.dialect === 'gas-att' || activeTab.dialect === 'gas-intel'
        ? 's'
        : activeTab.dialect === 'fasm'
          ? 'fasm'
          : 'asm';
    const nextTab: WorkspaceTab = {
      id: `tab-${Date.now()}`,
      name: `untitled-${idx}.${ext}`,
      dialect: activeTab.dialect,
      args: '',
      code: starterCodeForDialect(activeTab.dialect),
    };
    setTabs((prev) => [...prev, nextTab]);
    switchToTab(nextTab);
  }, [tabs.length, activeTab.dialect, switchToTab]);

  const handleCloseTab = useCallback(
    (id: string) => {
      if (tabs.length <= 1) return;
      const idx = tabs.findIndex((t) => t.id === id);
      const remaining = tabs.filter((t) => t.id !== id);
      setTabs(remaining);
      if (activeTabId === id) {
        const fallback = remaining[Math.max(0, idx - 1)];
        switchToTab(fallback);
      }
    },
    [tabs, activeTabId, switchToTab],
  );

  const handleCommitRenameTab = useCallback(() => {
    if (!editingTabId) return;
    const trimmed = tabNameDraft.trim();
    if (trimmed) {
      setTabs((prev) => prev.map((t) => (t.id === editingTabId ? { ...t, name: trimmed } : t)));
    }
    setEditingTabId(null);
  }, [editingTabId, tabNameDraft]);

  const handleAddWatch = useCallback((expr: string) => {
    const clean = expr.trim();
    if (!clean) return;
    setWatchItems((prev) => [
      ...prev,
      { id: `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, expr: clean },
    ]);
  }, []);

  const handleRemoveWatch = useCallback((id: string) => {
    setWatchItems((prev) => prev.filter((w) => w.id !== id));
  }, []);

  const handleAddWatchpoint = useCallback(
    (addrExpr: string, size: number, mode: 'r' | 'w' | 'rw') => {
      const clean = addrExpr.trim();
      if (!clean) return;
      setWatchpoints((prev) => [
        ...prev,
        {
          id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          addrExpr: clean,
          size: Math.max(1, size),
          mode,
          enabled: true,
        },
      ]);
    },
    [],
  );

  const handleToggleWatchpoint = useCallback((id: string) => {
    setWatchpoints((prev) =>
      prev.map((wp) => (wp.id === id ? { ...wp, enabled: !wp.enabled } : wp)),
    );
  }, []);

  const handleRemoveWatchpoint = useCallback((id: string) => {
    setWatchpoints((prev) => prev.filter((wp) => wp.id !== id));
  }, []);

  const handlePatchByte = useCallback((addr: bigint, value: number) => {
    emuRef.current!.patchByte(addr, value);
    setSnapshot(emuRef.current!.getSnapshot());
  }, []);

  const handleUndoPatch = useCallback(() => {
    if (emuRef.current!.undoLastPatch()) {
      setSnapshot(emuRef.current!.getSnapshot());
    }
  }, []);

  const handleJumpToLine = useCallback((line: number) => {
    setFocusLineReq({ line, seq: Date.now() });
  }, []);

  const handleRunToLine = useCallback(
    (line: number) => {
      let compiled = program;
      if (
        !compiled ||
        !compiled.ok ||
        snapshot.status === 'exited' ||
        snapshot.status === 'idle' ||
        snapshot.status === 'error'
      ) {
        compiled = assembleCurrent(true);
        if (!compiled.ok) return;
      }
      emuRef.current!.runToLine(line, breakpoints, breakpointConditions);
      setSnapshot(emuRef.current!.getSnapshot());
    },
    [program, snapshot.status, assembleCurrent, breakpoints, breakpointConditions],
  );

  const handleRenameSymbol = useCallback(
    (oldName: string, newName: string) => {
      const cleanOld = oldName.trim();
      const cleanNew = newName.trim();
      if (!cleanOld || !cleanNew || cleanOld === cleanNew) return;
      const escaped = cleanOld.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?<![A-Za-z0-9_.$])${escaped}(?![A-Za-z0-9_.$])`, 'g');
      const updated = activeTab.code.replace(regex, cleanNew);
      if (updated !== activeTab.code) {
        updateActiveTab({ code: updated });
      }
    },
    [activeTab.code, updateActiveTab],
  );

  const handleSyncVfsFromRuntime = useCallback(() => {
    setVfsFiles(emuRef.current!.getVfsFiles());
  }, []);

  const handleChangeTests = useCallback(
    (tests: TestCase[]) => {
      updateActiveTab({ tests });
    },
    [updateActiveTab],
  );

  const handleRunTests = useCallback(() => {
    const tests = activeTab.tests ?? [];
    setInspectorTab('tests');
    if (tests.length === 0) {
      setTestResults([]);
      return;
    }
    const compiled = assembleProgram(activeTab.code, activeTab.dialect, includesMap);
    if (!compiled.ok) {
      setTestResults(
        tests.map((t) => ({
          id: t.id,
          name: t.name,
          passed: false,
          details: ['Assembly failed — fix errors in Problems panel first.'],
          actualExitCode: null,
          actualStdout: '',
        })),
      );
      setConsoleTab('problems');
      return;
    }
    const results: TestResult[] = tests.map((t) => {
      const runner = new X64Emulator(true);
      runner.setVfsFiles(vfsFiles);
      runner.loadProgram(compiled, t.args ?? activeTab.args, t.stdin ?? '');
      runner.run(new Set(), 100000);
      const snap = runner.getSnapshot();
      const details: string[] = [];
      let passed = true;

      if (t.expectedExitCode !== undefined) {
        if (snap.exitCode !== t.expectedExitCode) {
          passed = false;
          details.push(`Exit code expected ${t.expectedExitCode}, got ${snap.exitCode ?? 'none'}`);
        } else {
          details.push(`Exit code = ${snap.exitCode}`);
        }
      }
      if (t.expectedStdout !== undefined) {
        const expected = t.expectedStdout.replace(/\\n/g, '\n');
        if (snap.stdout !== expected) {
          passed = false;
          details.push(
            `Stdout expected ${JSON.stringify(expected)}, got ${JSON.stringify(snap.stdout)}`,
          );
        } else {
          details.push(`Stdout matched (${snap.stdout.length}B)`);
        }
      }
      if (t.expectedReg) {
        const rawReg = t.expectedReg.reg.toLowerCase();
        if (!GP_REGISTERS.includes(rawReg as RegisterName)) {
          passed = false;
          details.push(`Unknown register "${t.expectedReg.reg}"`);
          return {
            id: t.id,
            name: t.name,
            passed,
            details,
            actualExitCode: snap.exitCode,
            actualStdout: snap.stdout,
          };
        }
        const regName = rawReg as RegisterName;
        let expectedVal: bigint | null = null;
        try {
          expectedVal = BigInt(t.expectedReg.value.trim());
        } catch {
          expectedVal = null;
        }
        const actualVal = snap.regs[regName];
        if (expectedVal === null) {
          passed = false;
          details.push(`Invalid expected value "${t.expectedReg.value}" for ${regName}`);
        } else if (actualVal !== BigInt.asUintN(64, expectedVal)) {
          passed = false;
          details.push(
            `${regName} expected ${formatHex64(expectedVal)}, got ${formatHex64(actualVal)}`,
          );
        } else {
          details.push(`${regName} = ${formatHex64(actualVal)}`);
        }
      }
      if (snap.status === 'error' && snap.lastError) {
        passed = false;
        details.push(`Runtime error: ${snap.lastError}`);
      }
      if (details.length === 0) {
        details.push(`Finished with exit code ${snap.exitCode ?? 'none'}`);
      }
      return {
        id: t.id,
        name: t.name,
        passed,
        details,
        actualExitCode: snap.exitCode,
        actualStdout: snap.stdout,
      };
    });
    setTestResults(results);
  }, [activeTab.tests, activeTab.code, activeTab.dialect, activeTab.args, includesMap, vfsFiles]);

  const handleSetBreakpointCondition = useCallback((line: number, condition: string) => {
    const clean = condition.trim();
    setBreakpointConditions((prev) => {
      const next = { ...prev };
      if (!clean) delete next[line];
      else next[line] = clean;
      return next;
    });
  }, []);

  const handleRemoveBreakpoint = useCallback((line: number) => {
    setBreakpoints((prev) => {
      const next = new Set(prev);
      next.delete(line);
      return next;
    });
    setBreakpointConditions((prev) => {
      const next = { ...prev };
      delete next[line];
      return next;
    });
  }, []);

  const handleToggleBreakpoint = useCallback((line: number) => {
    setBreakpoints((prev) => {
      const next = new Set(prev);
      if (next.has(line)) {
        next.delete(line);
        setBreakpointConditions((conds) => {
          const updated = { ...conds };
          delete updated[line];
          return updated;
        });
      } else {
        next.add(line);
      }
      return next;
    });
  }, []);

  const handleSaveMemSnapshot = useCallback(() => {
    emuRef.current!.saveMemorySnapshot(memoryAddress, 256);
    setMemSnapVersion((v) => v + 1);
  }, [memoryAddress]);

  const handleClearMemSnapshot = useCallback(() => {
    emuRef.current!.clearMemorySnapshot();
    setMemSnapVersion((v) => v + 1);
  }, []);

  const getSnapshotByte = useCallback((addr: bigint) => {
    return emuRef.current!.getSnapshotByte(addr);
  }, []);

  const memSnapInfo = useMemo(
    () => emuRef.current!.getMemorySnapshotInfo(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [memSnapVersion, program],
  );

  const handleExportSessionReport = useCallback(() => {
    const s = emuRef.current!.getSnapshot();
    const lines: string[] = [
      '========================================================================',
      'x86-64 Playground — Debug Session Report',
      '========================================================================',
      `Timestamp:     ${new Date().toISOString()}`,
      `File:          ${activeTab.name}`,
      `Dialect:       ${DIALECT_LABELS[activeTab.dialect]}`,
      `Arguments:     ${activeTab.args || '(none)'}`,
      `Status:        ${s.status}${s.exitCode !== null ? ` (exit ${s.exitCode})` : ''}`,
      `Instructions:  ${s.instructionsExecuted}`,
      `Syscalls:      ${s.syscallsExecuted}`,
      `History Frame: ${s.historyIndex} / ${s.historyTotal}`,
      '',
      '--- BREAKPOINTS ---',
    ];
    if (breakpoints.size === 0) {
      lines.push('(none)');
    } else {
      Array.from(breakpoints)
        .sort((a, b) => a - b)
        .forEach((ln) => {
          const cond = breakpointConditions[ln];
          lines.push(`Line ${ln}${cond ? `  if (${cond})` : ''}`);
        });
    }

    lines.push('', '--- WATCH EXPRESSIONS ---');
    if (watchItems.length === 0) {
      lines.push('(none)');
    } else {
      const ctx = {
        regs: s.regs,
        flags: s.flags,
        symbols: program?.symbols ?? new Map<string, bigint>(),
        readBytes: (addr: bigint, count: number) => emuRef.current!.readBytes(addr, count),
      };
      watchItems.forEach((w) => {
        const res = evalDebugExpr(w.expr, ctx);
        lines.push(`${w.expr} = ${res.ok ? formatWatchValue(res.value) : `ERR: ${res.error}`}`);
      });
    }

    lines.push('', '--- GENERAL-PURPOSE REGISTERS ---');
    for (const r of GP_REGISTERS) {
      lines.push(`${r.padEnd(4)}  ${formatHex64(s.regs[r])}  (${BigInt.asIntN(64, s.regs[r]).toString()})`);
    }
    lines.push(
      `rflags ${formatHex64(s.rflagsValue, 4)}  [CF=${+s.flags.cf} PF=${+s.flags.pf} AF=${+s.flags.af} ZF=${+s.flags.zf} SF=${+s.flags.sf} OF=${+s.flags.of} DF=${+s.flags.df}]`,
    );

    lines.push('', '--- XMM REGISTERS (128-BIT) ---');
    s.xmm.forEach((val, idx) => {
      lines.push(`xmm${idx.toString().padEnd(2)} ${formatXmmHex(val)}`);
    });

    lines.push('', '--- CALL STACK ---');
    if (s.callStack.length === 0) {
      lines.push('(empty)');
    } else {
      s.callStack.forEach((f, idx) => {
        lines.push(`#${idx} target=${formatHex64(f.targetAddr, 6)} ret=${formatHex64(f.returnAddr, 6)} callerLine=${f.callerLine}`);
      });
    }

    lines.push('', '--- HOT OPCODES ---');
    if (s.hotOpcodes.length === 0) {
      lines.push('(none)');
    } else {
      s.hotOpcodes.forEach(([mn, cnt]) => {
        lines.push(`${mn.padEnd(10)} ${cnt}`);
      });
    }

    lines.push('', '--- DISASSEMBLY ---');
    if (!program || program.instructions.length === 0) {
      lines.push('(none)');
    } else {
      program.instructions.forEach((ins) => {
        const hex = Array.from(ins.bytes).map((b) => b.toString(16).padStart(2, '0')).join(' ');
        const mn = ins.repPrefix ? `${ins.repPrefix} ${ins.mnemonic}` : ins.mnemonic;
        lines.push(
          `${formatHex64(ins.address, 6)}  ${hex.padEnd(22)} ${mn} ${ins.operandsRaw}`.trimEnd() +
            `   ; L${ins.sourceLine}`,
        );
      });
    }

    lines.push('', '--- STDOUT ---', s.stdout || '(empty)');
    if (s.lastError) lines.push('', '--- LAST ERROR ---', s.lastError);

    lines.push('', '--- SOURCE CODE ---', activeTab.code);
    if (program?.expandedSource && program.macroStats && (program.macroStats.macros > 0 || program.macroStats.repExpansions > 0)) {
      lines.push('', '--- EXPANDED MACRO SOURCE ---', program.expandedSource);
    }

    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTab.name.replace(/\.[^.]+$/, '') || 'session'}-debug-report.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeTab, breakpoints, breakpointConditions, watchItems, program]);

  const handleLoadExample = (exampleId: string) => {
    const ex = EXAMPLE_PROGRAMS.find((e) => e.id === exampleId);
    if (!ex) return;
    const ext = ex.dialect === 'gas-att' || ex.dialect === 'gas-intel' ? 's' : ex.dialect === 'fasm' ? 'fasm' : 'asm';
    const cpuMode: CpuMode = detectCpuModeFromSource(ex.code) ?? 'x86-64';
    updateActiveTab({
      name: `${ex.id}.${ext}`,
      dialect: ex.dialect,
      cpuMode,
      args: ex.args,
      code: ex.code,
    });
    setStdinQueue(ex.stdin ?? '');
    setBreakpoints(new Set());
    setBreakpointConditions({});
    setTestResults([]);
    setShowExamples(false);
    const compiled = assembleProgram(ex.code, ex.dialect, includesMap, cpuMode);
    lastBuiltSigRef.current = `${activeTab.id}::${ex.dialect}::${cpuMode}::${ex.code}`;
    setProgram(compiled);
    setLiveDiagnostics(compiled.diagnostics);
    emuRef.current!.setVfsFiles(vfsFiles);
    emuRef.current!.setWatchpoints(watchpoints);
    emuRef.current!.setProtections(protections);
    emuRef.current!.setTraceRecording(true);
    emuRef.current!.loadProgram(compiled, ex.args, ex.stdin ?? '');
    syncTraceAndSnapshot();
    setMemSnapVersion((v) => v + 1);
    if (compiled.elfBytes) {
      setElfInfo(parseElf64(`${ex.id}.elf`, compiled.elfBytes));
    } else if (cpuMode !== 'x86-64') {
      setElfInfo(null);
    }
    if (ex.id.startsWith('hardware-')) {
      setInspectorTab('board');
    } else if (ex.id === 'gui-framebuffer' || ex.id === 'bootloader-16' || ex.id === 'pit-timer-game') {
      setInspectorTab('display');
    } else if (ex.id === 'cache-thrash') {
      setInspectorTab('cache');
    } else if (ex.id === 'decompiler-demo') {
      setInspectorTab('decomp');
    }
    setConsoleTab('output');
  };

  const handleLoadElfToEditor = useCallback(
    (name: string, source: string) => {
      openTextSourceInTab(name, source);
      setInspectorTab('disasm');
    },
    [openTextSourceInTab],
  );

  const handleLoadFuzzCase = useCallback(
    (args: string, stdin: string) => {
      updateActiveTab({ args });
      setStdinQueue(stdin);
      const compiled = program?.ok ? program : assembleCurrent(true);
      if (!compiled.ok) return;
      emuRef.current!.setVfsFiles(vfsFiles);
      emuRef.current!.setWatchpoints(watchpoints);
      emuRef.current!.setProtections(protections);
      emuRef.current!.setTraceRecording(true);
      emuRef.current!.loadProgram(compiled, args, stdin);
      emuRef.current!.sendStdinEof();
      emuRef.current!.run(breakpoints, 50000, breakpointConditions);
      syncTraceAndSnapshot();
      setConsoleTab('output');
    },
    [updateActiveTab, program, assembleCurrent, vfsFiles, watchpoints, protections, breakpoints, breakpointConditions, syncTraceAndSnapshot],
  );

  // Global desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F5' && !e.shiftKey) {
        e.preventDefault();
        handleRun();
      } else if (e.key === 'F5' && e.shiftKey) {
        e.preventDefault();
        handleStop();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'F10') {
        e.preventDefault();
        handleRunToLine(cursor.line);
      } else if (e.key === 'F10') {
        e.preventDefault();
        handleStepOver();
      } else if (e.key === 'F11' && e.shiftKey) {
        e.preventDefault();
        handleStepBack();
      } else if (e.key === 'F11') {
        e.preventDefault();
        handleStepInto();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        handleRunTests();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveFile();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleTriggerOpenFile();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        assembleCurrent(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowPalette((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setShowPalette(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRun, handleStop, handleStepOver, handleStepInto, handleStepBack, handleSaveFile, handleTriggerOpenFile, assembleCurrent, handleRunToLine, cursor.line, handleRunTests]);

  // Split drag handlers
  const startHorizontalDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = rightPaneWidth;
    const onMove = (ev: MouseEvent) => {
      const dx = startX - ev.clientX;
      const deltaPct = (dx / window.innerWidth) * 100;
      setRightPaneWidth(Math.max(28, Math.min(62, startWidth + deltaPct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startConsoleDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = consoleHeight;
    const onMove = (ev: MouseEvent) => {
      const dy = startY - ev.clientY;
      setConsoleHeight(Math.max(110, Math.min(420, startH + dy)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const readBytes = useCallback((addr: bigint, count: number) => {
    return emuRef.current!.readBytes(addr, count);
  }, []);

  const getHeat = useCallback((addr: bigint) => {
    return emuRef.current!.getHeat(addr);
  }, []);

  const handleResetHeatmap = useCallback(() => {
    emuRef.current!.resetHeatmap();
    setHeatVersion((v) => v + 1);
  }, []);

  const paletteActions = useMemo<PaletteAction[]>(
    () => [
      { id: 'build', label: 'Assemble Program', category: 'Build', shortcut: 'Ctrl+B', onExecute: () => assembleCurrent(true) },
      { id: 'run', label: 'Run / Continue', category: 'Debug', shortcut: 'F5', onExecute: handleRun },
      { id: 'run-to-cursor', label: 'Run to Cursor', category: 'Debug', shortcut: 'Ctrl+F10', onExecute: () => handleRunToLine(cursor.line) },
      { id: 'step-in', label: 'Step Into Instruction', category: 'Debug', shortcut: 'F11', onExecute: handleStepInto },
      { id: 'step-over', label: 'Step Over Call', category: 'Debug', shortcut: 'F10', onExecute: handleStepOver },
      { id: 'step-back', label: 'Step Back (Undo Instruction)', category: 'Debug', shortcut: '⇧F11', onExecute: handleStepBack },
      { id: 'step-fwd', label: 'Step Forward (Redo Instruction)', category: 'Debug', onExecute: handleStepForward },
      { id: 'run-tests', label: 'Run Inline Test Assertions', category: 'Debug', shortcut: 'Ctrl+⇧T', keywords: 'regression assert check', onExecute: handleRunTests },
      { id: 'reset', label: 'Stop / Reset CPU', category: 'Debug', shortcut: '⇧F5', onExecute: handleStop },
      { id: 'view-disasm', label: 'Open Disassembly', category: 'View', onExecute: () => setInspectorTab('disasm') },
      { id: 'view-encode', label: 'Open Encoding Breakdown (REX / ModR/M / SIB)', category: 'View', keywords: 'rex modrm sib opcode vex bytes', onExecute: () => setInspectorTab('encode') },
      { id: 'view-cfg', label: 'Open Control-Flow Graph (CFG)', category: 'View', keywords: 'blocks branches graph', onExecute: () => setInspectorTab('cfg') },
      { id: 'view-callgraph', label: 'Open Call Graph Visualizer (Recursion & Functions)', category: 'View', keywords: 'call graph recursion scc depth callers callees', onExecute: () => setInspectorTab('callgraph') },
      { id: 'view-sections', label: 'Open Multi-File Linker & Section Map (readelf / nm)', category: 'View', keywords: 'linker section map text data rodata bss extern global include nm readelf', onExecute: () => setInspectorTab('sections') },
      { id: 'view-memory', label: 'Open Memory Hex & Heatmap', category: 'View', onExecute: () => setInspectorTab('memory') },
      { id: 'view-stack', label: 'Open Stack Frame & ABI Visualizer', category: 'View', keywords: 'sysv win64 shadow', onExecute: () => setInspectorTab('stack') },
      { id: 'view-display', label: 'Open GUI Framebuffer & VGA Text Display', category: 'View', keywords: 'gui screen pixels vga pit keyboard 0x500000 0xb8000', onExecute: () => setInspectorTab('display') },
      { id: 'view-board', label: 'Open Virtual Hardware Board (LEDs, LCD, OLED, Keypad, Motors, UART)', category: 'View', keywords: 'led rgb 7seg lcd hd44780 oled ssd1306 buzzer motor servo stepper uart i2c spi eeprom logic analyzer watchdog irq', onExecute: () => setInspectorTab('board') },
      { id: 'view-cache', label: 'Open CPU Cache & TLB Simulator', category: 'View', keywords: 'l1 l2 tlb lru fifo miss thrash', onExecute: () => setInspectorTab('cache') },
      { id: 'view-decomp', label: 'Open Decompiler / Pseudocode View', category: 'View', keywords: 'reverse pseudocode c ast', onExecute: () => setInspectorTab('decomp') },
      { id: 'view-fuzz', label: 'Open Multi-Input Fuzzer & Property Checks', category: 'View', keywords: 'fuzz edge case crash overflow', onExecute: () => setInspectorTab('fuzz') },
      { id: 'view-bits', label: 'Open Bitfield & IEEE-754 Calculator', category: 'View', keywords: 'bits float flags alu', onExecute: () => setInspectorTab('bits') },
      { id: 'view-bench', label: 'Open Benchmark & Trace Diff', category: 'View', keywords: 'cycles compare diff csv json', onExecute: () => setInspectorTab('bench') },
      { id: 'view-trace', label: 'Open Call Stack, Coverage & Branch Profiler', category: 'View', keywords: 'callstack profile hot branch', onExecute: () => setInspectorTab('trace') },
      { id: 'view-vfs', label: 'Open Virtual Filesystem (VFS)', category: 'View', keywords: 'open read write brk mmap', onExecute: () => setInspectorTab('vfs') },
      { id: 'view-tests', label: 'Open Inline Test Runner', category: 'View', keywords: 'assert regression pass fail', onExecute: () => setInspectorTab('tests') },
      { id: 'view-macros', label: 'Open Expanded Macro Output', category: 'View', keywords: 'macro rep define preprocessor include', onExecute: () => setInspectorTab('macros') },
      { id: 'view-pipe', label: 'Open CPU Pipeline & Hazard Visualizer', category: 'View', keywords: 'pipeline if id ex mem wb hazard cpi stall forwarding branch predictor', onExecute: () => setInspectorTab('pipe') },
      { id: 'view-cores', label: 'Open Multi-Core & Concurrency Lab', category: 'View', keywords: 'threads cores lock xadd cmpxchg mfence race deadlock', onExecute: () => setInspectorTab('cores') },
      { id: 'view-ctf', label: 'Open Assembly Challenges & CTF Packs (56+)', category: 'View', keywords: 'challenges ctf crackme golf grading badge', onExecute: () => setInspectorTab('ctf') },
      { id: 'view-academy', label: 'Open NASM Academy (Start to Professional)', category: 'View', keywords: 'academy learn tutorial course chapters binary hex hardware', onExecute: () => setInspectorTab('learn') },
      { id: 'macro-wizard', label: 'Open Macro Expansion Wizard', category: 'Build', keywords: 'macro wizard template %macro %ifdef %rep', onExecute: () => setShowMacroWizard(true) },
      { id: 'visual-studio', label: 'Open Visual-to-NASM Studio', category: 'Build', keywords: 'visual builder digital logic gates cpu datapath ir', onExecute: () => setShowVisualStudio(true) },
      { id: 'view-elf', label: 'Open ELF64 Inspector & Disassembler', category: 'View', keywords: 'elf symtab disasm loader', onExecute: () => setInspectorTab('elf') },
      { id: 'view-remote', label: 'Open Remote GDB (TCP / WebSocket)', category: 'View', keywords: 'gdbserver qemu rsp remote tcp websocket', onExecute: () => setInspectorTab('remote') },
      { id: 'protections', label: 'Memory Protections & Fault Simulator (NX / RO / ASLR)', category: 'Memory', keywords: 'nx ro canary aslr fault sigsegv', onExecute: () => setShowProtectionsModal(true) },
      { id: 'clear-display', label: 'Clear Virtual GUI Display / VGA', category: 'Memory', onExecute: handleClearDisplay },
      { id: 'toggle-heat', label: heatmapEnabled ? 'Disable Memory Heatmap' : 'Enable Memory Heatmap', category: 'Memory', onExecute: () => setHeatmapEnabled((v) => !v) },
      { id: 'reset-heat', label: 'Clear Memory Heatmap Counts', category: 'Memory', onExecute: handleResetHeatmap },
      { id: 'snap-save', label: 'Save Memory Snapshot (256B Diff Baseline)', category: 'Memory', onExecute: handleSaveMemSnapshot },
      { id: 'snap-clear', label: 'Clear Memory Snapshot Diff', category: 'Memory', onExecute: handleClearMemSnapshot },
      { id: 'undo-patch', label: 'Undo Last Memory Patch', category: 'Memory', keywords: 'revert hex byte patch', onExecute: handleUndoPatch },
      { id: 'new-tab', label: 'New Workspace Tab', category: 'File', onExecute: handleNewTab },
      { id: 'open-file', label: 'Open Assembly, Project, or ELF64 File', category: 'File', shortcut: 'Ctrl+O', onExecute: handleTriggerOpenFile },
      { id: 'save-file', label: 'Save Assembly Source', category: 'File', shortcut: 'Ctrl+S', onExecute: handleSaveFile },
      { id: 'export-bundle', label: 'Save Project Bundle (.x64proj)', category: 'File', keywords: 'bundle workspace save all', onExecute: handleExportBundle },
      { id: 'import-bundle', label: 'Load Project Bundle (.x64proj)', category: 'File', keywords: 'bundle workspace open all', onExecute: () => bundleInputRef.current?.click() },
      { id: 'export-html-report', label: 'Export Interactive HTML Debug Report', category: 'File', keywords: 'html report trace share', onExecute: handleExportHtmlReport },
      { id: 'export-report', label: 'Export Debug Session Report (.txt)', category: 'File', keywords: 'trace registers dump', onExecute: handleExportSessionReport },
      { id: 'export-elf', label: 'Export Static Linux ELF64 Binary', category: 'File', onExecute: handleExportElf },
      ...desktop.recentFiles.map((rf, idx) => ({
        id: `recent-${idx}-${rf.name}`,
        label: `Recent: ${rf.name}`,
        category: 'Recent',
        onExecute: () => {
          const id = `tab-${Date.now()}`;
          const nextTab: WorkspaceTab = { id, name: rf.name, dialect: rf.dialect, args: '', code: rf.code };
          setTabs((prev) => [...prev, nextTab]);
          switchToTab(nextTab);
        },
      })),
      { id: 'examples', label: 'Browse Built-in Examples', category: 'Help', onExecute: () => setShowExamples(true) },
      { id: 'ref', label: 'Open Linux & Windows Syscall Reference', category: 'Help', onExecute: () => setShowRefModal(true) },
      { id: 'install', label: 'Desktop Installers (Win / macOS / Linux)', category: 'App', onExecute: () => setShowBuildModal(true) },
      { id: 'check-updates', label: 'Check for Desktop Updates', category: 'App', onExecute: () => desktop.checkForUpdates() },
      { id: 'theme-settings', label: 'Open Theme & Syntax Color Editor', category: 'App', onExecute: () => setShowThemeModal(true) },
      { id: 'theme', label: darkMode ? 'Switch to Light Theme' : 'Switch to Dark Theme', category: 'App', onExecute: () => setDarkMode((v) => !v) },
    ],
    [
      assembleCurrent,
      handleRun,
      handleRunToLine,
      cursor.line,
      handleStepInto,
      handleStepOver,
      handleStepBack,
      handleStepForward,
      handleRunTests,
      handleStop,
      handleClearDisplay,
      heatmapEnabled,
      handleResetHeatmap,
      handleSaveMemSnapshot,
      handleClearMemSnapshot,
      handleUndoPatch,
      handleNewTab,
      handleTriggerOpenFile,
      handleSaveFile,
      handleExportBundle,
      handleExportHtmlReport,
      handleExportSessionReport,
      handleExportElf,
      desktop,
      switchToTab,
      darkMode,
    ],
  );

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]"
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingWindow(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingWindow(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingWindow(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleOpenFileObj(file);
      }}
    >
      {/* Hidden file pickers */}
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        accept=".asm,.s,.nasm,.fasm,.inc,.x64proj,.elf,.bin,.out"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleOpenFileObj(f);
          e.currentTarget.value = '';
        }}
      />
      <input
        ref={bundleInputRef}
        type="file"
        className="hidden"
        accept=".x64proj,.json"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) applyImportedBundle(await f.text());
          e.currentTarget.value = '';
        }}
      />

      {/* Single flat top bar matching x86-64 Playground */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3">
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap mr-1">
            x86-64 Playground
          </span>

          <select
            value={activeTab.dialect}
            onChange={(e) => updateActiveTab({ dialect: e.target.value as AssemblerDialect })}
            aria-label="Assembler dialect"
            className="h-7 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          >
            {(Object.keys(DIALECT_LABELS) as AssemblerDialect[]).map((d) => (
              <option key={d} value={d}>
                {DIALECT_LABELS[d]}
              </option>
            ))}
          </select>

          <select
            value={activeCpuMode}
            onChange={(e) => updateActiveTab({ cpuMode: e.target.value as CpuMode })}
            aria-label="CPU execution mode"
            title="CPU mode: 64-bit x86-64, 32-bit i386 (int 0x80), or 16-bit Real Mode (org 0x7c00, BIOS int 0x10)"
            className="h-7 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          >
            {(Object.keys(CPU_MODE_LABELS) as CpuMode[]).map((m) => (
              <option key={m} value={m}>
                {CPU_MODE_LABELS[m]}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={activeTab.args}
            onChange={(e) => updateActiveTab({ args: e.target.value })}
            placeholder="args"
            aria-label="Program command line arguments"
            className="hidden md:block h-7 w-28 lg:w-36 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
          />

          <span className="mx-0.5 h-4 w-px bg-[var(--border-hairline)]" />

          <button
            type="button"
            onClick={() => assembleCurrent(true)}
            title="Assemble (Ctrl+B)"
            className="inline-flex h-7 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] whitespace-nowrap"
          >
            <Hammer className="h-3.5 w-3.5 text-[var(--syn-instr)]" />
            <span className="hidden sm:inline">Build</span>
          </button>
          <button
            type="button"
            onClick={handleRun}
            title="Run / Continue (F5)"
            className="inline-flex h-7 items-center gap-1 border border-emerald-700/60 bg-emerald-700 px-2.5 text-xs font-medium text-white hover:bg-emerald-600 whitespace-nowrap"
          >
            <Play className="h-3 w-3" />
            Run
          </button>
          <button
            type="button"
            onClick={handleStepBack}
            disabled={!snapshot.canStepBack}
            title="Step Back / Undo Instruction (Shift+F11)"
            className="inline-flex h-7 w-7 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
          >
            <StepBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleStepInto}
            title="Step Into (F11)"
            className="inline-flex h-7 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] whitespace-nowrap"
          >
            <CornerDownRight className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Step</span>
          </button>
          <button
            type="button"
            onClick={handleStepOver}
            title="Step Over (F10)"
            className="inline-flex h-7 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] whitespace-nowrap"
          >
            <StepForward className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Next</span>
          </button>
          <button
            type="button"
            onClick={handleRestart}
            title="Restart"
            className="inline-flex h-7 w-7 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleStop}
            title="Stop / Reset (Shift+F5)"
            className="inline-flex h-7 w-7 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--state-err)]"
          >
            <Square className="h-3 w-3" />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowPalette(true)}
            title="Command Palette (Ctrl+K)"
            className="inline-flex h-7 items-center gap-1.5 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            <Search className="h-3 w-3" />
            <span className="hidden xl:inline">Commands</span>
            <kbd className="hidden md:inline font-mono text-[10px] opacity-75">Ctrl+K</kbd>
          </button>
          <button
            type="button"
            onClick={() => setShowRefModal(true)}
            title="Offline Syscalls, ABI & Flags Reference"
            className="inline-flex h-7 items-center gap-1 px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            <BookMarked className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Ref</span>
          </button>
          <button
            type="button"
            onClick={() => setShowExamples((v) => !v)}
            title="Examples"
            className="inline-flex h-7 items-center gap-1 px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Examples</span>
          </button>
          <button
            type="button"
            onClick={() => setShowProtectionsModal(true)}
            title="Memory Protections & Fault Simulator (NX / RO / Canary / ASLR)"
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-emerald-400"
          >
            <Shield className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleExportBundle}
            title="Save entire workspace bundle (.x64proj)"
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Package className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleTriggerOpenFile}
            title="Open local file (Ctrl+O)"
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleSaveFile}
            title="Save assembly file (Ctrl+S)"
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Save className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('learn')}
            aria-label="NASM Academy"
            title="NASM Academy: Start to Professional (12 Interactive Chapters)"
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
          >
            <GraduationCap className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowVisualStudio(true)}
            aria-label="Visual-to-NASM Studio"
            title="Visual-to-NASM Studio (Logic, ASM, High-Level, CPU)"
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
          >
            <Blocks className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowMacroWizard(true)}
            aria-label="Macro Expansion Wizard"
            title="Macro Expansion Wizard"
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
          >
            <Wand2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowThemeModal(true)}
            aria-label="Theme & syntax color settings"
            title="Theme & Syntax Color Editor"
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
          >
            <Palette className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDarkMode((v) => !v)}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            title={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          {!isInstalled && isInstallable ? (
            <button
              type="button"
              onClick={install}
              title="Install offline desktop app"
              className="inline-flex h-7 items-center gap-1 border border-[var(--accent)] bg-[var(--accent)] px-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Install</span>
            </button>
          ) : !isInstalled && isIOS ? (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              title="Install on iOS"
              className="inline-flex h-7 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] whitespace-nowrap"
            >
              Install
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowBuildModal(true)}
              title="Download Windows / macOS / Linux installers"
              className="inline-flex h-7 items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Install</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split Workspace (Editor + Terminal | Registers over Disassembly/Memory/Stack/ELF64) */}
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row overflow-hidden">
        {/* Left Pane: Assembly Code Editor + Terminal */}
        <div
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          style={{ flexBasis: `${100 - rightPaneWidth}%` }}
        >
          {/* Compact multi-tab workspace bar */}
          <div className="flex h-[26px] shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
            <div className="flex h-full min-w-0 flex-1 items-center overflow-x-auto">
              {tabs.map((tab) => {
                const active = tab.id === activeTab.id;
                const isEditing = editingTabId === tab.id;
                return (
                  <div
                    key={tab.id}
                    onClick={() => {
                      if (!active) switchToTab(tab);
                    }}
                    onDoubleClick={() => {
                      setEditingTabId(tab.id);
                      setTabNameDraft(tab.name);
                    }}
                    title="Click to switch · Double-click to rename"
                    className={`group flex h-full shrink-0 cursor-pointer items-center gap-1.5 border-r border-[var(--border-hairline)] px-2.5 text-[11px] font-mono select-none ${
                      active
                        ? 'border-t-2 border-t-[var(--accent)] bg-[var(--bg-editor)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {isEditing ? (
                      <input
                        type="text"
                        autoFocus
                        value={tabNameDraft}
                        onChange={(e) => setTabNameDraft(e.target.value)}
                        onBlur={handleCommitRenameTab}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleCommitRenameTab();
                          if (e.key === 'Escape') setEditingTabId(null);
                        }}
                        className="w-24 bg-[var(--bg-surface)] px-1 text-[11px] font-mono text-[var(--text-primary)] outline-none ring-1 ring-[var(--accent)]"
                      />
                    ) : (
                      <span className="max-w-[130px] truncate">{tab.name}</span>
                    )}
                    {tabs.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCloseTab(tab.id);
                        }}
                        title="Close tab"
                        className="p-0.5 opacity-60 hover:bg-[var(--bg-hover)] hover:opacity-100"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={handleNewTab}
                title="New assembly file tab"
                className="inline-flex h-full w-7 shrink-0 items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            <div className="flex h-full shrink-0 items-center">
              <button
                type="button"
                onClick={handleExportHtmlReport}
                title="Export interactive HTML debug report"
                className="inline-flex h-full shrink-0 items-center gap-1 border-l border-[var(--border-hairline)] px-2 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                <FileDown className="h-3 w-3" />
                <span className="hidden sm:inline">HTML</span>
              </button>
              <button
                type="button"
                onClick={handleExportSessionReport}
                title="Export plain-text debug session report (.txt)"
                className="inline-flex h-full shrink-0 items-center gap-1 border-l border-[var(--border-hairline)] px-2 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                <span className="hidden sm:inline">TXT</span>
              </button>
            </div>
          </div>

          <div className="min-h-[200px] flex-1 overflow-hidden">
            <AsmEditor
              code={activeTab.code}
              onChange={(val) => updateActiveTab({ code: val })}
              dialect={activeTab.dialect}
              cpuMode={activeCpuMode}
              ghostAnnotation={snapshot.lastGhostAnnotation}
              regs={snapshot.regs}
              breakpoints={breakpoints}
              breakpointConditions={breakpointConditions}
              onToggleBreakpoint={handleToggleBreakpoint}
              currentLine={snapshot.currentLine}
              coveredLines={snapshot.coveredLines}
              diagnostics={liveDiagnostics}
              onCursorMove={(line, col) => setCursor({ line, col })}
              onRunToLine={handleRunToLine}
              focusLineRequest={focusLineReq}
              onRenameSymbol={handleRenameSymbol}
            />
          </div>

          {/* Live execution timeline scrubber */}
          <div className="flex h-6 shrink-0 items-center gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-[10.5px]">
            <button
              type="button"
              onClick={handleStepBack}
              disabled={!snapshot.canStepBack}
              title="Step Back (Shift+F11)"
              className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
            >
              <StepBack className="h-3 w-3" />
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(1, snapshot.historyTotal)}
              value={snapshot.historyTotal === 0 ? 0 : snapshot.historyIndex}
              disabled={snapshot.historyTotal === 0}
              onChange={(e) => handleScrubTo(Number(e.target.value))}
              aria-label="Execution timeline scrubber"
              className="h-1 flex-1 cursor-pointer accent-[var(--accent)] disabled:cursor-default disabled:opacity-35"
            />
            <button
              type="button"
              onClick={handleStepForward}
              disabled={!snapshot.canStepForward}
              title="Step Forward"
              className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
            >
              <StepForward className="h-3 w-3" />
            </button>
            <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums whitespace-nowrap">
              {snapshot.historyTotal > 0
                ? `${snapshot.historyIndex}/${snapshot.historyTotal} · #${snapshot.instructionsExecuted}`
                : 'Timeline empty'}
            </span>
          </div>

          <div
            onMouseDown={startConsoleDrag}
            className="h-[3px] shrink-0 cursor-row-resize border-y border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:bg-[var(--accent)]/50 transition-colors"
            title="Drag to resize terminal"
          />

          <div style={{ height: consoleHeight }} className="shrink-0 overflow-hidden">
            <ConsolePanel
              activeTab={consoleTab}
              onTabChange={setConsoleTab}
              snapshot={snapshot}
              diagnostics={liveDiagnostics}
              stdinQueue={stdinQueue}
              onSendStdin={handleSendStdin}
              onSendEof={handleSendEof}
              onClearOutput={handleClearOutput}
              gdbLog={gdbLog}
              onRunGdbCommand={handleRunGdbCommand}
              onJumpToLine={handleJumpToLine}
            />
          </div>
        </div>

        {/* Vertical resize handle */}
        <div
          onMouseDown={startHorizontalDrag}
          className="hidden lg:block w-[3px] shrink-0 cursor-col-resize border-x border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:bg-[var(--accent)]/50 transition-colors"
          title="Drag to resize debugger pane"
        />

        {/* Right Pane: Registers (top) stacked above Disassembly / Memory / Stack / ELF64 */}
        <div
          className="flex min-h-[260px] lg:min-h-0 flex-col overflow-hidden border-t lg:border-t-0 border-[var(--border-hairline)]"
          style={{ flexBasis: `${rightPaneWidth}%` }}
        >
          <div className="shrink-0 border-b border-[var(--border-hairline)] overflow-hidden" style={{ maxHeight: '46%' }}>
            <RegistersPanel
              snapshot={snapshot}
              program={program}
              readBytes={readBytes}
              onInspectAddress={(addr) => {
                setMemoryAddress(addr);
                setInspectorTab('memory');
              }}
              onEditRegister={handleEditRegister}
              watchItems={watchItems}
              onAddWatch={handleAddWatch}
              onRemoveWatch={handleRemoveWatch}
              breakpoints={breakpoints}
              breakpointConditions={breakpointConditions}
              onSetBreakpointCondition={handleSetBreakpointCondition}
              onRemoveBreakpoint={handleRemoveBreakpoint}
              watchpoints={watchpoints}
              onAddWatchpoint={handleAddWatchpoint}
              onToggleWatchpoint={handleToggleWatchpoint}
              onRemoveWatchpoint={handleRemoveWatchpoint}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            <MemoryPanel
              activeTab={inspectorTab}
              onTabChange={setInspectorTab}
              program={program}
              snapshot={snapshot}
              memoryAddress={memoryAddress}
              onMemoryAddressChange={setMemoryAddress}
              readBytes={readBytes}
              getHeat={getHeat}
              heatmapEnabled={heatmapEnabled}
              onToggleHeatmap={() => setHeatmapEnabled((v) => !v)}
              onResetHeatmap={handleResetHeatmap}
              heatVersion={heatVersion}
              hasMemSnapshot={memSnapInfo !== null}
              memSnapshotAddr={memSnapInfo?.baseAddr ?? null}
              onSaveMemSnapshot={handleSaveMemSnapshot}
              onClearMemSnapshot={handleClearMemSnapshot}
              getSnapshotByte={getSnapshotByte}
              onPatchByte={handlePatchByte}
              onUndoPatch={handleUndoPatch}
              breakpoints={breakpoints}
              breakpointConditions={breakpointConditions}
              onToggleBreakpoint={handleToggleBreakpoint}
              onJumpToLine={handleJumpToLine}
              vfsFiles={vfsFiles}
              onChangeVfsFiles={setVfsFiles}
              onSyncVfsFromRuntime={handleSyncVfsFromRuntime}
              tests={activeTab.tests ?? []}
              testResults={testResults}
              onChangeTests={handleChangeTests}
              onRunTests={handleRunTests}
              elfInfo={elfInfo}
              onLoadElfFile={handleOpenFileObj}
              onExportElf={handleExportElf}
              getFramebuffer={getFramebuffer}
              getVgaText={getVgaText}
              onClearDisplay={handleClearDisplay}
              benchmarks={benchmarks}
              onCaptureBenchmark={handleCaptureBenchmark}
              onClearBenchmarks={() => setBenchmarks([])}
              liveTrace={liveTrace}
              baselineTrace={baselineTrace}
              onPinBaselineTrace={handlePinBaselineTrace}
              onClearBaselineTrace={() => setBaselineTrace([])}
              getMemAccessLog={getMemAccessLog}
              onClearMemAccessLog={handleClearMemAccessLog}
              onSendKey={handleSendKey}
              onLoadElfToEditor={handleLoadElfToEditor}
              protections={protections}
              onLoadFuzzCase={handleLoadFuzzCase}
              isTauri={desktop.isTauri}
              onGdbRemoteSend={desktop.gdbRemoteSend}
              hardware={emuRef.current!.hardware}
              onSyncHardware={handleSyncHardware}
              onStartGdbServer={handleStartGdbServer}
              onStopGdbServer={handleStopGdbServer}
              gdbServerRunning={gdbServerRunning}
              gdbServerClients={gdbServerClients}
              gdbServerLog={gdbServerLog}
              currentCode={activeTab.code}
              onOpenMacroWizard={() => setShowMacroWizard(true)}
              onLoadChallengeCode={(title, code) => openTextSourceInTab(title, code)}
            />
          </div>
        </div>

        {/* Drag-and-drop overlay */}
        {draggingWindow && (
          <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/60 border-2 border-dashed border-[var(--accent)]">
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-5 py-3 text-xs font-mono text-[var(--text-primary)]">
              Drop .asm / .s source or static Linux ELF64 executable
            </div>
          </div>
        )}
      </div>

      {/* Minimal offline indicator only when offline */}
      {!isOnline && (
        <div className="fixed bottom-3 right-3 z-50 flex items-center gap-1.5 border border-amber-500/40 bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white shadow">
          <WifiOff className="h-3 w-3" />
          Offline
        </div>
      )}

      {/* Dismissible manual desktop update check notice */}
      {desktop.updateState.status !== 'idle' && (
        <div className="fixed bottom-3 left-3 z-50 flex max-w-sm items-center gap-2 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[11px] text-[var(--text-primary)] shadow-lg">
          <span className="truncate">
            {desktop.updateState.status === 'checking'
              ? 'Checking GitHub Releases...'
              : desktop.updateState.message}
          </span>
          {desktop.updateState.url && (
            <a
              href={desktop.updateState.url}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 font-medium text-[var(--accent)] underline"
            >
              Open
            </a>
          )}
          <button
            type="button"
            onClick={desktop.dismissUpdateState}
            aria-label="Dismiss update message"
            className="shrink-0 p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Examples Drawer / Modal */}
      {showExamples && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="examples-title"
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3">
              <h2 id="examples-title" className="text-sm font-semibold text-[var(--text-primary)]">
                Built-in x86-64 Examples (100% Offline)
              </h2>
              <button
                type="button"
                onClick={() => setShowExamples(false)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid max-h-[65vh] grid-cols-1 gap-2 overflow-auto p-4 sm:grid-cols-2">
              {EXAMPLE_PROGRAMS.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => handleLoadExample(ex.id)}
                  className="flex flex-col items-start rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--bg-hover)]"
                >
                  <div className="flex w-full items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                    <span>{ex.category}</span>
                    <span className="font-mono">{DIALECT_LABELS[ex.dialect]}</span>
                  </div>
                  <div className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                    {ex.title}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {ex.description}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* iOS Safari Install Guide */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-xl">
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              Install on iPhone / iPad
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              1. Tap the <strong>Share</strong> button in Safari toolbar.<br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 w-full rounded bg-[var(--accent)] py-2 text-xs font-medium text-white"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Offline x86-64 Linux Reference Sheet */}
      <ReferenceModal open={showRefModal} onClose={() => setShowRefModal(false)} />

      {/* Cross-Platform Desktop Installers Modal */}
      <DesktopBuildModal
        open={showBuildModal}
        onClose={() => setShowBuildModal(false)}
        canInstallPWA={isInstallable}
        onInstallPWA={install}
        isTauri={desktop.isTauri}
        rustBuildInfo={desktop.rustBuildInfo}
        updateState={desktop.updateState}
        onCheckUpdates={desktop.checkForUpdates}
      />

      {/* Memory Protections & Fault Simulator Modal */}
      <ProtectionsModal
        open={showProtectionsModal}
        onClose={() => setShowProtectionsModal(false)}
        protections={protections}
        onChange={setProtections}
      />

      {/* Custom Theme & Syntax Highlighting Settings Modal */}
      <ThemeSettingsModal
        open={showThemeModal}
        onClose={() => setShowThemeModal(false)}
        darkMode={darkMode}
        onToggleDarkMode={setDarkMode}
        customTheme={customTheme}
        onChangeTheme={setCustomTheme}
      />

      {/* Interactive NASM Macro Expansion Wizard */}
      <MacroWizardModal
        open={showMacroWizard}
        onClose={() => setShowMacroWizard(false)}
        onInsert={(macroCode) => {
          updateActiveTab({ code: `${macroCode}\n${activeTab.code}` });
          setInspectorTab('macros');
        }}
      />

      {/* Visual-to-NASM Studio (Logic, ASM Builder, High-Level, CPU Datapath) */}
      <VisualStudioModal
        open={showVisualStudio}
        onClose={() => setShowVisualStudio(false)}
        onSendToEditor={(name, asm) => {
          openTextSourceInTab(name, asm);
          setInspectorTab('disasm');
        }}
      />

      {/* Keyboard-Driven Command Palette (Ctrl+K / Ctrl+Shift+P) */}
      <CommandPalette
        open={showPalette}
        onClose={() => setShowPalette(false)}
        actions={paletteActions}
      />
    </div>
  );
}
