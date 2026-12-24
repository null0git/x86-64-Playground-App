/**
 * Multi-Core & Concurrency Lab Engine.
 * Simulates 2–4 virtual cores/threads sharing a flat byte-addressed memory with
 * atomic primitives (`lock xadd`, `lock cmpxchg`, `xchg`, `mfence`) and automatic
 * data-race + deadlock detection across arbitrary thread interleavings.
 */

export type CoreOpKind =
  | 'mov_imm'     // reg = imm
  | 'load'        // reg = mem[addr] (non-atomic)
  | 'store'       // mem[addr] = reg (non-atomic)
  | 'add_imm'     // reg += imm
  | 'lock_xadd'   // atomic: old = mem[addr]; mem[addr] += reg; reg = old
  | 'lock_cmpxchg'// atomic: if mem[addr] == rax { mem[addr] = reg; zf = 1 } else { rax = mem[addr]; zf = 0 }
  | 'mfence'      // full memory barrier (clears unsynchronized window)
  | 'spin_acq'    // acquire lock at addr using cmpxchg (blocks/spins if held by another thread)
  | 'spin_rel'    // release lock at addr (= 0)
  | 'jnz_spin'    // loop back to pc target while reg != 0
  | 'halt';

export interface CoreInstruction {
  op: CoreOpKind;
  reg?: string;
  addr?: number;
  imm?: number;
  target?: number;
  label: string;
}

export interface VirtualThread {
  id: number;
  name: string;
  pc: number;
  regs: Record<string, number>;
  zf: boolean;
  halted: boolean;
  waitingOnAddr: number | null;
  stepsExecuted: number;
  code: CoreInstruction[];
  lastOp: string;
  color: string;
}

export interface AccessRecord {
  threadId: number;
  addr: number;
  kind: 'r' | 'w';
  atomic: boolean;
  step: number;
  epoch: number;
}

export interface DataRaceAlert {
  addr: number;
  threadA: number;
  threadB: number;
  step: number;
  detail: string;
}

export interface DeadlockAlert {
  threads: number[];
  locks: number[];
  detail: string;
}

export interface ConcurrencyScenario {
  id: string;
  title: string;
  summary: string;
  initialMem: Record<number, number>;
  threadCount: number;
  threads: { name: string; code: CoreInstruction[]; color: string }[];
  expectedNote: string;
}

export interface ConcurrencyState {
  scenarioId: string;
  memory: Map<number, number>;
  initialMem: Record<number, number>;
  threads: VirtualThread[];
  lockOwners: Map<number, number>; // addr -> threadId
  accessLog: AccessRecord[];
  races: DataRaceAlert[];
  deadlock: DeadlockAlert | null;
  totalSteps: number;
  lastThreadId: number | null;
  traceLog: string[];
  epoch: number;
}

const COLORS = ['#38bdf8', '#4ade80', '#fbbf24', '#f472b6'];

export const CONCURRENCY_SCENARIOS: ConcurrencyScenario[] = [
  {
    id: 'race-counter',
    title: 'Data Race: Non-Atomic Counter',
    summary: 'Two threads both load [0x00], add 1 in a register, and store back without lock prefix. Interleaving loses updates!',
    initialMem: { 0x00: 0 },
    threadCount: 2,
    expectedNote: 'Expected sum = 2, interleaving loses updates (result = 1) & triggers a Data Race alert.',
    threads: [
      {
        name: 'Core 0',
        color: COLORS[0],
        code: [
          { op: 'load', reg: 'rax', addr: 0x00, label: 'mov rax, [0x00]' },
          { op: 'add_imm', reg: 'rax', imm: 1, label: 'add rax, 1' },
          { op: 'store', reg: 'rax', addr: 0x00, label: 'mov [0x00], rax' },
          { op: 'halt', label: 'hlt' },
        ],
      },
      {
        name: 'Core 1',
        color: COLORS[1],
        code: [
          { op: 'load', reg: 'rax', addr: 0x00, label: 'mov rax, [0x00]' },
          { op: 'add_imm', reg: 'rax', imm: 1, label: 'add rax, 1' },
          { op: 'store', reg: 'rax', addr: 0x00, label: 'mov [0x00], rax' },
          { op: 'halt', label: 'hlt' },
        ],
      },
    ],
  },
  {
    id: 'lock-xadd',
    title: 'Atomic Fixed: lock xadd + mfence',
    summary: 'Three cores safely increment shared counter [0x00] with atomic lock xadd and memory barriers. Zero lost updates!',
    initialMem: { 0x00: 0 },
    threadCount: 3,
    expectedNote: 'Result is always exactly 3 under every possible thread interleaving.',
    threads: [0, 1, 2].map((i) => ({
      name: `Core ${i}`,
      color: COLORS[i],
      code: [
        { op: 'mov_imm', reg: 'rbx', imm: 1, label: 'mov rbx, 1' },
        { op: 'lock_xadd', reg: 'rbx', addr: 0x00, label: 'lock xadd [0x00], rbx' },
        { op: 'mfence', label: 'mfence' },
        { op: 'halt', label: 'hlt' },
      ],
    })),
  },
  {
    id: 'spinlock-cmpxchg',
    title: 'Spinlock: lock cmpxchg Critical Section',
    summary: 'Two cores contend for mutex [0x10] using lock cmpxchg before updating counter [0x00] safely.',
    initialMem: { 0x00: 0, 0x10: 0 },
    threadCount: 2,
    expectedNote: 'Mutual exclusion guarantees [0x00] reaches 2 cleanly with zero data races.',
    threads: [0, 1].map((i) => ({
      name: `Core ${i}`,
      color: COLORS[i],
      code: [
        { op: 'spin_acq', addr: 0x10, label: 'lock cmpxchg [0x10], 1 (acquire)' },
        { op: 'mfence', label: 'mfence' },
        { op: 'load', reg: 'rax', addr: 0x00, label: 'mov rax, [0x00]' },
        { op: 'add_imm', reg: 'rax', imm: 1, label: 'add rax, 1' },
        { op: 'store', reg: 'rax', addr: 0x00, label: 'mov [0x00], rax' },
        { op: 'spin_rel', addr: 0x10, label: 'mov [0x10], 0 (release)' },
        { op: 'halt', label: 'hlt' },
      ],
    })),
  },
  {
    id: 'abba-deadlock',
    title: 'AB-BA Deadlock Demo',
    summary: 'Core 0 locks A (0x10) then waits for B (0x18). Core 1 locks B (0x18) then waits for A (0x10).',
    initialMem: { 0x10: 0, 0x18: 0 },
    threadCount: 2,
    expectedNote: 'Round-robin interleaving triggers a circular-wait deadlock alert automatically!',
    threads: [
      {
        name: 'Core 0 (A→B)',
        color: COLORS[0],
        code: [
          { op: 'spin_acq', addr: 0x10, label: 'lock cmpxchg [0x10], 1 (lock A)' },
          { op: 'spin_acq', addr: 0x18, label: 'lock cmpxchg [0x18], 1 (lock B)' },
          { op: 'spin_rel', addr: 0x18, label: 'mov [0x18], 0 (unlock B)' },
          { op: 'spin_rel', addr: 0x10, label: 'mov [0x10], 0 (unlock A)' },
          { op: 'halt', label: 'hlt' },
        ],
      },
      {
        name: 'Core 1 (B→A)',
        color: COLORS[1],
        code: [
          { op: 'spin_acq', addr: 0x18, label: 'lock cmpxchg [0x18], 1 (lock B)' },
          { op: 'spin_acq', addr: 0x10, label: 'lock cmpxchg [0x10], 1 (lock A)' },
          { op: 'spin_rel', addr: 0x10, label: 'mov [0x10], 0 (unlock A)' },
          { op: 'spin_rel', addr: 0x18, label: 'mov [0x18], 0 (unlock B)' },
          { op: 'halt', label: 'hlt' },
        ],
      },
    ],
  },
];

export function createConcurrencyState(scenario: ConcurrencyScenario): ConcurrencyState {
  const memory = new Map<number, number>();
  Object.entries(scenario.initialMem).forEach(([k, v]) => memory.set(Number(k), v));
  const threads: VirtualThread[] = scenario.threads.map((t, i) => ({
    id: i,
    name: t.name,
    pc: 0,
    regs: { rax: 0, rbx: 0, rcx: 0 },
    zf: false,
    halted: false,
    waitingOnAddr: null,
    stepsExecuted: 0,
    code: t.code,
    lastOp: 'ready',
    color: t.color,
  }));
  return {
    scenarioId: scenario.id,
    memory,
    initialMem: { ...scenario.initialMem },
    threads,
    lockOwners: new Map(),
    accessLog: [],
    races: [],
    deadlock: null,
    totalSteps: 0,
    lastThreadId: null,
    traceLog: [],
    epoch: 0,
  };
}

function cloneState(s: ConcurrencyState): ConcurrencyState {
  return {
    ...s,
    memory: new Map(s.memory),
    threads: s.threads.map((t) => ({ ...t, regs: { ...t.regs } })),
    lockOwners: new Map(s.lockOwners),
    accessLog: [...s.accessLog],
    races: [...s.races],
    traceLog: [...s.traceLog],
  };
}

function detectDeadlock(state: ConcurrencyState): DeadlockAlert | null {
  const waiting = state.threads.filter((t) => !t.halted && t.waitingOnAddr !== null);
  if (waiting.length < 2) return null;
  // Walk wait-for graph: thread -> owner of waitingOnAddr
  for (const start of waiting) {
    const visited = new Set<number>();
    const cycleLocks: number[] = [];
    let cur: VirtualThread | undefined = start;
    while (cur && cur.waitingOnAddr !== null) {
      if (visited.has(cur.id)) {
        const ids = [...visited].sort((a, b) => a - b);
        const locks = [...new Set(cycleLocks)].sort((a, b) => a - b);
        return {
          threads: ids,
          locks,
          detail: `Circular wait detected: Core ${ids.join(' ↔ Core ')} deadlocked on lock(s) ${locks.map((a) => `0x${a.toString(16).padStart(2, '0')}`).join(', ')}.`,
        };
      }
      visited.add(cur.id);
      cycleLocks.push(cur.waitingOnAddr);
      const ownerId = state.lockOwners.get(cur.waitingOnAddr);
      if (ownerId === undefined) break;
      cur = state.threads[ownerId];
    }
  }
  return null;
}

/**
 * Advances exactly one virtual core by one instruction.
 */
export function stepThread(prev: ConcurrencyState, threadId: number): ConcurrencyState {
  const state = cloneState(prev);
  const t = state.threads[threadId];
  if (!t || t.halted) return state;

  const ins = t.code[t.pc];
  if (!ins || ins.op === 'halt') {
    t.halted = true;
    t.waitingOnAddr = null;
    t.lastOp = 'hlt';
    state.lastThreadId = threadId;
    return state;
  }

  state.totalSteps++;
  t.stepsExecuted++;
  state.lastThreadId = threadId;

  const checkRace = (addr: number, kind: 'r' | 'w', atomic: boolean) => {
    // Only flag unsynchronized accesses (non-atomic and not mutually excluded under same lock)
    const heldByT = [...state.lockOwners.entries()].filter(([, owner]) => owner === threadId).map(([lock]) => lock);
    if (!atomic) {
      const conflict = state.accessLog.find(
        (rec) =>
          rec.threadId !== threadId &&
          rec.addr === addr &&
          rec.epoch === state.epoch &&
          !rec.atomic &&
          (rec.kind === 'w' || kind === 'w') &&
          heldByT.length === 0,
      );
      if (conflict) {
        const exists = state.races.some(
          (r) =>
            r.addr === addr &&
            ((r.threadA === conflict.threadId && r.threadB === threadId) ||
              (r.threadA === threadId && r.threadB === conflict.threadId)),
        );
        if (!exists) {
          state.races.push({
            addr,
            threadA: conflict.threadId,
            threadB: threadId,
            step: state.totalSteps,
            detail: `Data race on [0x${addr.toString(16).padStart(2, '0')}]: Core ${conflict.threadId} (${conflict.kind.toUpperCase()}) & Core ${threadId} (${kind.toUpperCase()}) without lock/mfence.`,
          });
        }
      }
    }
    state.accessLog.push({ threadId, addr, kind, atomic, step: state.totalSteps, epoch: state.epoch });
  };

  switch (ins.op) {
    case 'mov_imm':
      if (ins.reg) t.regs[ins.reg] = ins.imm ?? 0;
      t.pc++;
      break;
    case 'add_imm':
      if (ins.reg) t.regs[ins.reg] = (t.regs[ins.reg] ?? 0) + (ins.imm ?? 0);
      t.pc++;
      break;
    case 'load': {
      const addr = ins.addr ?? 0;
      const val = state.memory.get(addr) ?? 0;
      checkRace(addr, 'r', false);
      if (ins.reg) t.regs[ins.reg] = val;
      t.pc++;
      break;
    }
    case 'store': {
      const addr = ins.addr ?? 0;
      const val = ins.reg ? (t.regs[ins.reg] ?? 0) : (ins.imm ?? 0);
      checkRace(addr, 'w', false);
      state.memory.set(addr, val);
      t.pc++;
      break;
    }
    case 'lock_xadd': {
      const addr = ins.addr ?? 0;
      const cur = state.memory.get(addr) ?? 0;
      const addVal = ins.reg ? (t.regs[ins.reg] ?? 0) : 0;
      state.memory.set(addr, cur + addVal);
      if (ins.reg) t.regs[ins.reg] = cur;
      checkRace(addr, 'w', true);
      t.pc++;
      break;
    }
    case 'lock_cmpxchg': {
      const addr = ins.addr ?? 0;
      const cur = state.memory.get(addr) ?? 0;
      if (cur === (t.regs.rax ?? 0)) {
        state.memory.set(addr, ins.reg ? (t.regs[ins.reg] ?? 0) : 1);
        t.zf = true;
      } else {
        t.regs.rax = cur;
        t.zf = false;
      }
      checkRace(addr, 'w', true);
      t.pc++;
      break;
    }
    case 'spin_acq': {
      const addr = ins.addr ?? 0;
      const cur = state.memory.get(addr) ?? 0;
      if (cur === 0) {
        state.memory.set(addr, 1);
        state.lockOwners.set(addr, threadId);
        t.zf = true;
        t.waitingOnAddr = null;
        t.pc++;
      } else {
        t.zf = false;
        t.waitingOnAddr = addr;
        // Stays on spin_acq instruction
      }
      checkRace(addr, 'w', true);
      break;
    }
    case 'spin_rel': {
      const addr = ins.addr ?? 0;
      state.memory.set(addr, 0);
      state.lockOwners.delete(addr);
      state.epoch++; // Releasing lock establishes happens-before edge
      t.pc++;
      break;
    }
    case 'mfence':
      state.epoch++;
      t.pc++;
      break;
    case 'jnz_spin':
      if (ins.reg && (t.regs[ins.reg] ?? 0) !== 0 && ins.target !== undefined) t.pc = ins.target;
      else t.pc++;
      break;
  }

  t.lastOp = ins.label;
  state.traceLog.unshift(`#${state.totalSteps} Core ${threadId}: ${ins.label}${t.waitingOnAddr !== null ? ' [SPINNING]' : ''}`);
  if (state.traceLog.length > 60) state.traceLog.pop();
  state.deadlock = detectDeadlock(state);
  return state;
}

export function runInterleaving(
  scenario: ConcurrencyScenario,
  policy: 'round-robin' | 'random',
  seed = 1,
): ConcurrencyState {
  let state = createConcurrencyState(scenario);
  let rr = 0;
  let rng = seed >>> 0 || 1;
  const maxSteps = 40;
  for (let i = 0; i < maxSteps; i++) {
    const alive = state.threads.filter((t) => !t.halted);
    if (alive.length === 0 || state.deadlock) break;
    let pick: VirtualThread;
    if (policy === 'round-robin') {
      pick = alive[rr % alive.length];
      rr++;
    } else {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      pick = alive[rng % alive.length];
    }
    state = stepThread(state, pick.id);
  }
  return state;
}
