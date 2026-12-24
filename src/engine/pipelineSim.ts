import { AssembledInstruction, CompiledProgram, TraceEntry } from './types';

export type StageKind = 'IF' | 'ID' | 'EX' | 'MEM' | 'WB' | 'STALL' | 'FLUSH';
export type BranchPredictorPolicy = 'not-taken' | '1-bit' | '2-bit';

export interface ForwardingPath {
  fromInst: number;
  fromCycle: number;
  fromStage: 'EX' | 'MEM';
  toInst: number;
  toCycle: number;
  reg: string;
}

export interface HazardEvent {
  cycle: number;
  instIdx: number;
  producerIdx: number;
  kind: 'raw-forward' | 'load-use-stall' | 'raw-stall' | 'branch-flush';
  reg?: string;
  detail: string;
}

export interface PipelineRow {
  idx: number;
  line: number;
  mnemonic: string;
  operandsRaw: string;
  reads: string[];
  writes: string[];
  isLoad: boolean;
  isBranch: boolean;
  branchTaken: boolean;
  startCycle: number;
  stages: { cycle: number; stage: StageKind }[];
}

export interface PipelineResult {
  rows: PipelineRow[];
  totalCycles: number;
  cpi: number;
  instructionCount: number;
  stallCycles: number;
  flushCycles: number;
  rawHazards: number;
  forwardingEvents: ForwardingPath[];
  hazards: HazardEvent[];
  branchAccuracy: number | null;
  source: 'trace' | 'static';
}

function canonReg(r: string): string {
  const m: Record<string, string> = {
    eax: 'rax', ax: 'rax', al: 'rax', ah: 'rax',
    ebx: 'rbx', bx: 'rbx', bl: 'rbx', bh: 'rbx',
    ecx: 'rcx', cx: 'rcx', cl: 'rcx', ch: 'rcx',
    edx: 'rdx', dx: 'rdx', dl: 'rdx', dh: 'rdx',
    esi: 'rsi', si: 'rsi', sil: 'rsi',
    edi: 'rdi', di: 'rdi', dil: 'rdi',
    ebp: 'rbp', bp: 'rbp', bpl: 'rbp',
    esp: 'rsp', sp: 'rsp', spl: 'rsp',
  };
  const low = r.toLowerCase();
  if (m[low]) return m[low];
  const rMatch = low.match(/^(r(?:[89]|1[0-5]))[dwb]$/);
  if (rMatch) return rMatch[1];
  return low;
}

function analyzeDeps(ins: { mnemonic: string; operandsRaw: string; operands?: AssembledInstruction['operands'] }) {
  const m = ins.mnemonic.toLowerCase();
  const reads = new Set<string>();
  const writes = new Set<string>();
  let isLoad = false;
  const isBranch =
    m === 'jmp' || m === 'call' || m === 'ret' || m === 'loop' ||
    (m.startsWith('j') && m.length >= 2 && m.length <= 4);

  const ops = ins.operands ?? [];
  const addMemReads = (op: AssembledInstruction['operands'][number]) => {
    if (op.base) reads.add(canonReg(op.base));
    if (op.index) reads.add(canonReg(op.index));
  };

  if (ops.length >= 1) {
    const dst = ops[0];
    if (dst.kind === 'mem') addMemReads(dst);
    else if (dst.kind === 'reg' && dst.reg) {
      if (['cmp', 'test', 'push', 'div', 'idiv', 'mul'].includes(m)) {
        reads.add(canonReg(dst.reg));
      } else if (['mov', 'movzx', 'movsx', 'movsxd', 'lea', 'pop', 'movabs'].includes(m)) {
        writes.add(canonReg(dst.reg));
      } else {
        reads.add(canonReg(dst.reg));
        writes.add(canonReg(dst.reg));
      }
    }
  }
  if (ops.length >= 2) {
    const src = ops[1];
    if (src.kind === 'mem') {
      addMemReads(src);
      if (m !== 'lea') isLoad = true;
    } else if (src.kind === 'reg' && src.reg) {
      reads.add(canonReg(src.reg));
    }
  }

  if (m === 'push' || m === 'pop' || m === 'call' || m === 'ret') {
    reads.add('rsp');
    writes.add('rsp');
    if (m === 'pop' || m === 'ret') isLoad = true;
  }
  if (m === 'mul' || m === 'imul' || m === 'div' || m === 'idiv') {
    reads.add('rax');
    writes.add('rax');
    writes.add('rdx');
  }
  if (m === 'syscall') {
    reads.add('rax');
    reads.add('rdi');
    reads.add('rsi');
    reads.add('rdx');
    writes.add('rax');
  }
  if (m === 'loop') {
    reads.add('rcx');
    writes.add('rcx');
  }

  return { reads: [...reads], writes: [...writes], isLoad, isBranch };
}

/**
 * Simulates a classic 5-stage pipeline (IF/ID/EX/MEM/WB) on either the live executed trace
 * (exact branch outcomes) or the static assembled instruction list.
 */
export function simulatePipeline(
  program: CompiledProgram | null,
  liveTrace: TraceEntry[],
  opts: { forwarding: boolean; predictor: BranchPredictorPolicy; maxInstructions?: number },
): PipelineResult {
  const maxInst = opts.maxInstructions ?? 28;
  const byLine = new Map<number, AssembledInstruction>();
  program?.instructions.forEach((ins) => {
    if (!byLine.has(ins.sourceLine)) byLine.set(ins.sourceLine, ins);
  });

  const useTrace = liveTrace.length > 0;
  const stream: {
    line: number;
    mnemonic: string;
    operandsRaw: string;
    operands: AssembledInstruction['operands'];
    branchTaken: boolean;
  }[] = [];

  if (useTrace) {
    const slice = liveTrace.slice(0, maxInst);
    for (let i = 0; i < slice.length; i++) {
      const entry = slice[i];
      const matched =
        program?.instructions.find((ins) => ins.sourceLine === entry.line && ins.mnemonic === entry.mnemonic) ??
        byLine.get(entry.line);
      const nextLine = slice[i + 1]?.line;
      const m = entry.mnemonic.toLowerCase();
      const isCondOrJump = m === 'jmp' || m === 'call' || m === 'ret' || m === 'loop' || (m.startsWith('j') && m.length <= 4);
      const nextIdx = matched && program ? program.instructions.indexOf(matched) + 1 : -1;
      const fallthroughLine = matched && program && nextIdx >= 0 && nextIdx < program.instructions.length
        ? program.instructions[nextIdx].sourceLine
        : undefined;
      const branchTaken = isCondOrJump && nextLine !== undefined && fallthroughLine !== undefined && nextLine !== fallthroughLine;
      stream.push({
        line: entry.line,
        mnemonic: entry.mnemonic,
        operandsRaw: entry.operandsRaw,
        operands: matched?.operands ?? [],
        branchTaken,
      });
    }
  } else if (program) {
    for (const ins of program.instructions.slice(0, maxInst)) {
      stream.push({
        line: ins.sourceLine,
        mnemonic: ins.mnemonic,
        operandsRaw: ins.operandsRaw,
        operands: ins.operands,
        branchTaken: ins.mnemonic.toLowerCase() === 'jmp' || ins.mnemonic.toLowerCase() === 'call',
      });
    }
  }

  const rows: PipelineRow[] = [];
  const forwardingEvents: ForwardingPath[] = [];
  const hazards: HazardEvent[] = [];
  let stallCycles = 0;
  let flushCycles = 0;
  let rawHazards = 0;
  let branchesTotal = 0;
  let branchesCorrect = 0;

  // Branch predictor table keyed by source line
  const pred1Bit = new Map<number, boolean>();
  const pred2Bit = new Map<number, number>(); // 0..3 (>=2 => taken)

  const predict = (line: number): boolean => {
    if (opts.predictor === 'not-taken') return false;
    if (opts.predictor === '1-bit') return pred1Bit.get(line) ?? false;
    return (pred2Bit.get(line) ?? 1) >= 2;
  };
  const updatePredictor = (line: number, taken: boolean) => {
    pred1Bit.set(line, taken);
    const cur = pred2Bit.get(line) ?? 1;
    pred2Bit.set(line, taken ? Math.min(3, cur + 1) : Math.max(0, cur - 1));
  };

  let prevIf = 0;
  let prevId = 0;
  let totalCycles = 0;

  for (let i = 0; i < stream.length; i++) {
    const item = stream[i];
    const dep = analyzeDeps(item);

    let ifCycle = i === 0 ? 1 : prevIf + 1;
    const flushAt: number[] = [];
    // Account for flush bubble from previous mispredicted branch
    if (i > 0 && rows[i - 1].isBranch) {
      const prevRow = rows[i - 1];
      const pred = predict(prevRow.line);
      const mispred = pred !== prevRow.branchTaken;
      branchesTotal++;
      if (!mispred) {
        branchesCorrect++;
      } else {
        // 2-cycle flush penalty (EX resolves branch)
        const exCyc = prevRow.stages.find((s) => s.stage === 'EX')?.cycle ?? prevId + 1;
        flushCycles += 2;
        const targetIf = Math.max(ifCycle, exCyc + 1);
        for (let c = Math.max(1, targetIf - 2); c < targetIf; c++) {
          flushAt.push(c);
        }
        ifCycle = targetIf;
        hazards.push({
          cycle: exCyc,
          instIdx: i,
          producerIdx: i - 1,
          kind: 'branch-flush',
          detail: `Mispredicted ${prevRow.mnemonic} (pred=${pred ? 'T' : 'NT'}, actual=${prevRow.branchTaken ? 'T' : 'NT'}) → 2-cycle flush`,
        });
      }
      updatePredictor(prevRow.line, prevRow.branchTaken);
    }

    let idCycle = Math.max(ifCycle + 1, prevId + 1);
    const stallAt: number[] = [];

    // Check RAW hazards against previous 2 instructions
    for (let lookback = 1; lookback <= 2 && i - lookback >= 0; lookback++) {
      const prod = rows[i - lookback];
      const shared = dep.reads.filter((r) => prod.writes.includes(r));
      if (shared.length === 0) continue;

      const prodEx = prod.stages.find((s) => s.stage === 'EX')?.cycle ?? 0;
      const prodMem = prod.stages.find((s) => s.stage === 'MEM')?.cycle ?? 0;
      const prodWb = prod.stages.find((s) => s.stage === 'WB')?.cycle ?? 0;

      const neededAtEx = idCycle + 1;
      for (const reg of shared) {
        rawHazards++;
        if (opts.forwarding) {
          if (prod.isLoad && neededAtEx <= prodMem) {
            // Load-use hazard: need 1 stall cycle even with forwarding (MEM -> EX)
            const targetId = prodMem;
            while (idCycle < targetId) {
              stallAt.push(idCycle);
              idCycle++;
              stallCycles++;
            }
            const exAfterStall = idCycle + 1;
            forwardingEvents.push({
              fromInst: prod.idx,
              fromCycle: prodMem,
              fromStage: 'MEM',
              toInst: i,
              toCycle: exAfterStall,
              reg,
            });
            hazards.push({
              cycle: idCycle,
              instIdx: i,
              producerIdx: prod.idx,
              kind: 'load-use-stall',
              reg,
              detail: `Load-use RAW on ${reg}: stalled 1 cycle, then MEM→EX forward`,
            });
          } else if (neededAtEx > prodEx && neededAtEx <= prodWb) {
            const fromStage = neededAtEx === prodEx + 1 ? 'EX' : 'MEM';
            const fromCycle = fromStage === 'EX' ? prodEx : prodMem;
            forwardingEvents.push({
              fromInst: prod.idx,
              fromCycle,
              fromStage,
              toInst: i,
              toCycle: neededAtEx,
              reg,
            });
            hazards.push({
              cycle: neededAtEx,
              instIdx: i,
              producerIdx: prod.idx,
              kind: 'raw-forward',
              reg,
              detail: `RAW on ${reg} resolved via ${fromStage}→EX bypass`,
            });
          }
        } else {
          // No forwarding: must wait until producer completes WB
          if (idCycle < prodWb) {
            const added = prodWb - idCycle;
            for (let s = 0; s < added; s++) {
              stallAt.push(idCycle);
              idCycle++;
              stallCycles++;
            }
            hazards.push({
              cycle: idCycle,
              instIdx: i,
              producerIdx: prod.idx,
              kind: 'raw-stall',
              reg,
              detail: `RAW on ${reg} without forwarding: stalled ${added} cycle(s) waiting for WB`,
            });
          }
        }
      }
    }

    const stages: { cycle: number; stage: StageKind }[] = [
      ...flushAt.map((c) => ({ cycle: c, stage: 'FLUSH' as StageKind })),
      { cycle: ifCycle, stage: 'IF' },
      ...stallAt.map((c) => ({ cycle: c, stage: 'STALL' as StageKind })),
      { cycle: idCycle, stage: 'ID' },
      { cycle: idCycle + 1, stage: 'EX' },
      { cycle: idCycle + 2, stage: 'MEM' },
      { cycle: idCycle + 3, stage: 'WB' },
    ];

    rows.push({
      idx: i,
      line: item.line,
      mnemonic: item.mnemonic,
      operandsRaw: item.operandsRaw,
      reads: dep.reads,
      writes: dep.writes,
      isLoad: dep.isLoad,
      isBranch: dep.isBranch,
      branchTaken: item.branchTaken,
      startCycle: ifCycle,
      stages,
    });

    prevIf = ifCycle;
    prevId = idCycle;
    totalCycles = Math.max(totalCycles, idCycle + 3);
  }

  return {
    rows,
    totalCycles,
    cpi: rows.length > 0 ? Number((totalCycles / rows.length).toFixed(2)) : 0,
    instructionCount: rows.length,
    stallCycles,
    flushCycles,
    rawHazards,
    forwardingEvents,
    hazards,
    branchAccuracy: branchesTotal > 0 ? Math.round((branchesCorrect / branchesTotal) * 100) : null,
    source: useTrace ? 'trace' : 'static',
  };
}
