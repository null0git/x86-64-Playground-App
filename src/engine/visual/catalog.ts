import { BASE_MNEMONICS } from '../assembler';

export type StudioMode = 'logic' | 'asm' | 'highlevel' | 'cpu';

export type ComponentCategory =
  | 'logic'
  | 'arithmetic'
  | 'control'
  | 'data'
  | 'asm'
  | 'cpu'
  | 'io'
  | 'nasm';

export interface PinDef {
  id: string;
  label: string;
  dir: 'in' | 'out';
  bitWidth?: number;
  kind?: 'data' | 'flow' | 'clock';
}

export interface VisualNodeDef {
  type: string;
  label: string;
  category: ComponentCategory;
  modes: StudioMode[];
  width: number;
  defaultBitWidth: number;
  inputs: PinDef[];
  outputs: PinDef[];
  defaultProps: Record<string, string | number | boolean>;
  summary: string;
}

export interface VisualNode {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  bitWidth: number; // 1..64
  props: Record<string, string | number | boolean>;
  group?: string;
}

export interface VisualWire {
  id: string;
  fromNode: string;
  fromPin: string;
  toNode: string;
  toPin: string;
}

export interface VisualProject {
  version: number;
  name: string;
  mode: StudioMode;
  abi: 'sysv' | 'win64';
  optimize: boolean;
  nodes: VisualNode[];
  wires: VisualWire[];
}

/** Real x86-64 mnemonics directly from the playground assembler (single source of truth). */
export const SUPPORTED_ASM_MNEMONICS: string[] = [
  ...[...BASE_MNEMONICS].sort(),
  'je', 'jne', 'jg', 'jge', 'jl', 'jle', 'ja', 'jae', 'jb', 'jbe', 'jz', 'jnz',
];

export const NODE_CATALOG: VisualNodeDef[] = [
  // --- DIGITAL LOGIC ---
  {
    type: 'INPUT_SW', label: 'Input Switch', category: 'logic', modes: ['logic', 'cpu'], width: 130, defaultBitWidth: 1,
    inputs: [], outputs: [{ id: 'out', label: 'Q', dir: 'out' }],
    defaultProps: { value: 1, name: 'A' }, summary: 'Toggleable 1–64 bit constant/switch source.',
  },
  {
    type: 'CLOCK', label: 'Clock', category: 'logic', modes: ['logic', 'cpu'], width: 120, defaultBitWidth: 1,
    inputs: [], outputs: [{ id: 'clk', label: 'CLK', dir: 'out', kind: 'clock' }],
    defaultProps: { state: 0 }, summary: 'Manual/auto clock pulse generator for flip-flops & counters.',
  },
  {
    type: 'PROBE_LED', label: 'LED / Probe', category: 'logic', modes: ['logic', 'cpu'], width: 130, defaultBitWidth: 1,
    inputs: [{ id: 'in', label: 'D', dir: 'in' }], outputs: [],
    defaultProps: { name: 'OUT' }, summary: 'Displays live logic level / bus value in hex & binary.',
  },
  {
    type: 'AND', label: 'AND', category: 'logic', modes: ['logic'], width: 112, defaultBitWidth: 1,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }], defaultProps: {}, summary: 'Bitwise A & B gate.',
  },
  {
    type: 'OR', label: 'OR', category: 'logic', modes: ['logic'], width: 112, defaultBitWidth: 1,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }], defaultProps: {}, summary: 'Bitwise A | B gate.',
  },
  {
    type: 'NOT', label: 'NOT', category: 'logic', modes: ['logic'], width: 108, defaultBitWidth: 1,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }], defaultProps: {}, summary: 'Bitwise inverter ~A.',
  },
  {
    type: 'XOR', label: 'XOR', category: 'logic', modes: ['logic'], width: 112, defaultBitWidth: 1,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }], defaultProps: {}, summary: 'Bitwise A ^ B gate.',
  },
  {
    type: 'NAND', label: 'NAND', category: 'logic', modes: ['logic'], width: 112, defaultBitWidth: 1,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }], defaultProps: {}, summary: 'Inverted AND gate ~(A & B).',
  },
  {
    type: 'NOR', label: 'NOR', category: 'logic', modes: ['logic'], width: 112, defaultBitWidth: 1,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }], defaultProps: {}, summary: 'Inverted OR gate ~(A | B).',
  },
  {
    type: 'XNOR', label: 'XNOR', category: 'logic', modes: ['logic'], width: 112, defaultBitWidth: 1,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }], defaultProps: {}, summary: 'Equivalence gate ~(A ^ B).',
  },
  {
    type: 'MUX2', label: 'MUX 2:1', category: 'logic', modes: ['logic', 'cpu'], width: 124, defaultBitWidth: 8,
    inputs: [{ id: 'a', label: 'D0', dir: 'in' }, { id: 'b', label: 'D1', dir: 'in' }, { id: 'sel', label: 'SEL', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }], defaultProps: {}, summary: 'Selects D0 when SEL=0, else D1.',
  },
  {
    type: 'DEMUX2', label: 'DEMUX 1:2', category: 'logic', modes: ['logic'], width: 128, defaultBitWidth: 1,
    inputs: [{ id: 'in', label: 'D', dir: 'in' }, { id: 'sel', label: 'SEL', dir: 'in' }],
    outputs: [{ id: 'y0', label: 'Y0', dir: 'out' }, { id: 'y1', label: 'Y1', dir: 'out' }], defaultProps: {}, summary: 'Routes D to Y0 or Y1.',
  },
  {
    type: 'ADDER', label: 'Adder', category: 'logic', modes: ['logic', 'cpu'], width: 126, defaultBitWidth: 8,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }, { id: 'cin', label: 'Cin', dir: 'in' }],
    outputs: [{ id: 'sum', label: 'S', dir: 'out' }, { id: 'cout', label: 'Cout', dir: 'out' }], defaultProps: {}, summary: 'Full N-bit adder with carry out.',
  },
  {
    type: 'COMPARATOR', label: 'Comparator', category: 'logic', modes: ['logic'], width: 128, defaultBitWidth: 8,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'eq', label: 'EQ', dir: 'out' }, { id: 'gt', label: 'GT', dir: 'out' }, { id: 'lt', label: 'LT', dir: 'out' }],
    defaultProps: {}, summary: 'Unsigned magnitude comparator.',
  },
  {
    type: 'ENC2', label: 'Encoder 2:1', category: 'logic', modes: ['logic'], width: 122, defaultBitWidth: 1,
    inputs: [{ id: 'd0', label: 'D0', dir: 'in' }, { id: 'd1', label: 'D1', dir: 'in' }],
    outputs: [{ id: 'out', label: 'Y', dir: 'out' }, { id: 'valid', label: 'V', dir: 'out' }],
    defaultProps: {}, summary: 'Priority encoder (outputs 1 if D1 high).',
  },
  {
    type: 'DEC2', label: 'Decoder 1:2', category: 'logic', modes: ['logic'], width: 122, defaultBitWidth: 1,
    inputs: [{ id: 'sel', label: 'S', dir: 'in' }, { id: 'en', label: 'EN', dir: 'in' }],
    outputs: [{ id: 'y0', label: 'Y0', dir: 'out' }, { id: 'y1', label: 'Y1', dir: 'out' }],
    defaultProps: {}, summary: 'Enable-gated 1-to-2 decoder.',
  },
  {
    type: 'DFF', label: 'D Flip-Flop', category: 'logic', modes: ['logic', 'cpu'], width: 126, defaultBitWidth: 1,
    inputs: [{ id: 'd', label: 'D', dir: 'in' }, { id: 'clk', label: 'CLK', dir: 'in', kind: 'clock' }],
    outputs: [{ id: 'q', label: 'Q', dir: 'out' }, { id: 'qn', label: '!Q', dir: 'out' }],
    defaultProps: { q: 0 }, summary: 'Rising-edge-triggered D storage latch.',
  },
  {
    type: 'SR_LATCH', label: 'SR Latch', category: 'logic', modes: ['logic'], width: 122, defaultBitWidth: 1,
    inputs: [{ id: 's', label: 'S', dir: 'in' }, { id: 'r', label: 'R', dir: 'in' }],
    outputs: [{ id: 'q', label: 'Q', dir: 'out' }, { id: 'qn', label: '!Q', dir: 'out' }],
    defaultProps: { q: 0 }, summary: 'Set/Reset asynchronous bistable latch.',
  },
  {
    type: 'COUNTER', label: 'Counter', category: 'logic', modes: ['logic', 'cpu'], width: 128, defaultBitWidth: 4,
    inputs: [{ id: 'clk', label: 'CLK', dir: 'in', kind: 'clock' }, { id: 'rst', label: 'RST', dir: 'in' }],
    outputs: [{ id: 'q', label: 'Q', dir: 'out' }],
    defaultProps: { q: 0 }, summary: 'Synchronous N-bit up counter on CLK edge.',
  },

  // --- ARITHMETIC (NASM LOWERED) ---
  {
    type: 'VAR', label: 'Variable / Const', category: 'arithmetic', modes: ['highlevel', 'asm'], width: 152, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [{ id: 'flowOut', label: 'next', dir: 'out', kind: 'flow' }, { id: 'val', label: 'val', dir: 'out' }],
    defaultProps: { name: 'x', value: '10', isConst: false, typeName: 'int64' },
    summary: 'Declares a typed variable (register/stack slot) or equ constant.',
  },
  {
    type: 'MATH_OP', label: 'Math / Bitwise', category: 'arithmetic', modes: ['highlevel', 'logic'], width: 152, defaultBitWidth: 64,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'out', label: 'R', dir: 'out' }],
    defaultProps: { op: 'add', lhs: 'x', rhs: 'y', dst: 'res' },
    summary: 'Generates add, sub, imul, div, mod, and, or, xor, shl, shr.',
  },

  // --- HIGH-LEVEL CONTROL FLOW ---
  {
    type: 'ASSIGN', label: 'Assign', category: 'control', modes: ['highlevel'], width: 154, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }, { id: 'val', label: 'expr', dir: 'in' }],
    outputs: [{ id: 'flowOut', label: 'next', dir: 'out', kind: 'flow' }],
    defaultProps: { target: 'x', expr: 'x + 1' }, summary: 'Assigns an immediate, variable, or expression to a target variable.',
  },
  {
    type: 'IF_ELSE', label: 'IF / ELSE', category: 'control', modes: ['highlevel'], width: 162, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [{ id: 'thenOut', label: 'true', dir: 'out', kind: 'flow' }, { id: 'elseOut', label: 'false', dir: 'out', kind: 'flow' }],
    defaultProps: { left: 'x', cmp: '>', right: '5' }, summary: 'Generates cmp + conditional jump with labeled then/else blocks.',
  },
  {
    type: 'FOR_LOOP', label: 'FOR / WHILE', category: 'control', modes: ['highlevel'], width: 164, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [{ id: 'bodyOut', label: 'body', dir: 'out', kind: 'flow' }, { id: 'afterOut', label: 'done', dir: 'out', kind: 'flow' }],
    defaultProps: { varName: 'i', start: '0', end: '5', mode: 'for' }, summary: 'Counted loop (for/while) compiling to real label + cmp + jge/jl.',
  },
  {
    type: 'FUNC_DEF', label: 'Function', category: 'control', modes: ['highlevel'], width: 164, defaultBitWidth: 64,
    inputs: [],
    outputs: [{ id: 'flowOut', label: 'body', dir: 'out', kind: 'flow' }],
    defaultProps: { name: 'helper', params: 'a,b', retVal: 'a' }, summary: 'Emits ABI prologue/epilogue respecting SysV or Win64 calling convention.',
  },
  {
    type: 'FUNC_CALL', label: 'Call Func', category: 'control', modes: ['highlevel'], width: 152, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [{ id: 'flowOut', label: 'next', dir: 'out', kind: 'flow' }],
    defaultProps: { name: 'helper', arg0: '10', arg1: '20', dst: 'res' }, summary: 'Loads args in ABI registers (rdi/rsi or rcx/rdx) and emits call.',
  },
  {
    type: 'ARRAY_DEF', label: 'Array / Struct', category: 'data', modes: ['highlevel'], width: 162, defaultBitWidth: 64,
    inputs: [], outputs: [{ id: 'ptr', label: 'ptr', dir: 'out' }],
    defaultProps: { name: 'arr', elemType: 'dq', values: '10, 20, 30' }, summary: 'Emits a typed data array or struct in section .data.',
  },
  {
    type: 'PRINT_STR', label: 'Print (sys_write)', category: 'io', modes: ['highlevel', 'asm'], width: 164, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [{ id: 'flowOut', label: 'next', dir: 'out', kind: 'flow' }],
    defaultProps: { label: 'msg', text: 'Hello from Visual Studio!\\n' }, summary: 'Emits .data string + Linux x86-64 sys_write syscall.',
  },
  {
    type: 'EXIT_CODE', label: 'Exit (sys_exit)', category: 'io', modes: ['highlevel', 'asm'], width: 154, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [],
    defaultProps: { code: '0' }, summary: 'Emits sys_exit (rax=60, rdi=code/var, syscall).',
  },
  {
    type: 'IO_MMIO_LED', label: 'MMIO LEDs', category: 'io', modes: ['highlevel', 'asm', 'cpu'], width: 152, defaultBitWidth: 8,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [{ id: 'flowOut', label: 'next', dir: 'out', kind: 'flow' }],
    defaultProps: { value: '0xA5' }, summary: 'Writes byte to Virtual Board LED bar at MMIO 0x520020.',
  },

  // --- REAL x86-64 ASSEMBLY INSTRUCTIONS ---
  {
    type: 'ASM_INSTR', label: 'x86-64 Instruction', category: 'asm', modes: ['asm', 'highlevel'], width: 176, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [{ id: 'flowOut', label: 'next', dir: 'out', kind: 'flow' }],
    defaultProps: { mnemonic: 'mov', op1: 'rax', op2: '42', comment: '' },
    summary: 'Real instruction backed by the playground assembler & encoder.',
  },
  {
    type: 'ASM_LABEL', label: 'Label', category: 'asm', modes: ['asm'], width: 136, defaultBitWidth: 64,
    inputs: [{ id: 'flowIn', label: 'in', dir: 'in', kind: 'flow' }],
    outputs: [{ id: 'flowOut', label: 'next', dir: 'out', kind: 'flow' }],
    defaultProps: { name: 'loop_start' }, summary: 'Emits a NASM jump/call target label.',
  },
  {
    type: 'NASM_EQU', label: 'EQU Constant', category: 'nasm', modes: ['asm', 'highlevel'], width: 160, defaultBitWidth: 64,
    inputs: [], outputs: [],
    defaultProps: { name: 'LIMIT', expr: '(1 << 4) | 2' }, summary: 'Compile-time NASM equ expression.',
  },

  // --- CPU ARCHITECTURE ---
  {
    type: 'CPU_REG', label: 'Register', category: 'cpu', modes: ['cpu'], width: 132, defaultBitWidth: 64,
    inputs: [{ id: 'in', label: 'D', dir: 'in' }, { id: 'clk', label: 'CLK', dir: 'in', kind: 'clock' }],
    outputs: [{ id: 'out', label: 'Q', dir: 'out' }],
    defaultProps: { reg: 'rax', value: 0 }, summary: 'Architectural register block (updates on clock).',
  },
  {
    type: 'CPU_ALU', label: 'ALU Unit', category: 'cpu', modes: ['cpu'], width: 140, defaultBitWidth: 64,
    inputs: [{ id: 'a', label: 'A', dir: 'in' }, { id: 'b', label: 'B', dir: 'in' }],
    outputs: [{ id: 'out', label: 'RES', dir: 'out' }, { id: 'zf', label: 'ZF', dir: 'out' }],
    defaultProps: { op: 'add' }, summary: 'Combinational N-bit ALU with zero-flag output.',
  },
  {
    type: 'CPU_MEM', label: 'RAM / Bus', category: 'cpu', modes: ['cpu'], width: 136, defaultBitWidth: 64,
    inputs: [{ id: 'addr', label: 'ADDR', dir: 'in' }, { id: 'wdata', label: 'DIN', dir: 'in' }],
    outputs: [{ id: 'rdata', label: 'DOUT', dir: 'out' }],
    defaultProps: { size: 64 }, summary: 'Data memory unit for datapath visualization.',
  },
];

export function getNodeDef(type: string): VisualNodeDef {
  return NODE_CATALOG.find((d) => d.type === type) ?? NODE_CATALOG[0];
}
