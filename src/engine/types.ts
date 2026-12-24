export type AssemblerDialect = 'nasm' | 'gas-intel' | 'gas-att' | 'fasm';
export type CpuMode = 'x86-64' | 'x86-32' | 'real-16';

export type RegisterName =
  | 'rax'
  | 'rbx'
  | 'rcx'
  | 'rdx'
  | 'rsi'
  | 'rdi'
  | 'rbp'
  | 'rsp'
  | 'r8'
  | 'r9'
  | 'r10'
  | 'r11'
  | 'r12'
  | 'r13'
  | 'r14'
  | 'r15'
  | 'rip';

export const GP_REGISTERS: RegisterName[] = [
  'rax',
  'rbx',
  'rcx',
  'rdx',
  'rsi',
  'rdi',
  'rbp',
  'rsp',
  'r8',
  'r9',
  'r10',
  'r11',
  'r12',
  'r13',
  'r14',
  'r15',
  'rip',
];

export const XMM_COUNT = 16;

export interface CPUFlags {
  cf: boolean;
  pf: boolean;
  af: boolean;
  zf: boolean;
  sf: boolean;
  of: boolean;
  df: boolean;
}

export interface Operand {
  kind: 'reg' | 'imm' | 'mem' | 'label';
  size?: 8 | 16 | 32 | 64 | 128 | 256;
  reg?: string;
  imm?: bigint;
  label?: string;
  // Memory operand: [base + index * scale + disp] or [rip + label + disp]
  base?: string;
  index?: string;
  scale?: number;
  disp?: bigint;
  memLabel?: string;
  ripRelative?: boolean;
}

export type RepPrefix = 'rep' | 'repe' | 'repz' | 'repne' | 'repnz';

export interface EncodingBreakdown {
  prefix: number[];
  rex: number | null;
  opcode: number[];
  modrm: number | null;
  sib: number | null;
  disp: number[];
  imm: number[];
  notes: string[];
}

export interface AssembledInstruction {
  address: bigint;
  bytes: Uint8Array;
  mnemonic: string;
  repPrefix?: RepPrefix;
  operandsRaw: string;
  operands: Operand[];
  sourceLine: number; // 1-based line number in editor
  label?: string;
  encoding?: EncodingBreakdown;
  estCycles?: number;
}

export interface Diagnostic {
  line: number;
  severity: 'error' | 'warning';
  message: string;
}

export interface LinkerSymbol {
  name: string;
  address: bigint;
  section: 'text' | 'rodata' | 'data' | 'bss' | 'abs' | 'extern';
  bind: 'global' | 'local' | 'extern';
  size: number;
  sourceLine: number;
  sourceFile?: string;
}

export interface SectionMapEntry {
  name: '.text' | '.rodata' | '.data' | '.bss';
  base: bigint;
  size: number;
  flags: string;
  type: 'PROGBITS' | 'NOBITS';
}

export interface LinkerInfo {
  entrySymbol: string;
  globals: string[];
  externs: string[];
  resolvedExterns: string[];
  unresolvedExterns: string[];
  includedFiles: { name: string; line: number; via: 'include' | 'extern' }[];
  sections: SectionMapEntry[];
  symbolTable: LinkerSymbol[];
  rodataBase: bigint;
  rodataSize: number;
}

export interface CompiledProgram {
  dialect: AssemblerDialect;
  cpuMode?: CpuMode;
  entryPoint: bigint;
  textBase: bigint;
  dataBase: bigint;
  bssBase: bigint;
  textBytes: Uint8Array;
  dataBytes: Uint8Array;
  bssSize: number;
  instructions: AssembledInstruction[];
  symbols: Map<string, bigint>;
  diagnostics: Diagnostic[];
  ok: boolean;
  elfBytes?: Uint8Array;
  expandedSource?: string;
  macroStats?: { macros: number; repExpansions: number };
  linker?: LinkerInfo;
}

export interface MemoryHeatEntry {
  reads: number;
  writes: number;
  lastStep: number;
}

export interface CallFrame {
  returnAddr: bigint;
  targetAddr: bigint;
  callerLine: number;
  spAtCall: bigint;
}

export interface WatchItem {
  id: string;
  expr: string;
}

export interface MemoryWatchpoint {
  id: string;
  addrExpr: string;
  size: number;
  mode: 'r' | 'w' | 'rw';
  enabled: boolean;
}

export interface VfsFile {
  path: string;
  content: string;
}

export interface OpenFdInfo {
  fd: number;
  path: string;
  offset: number;
}

export interface BranchStat {
  address: bigint;
  line: number;
  mnemonic: string;
  target: bigint | null;
  taken: number;
  notTaken: number;
}

export interface TestCase {
  id: string;
  name: string;
  args?: string;
  stdin?: string;
  expectedStdout?: string;
  expectedExitCode?: number | null;
  expectedReg?: { reg: string; value: string };
}

export interface TestResult {
  id: string;
  name: string;
  passed: boolean;
  details: string[];
}

export interface MemoryProtections {
  nx: boolean;
  roText: boolean;
  stackCanary: boolean;
  aslr: boolean;
  unalignedWarn: boolean;
}

export interface TraceEntry {
  step: number;
  address: string;
  line: number;
  mnemonic: string;
  operandsRaw: string;
  changedRegs: Record<string, string>;
  flags: string;
  memReads: number;
  memWrites: number;
}

export interface BenchmarkResult {
  id: string;
  name: string;
  instructions: number;
  memReadBytes: number;
  memWriteBytes: number;
  branches: number;
  branchesTaken: number;
  codeBytes: number;
  estCycles: number;
  exitCode: number | null;
  stdout: string;
  capturedAt: number;
}

export interface ProjectBundle {
  format: 'x64proj';
  version: number;
  exportedAt: string;
  tabs: WorkspaceTab[];
  activeTabId: string;
  vfsFiles: VfsFile[];
  watchItems: WatchItem[];
  watchpoints: MemoryWatchpoint[];
  protections: MemoryProtections;
}

export type RunStatus =
  | 'idle'
  | 'ready'
  | 'running'
  | 'paused'
  | 'waiting_input'
  | 'exited'
  | 'error';

export interface CPUSnapshot {
  regs: Record<RegisterName, bigint>;
  prevRegs: Record<RegisterName, bigint>;
  xmm: [bigint, bigint][];
  prevXmm: [bigint, bigint][];
  ymmHi: [bigint, bigint][];
  flags: CPUFlags;
  prevFlags: CPUFlags;
  rflagsValue: bigint;
  status: RunStatus;
  exitCode: number | null;
  lastError: string | null;
  lastBreakpointNote: string | null;
  lastWatchpointHit: string | null;
  instructionsExecuted: number;
  syscallsExecuted: number;
  currentLine: number | null;
  memorySize: number;
  heapBreak: bigint;
  openFds: OpenFdInfo[];
  stackTop: bigint;
  stackBase: bigint;
  stdout: string;
  canStepBack: boolean;
  canStepForward: boolean;
  historyDepth: number;
  historyIndex: number;
  historyTotal: number;
  callStack: CallFrame[];
  hotOpcodes: [string, number][];
  coveredLines: number[];
  branchStats: BranchStat[];
  patchCount: number;
  cpuMode: CpuMode;
  lastFault: string | null;
  lastGhostAnnotation: { line: number; text: string } | null;
  warnings: string[];
  aslrOffset: bigint;
  memReadBytes: number;
  memWriteBytes: number;
  estCycles: number;
  traceCount: number;
  fbVersion: number;
  stdinQueuedBytes: number;
  stdinEof: boolean;
  pitTicks: number;
  keyQueueLen: number;
  hwVersion: number;
  irqPending: number;
}

export interface MemAccessEvent {
  addr: bigint;
  size: number;
  kind: 'r' | 'w';
  line: number;
}

export interface ElfSymbolInfo {
  name: string;
  value: bigint;
  size: number;
  typeName: string;
  bindName: string;
}

export interface ElfSectionInfo {
  name: string;
  type: number;
  typeName: string;
  addr: bigint;
  offset: number;
  size: number;
  flags: number;
}

export interface ElfProgramHeader {
  type: number;
  typeName: string;
  flags: string;
  offset: number;
  vaddr: bigint;
  paddr: bigint;
  filesz: number;
  memsz: number;
  align: number;
}

export interface ElfInfo {
  fileName: string;
  fileSize: number;
  isValid: boolean;
  error?: string;
  elfClass: string;
  endianness: string;
  osAbi: string;
  elfType: string;
  machine: string;
  entryPoint: bigint;
  programHeaders: ElfProgramHeader[];
  sections: ElfSectionInfo[];
  symbols?: ElfSymbolInfo[];
  rawBytes: Uint8Array;
}

export interface WorkspaceTab {
  id: string;
  name: string;
  dialect: AssemblerDialect;
  cpuMode?: CpuMode;
  code: string;
  args: string;
  dirty?: boolean;
  tests?: TestCase[];
}

export interface ExampleProgram {
  id: string;
  title: string;
  category: string;
  dialect: AssemblerDialect;
  args: string;
  stdin?: string;
  description: string;
  code: string;
}
