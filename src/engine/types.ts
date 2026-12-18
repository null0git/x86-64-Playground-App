export type AssemblerDialect = 'nasm' | 'gas-intel' | 'gas-att' | 'fasm';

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
  size?: 8 | 16 | 32 | 64;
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

export interface AssembledInstruction {
  address: bigint;
  bytes: Uint8Array;
  mnemonic: string;
  operandsRaw: string;
  operands: Operand[];
  sourceLine: number; // 1-based line number in editor
  label?: string;
}

export interface Diagnostic {
  line: number;
  severity: 'error' | 'warning';
  message: string;
}

export interface CompiledProgram {
  dialect: AssemblerDialect;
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
  flags: CPUFlags;
  prevFlags: CPUFlags;
  rflagsValue: bigint;
  status: RunStatus;
  exitCode: number | null;
  lastError: string | null;
  instructionsExecuted: number;
  syscallsExecuted: number;
  currentLine: number | null;
  memorySize: number;
  stackTop: bigint;
  stackBase: bigint;
  stdout: string;
  canStepBack: boolean;
  historyDepth: number;
  callStack: CallFrame[];
  hotOpcodes: [string, number][];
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
  rawBytes: Uint8Array;
}

export interface WorkspaceTab {
  id: string;
  name: string;
  dialect: AssemblerDialect;
  code: string;
  args: string;
  dirty?: boolean;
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
