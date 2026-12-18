import { AssembledInstruction, BranchStat, CompiledProgram } from './types';

export interface CfgBlock {
  id: number;
  label: string;
  startAddr: bigint;
  endAddr: bigint;
  startLine: number;
  instructions: AssembledInstruction[];
  executed: boolean;
  edges: {
    targetId: number;
    kind: 'unconditional' | 'taken' | 'fallthrough';
    count: number;
  }[];
  x: number;
  y: number;
  width: number;
  height: number;
}

const COND_JUMP_RE = /^j(?!mp$)[a-z]+$/;

function resolveBranchTarget(
  ins: AssembledInstruction,
  symbols: Map<string, bigint>,
): bigint | null {
  const op = ins.operands[0];
  if (!op) return null;
  if (op.kind === 'label' && op.label && symbols.has(op.label)) {
    return symbols.get(op.label)!;
  }
  if (op.kind === 'imm' && op.imm !== undefined) {
    return op.imm;
  }
  return null;
}

/**
 * Builds a lightweight basic-block Control-Flow Graph from a compiled program
 * and live branch execution statistics.
 */
export function buildCfg(
  program: CompiledProgram,
  coveredLines: Set<number>,
  branchStats: BranchStat[],
): CfgBlock[] {
  const instrs = program.instructions;
  if (instrs.length === 0) return [];

  const leaders = new Set<bigint>();
  leaders.add(instrs[0].address);
  leaders.add(program.entryPoint);

  const addrToIdx = new Map<bigint, number>();
  instrs.forEach((ins, idx) => addrToIdx.set(ins.address, idx));

  const statByAddr = new Map<string, BranchStat>();
  for (const st of branchStats) statByAddr.set(st.address.toString(16), st);

  for (let i = 0; i < instrs.length; i++) {
    const ins = instrs[i];
    const m = ins.mnemonic;
    const isJmp = m === 'jmp';
    const isCond = COND_JUMP_RE.test(m) || m === 'loop';
    const isRet = m === 'ret' || m === 'hlt';
    if (isJmp || isCond || isRet) {
      if (isJmp || isCond) {
        const tgt = resolveBranchTarget(ins, program.symbols);
        if (tgt !== null && addrToIdx.has(tgt)) leaders.add(tgt);
      }
      if (i + 1 < instrs.length) {
        leaders.add(instrs[i + 1].address);
      }
    }
    if (ins.label) {
      leaders.add(ins.address);
    }
  }

  // Partition into blocks
  const blocks: CfgBlock[] = [];
  const addrToBlock = new Map<bigint, number>();

  let cur: AssembledInstruction[] = [];
  const flush = () => {
    if (cur.length === 0) return;
    const id = blocks.length;
    const first = cur[0];
    const last = cur[cur.length - 1];
    const executed = cur.some((ins) => coveredLines.has(ins.sourceLine));
    addrToBlock.set(first.address, id);
    blocks.push({
      id,
      label: first.label || `BB_${id}`,
      startAddr: first.address,
      endAddr: last.address,
      startLine: first.sourceLine,
      instructions: cur,
      executed,
      edges: [],
      x: 0,
      y: 0,
      width: 224,
      height: 28 + Math.min(cur.length, 6) * 14 + (cur.length > 6 ? 12 : 0),
    });
    cur = [];
  };

  for (let i = 0; i < instrs.length; i++) {
    const ins = instrs[i];
    if (cur.length > 0 && leaders.has(ins.address)) flush();
    cur.push(ins);
  }
  flush();

  // Compute edges
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const last = b.instructions[b.instructions.length - 1];
    const m = last.mnemonic;
    const st = statByAddr.get(last.address.toString(16));

    if (m === 'ret' || m === 'hlt') continue;
    if (m === 'jmp') {
      const tgt = resolveBranchTarget(last, program.symbols);
      if (tgt !== null && addrToBlock.has(tgt)) {
        b.edges.push({
          targetId: addrToBlock.get(tgt)!,
          kind: 'unconditional',
          count: st?.taken ?? 0,
        });
      }
      continue;
    }
    if (COND_JUMP_RE.test(m) || m === 'loop') {
      const tgt = resolveBranchTarget(last, program.symbols);
      if (tgt !== null && addrToBlock.has(tgt)) {
        b.edges.push({
          targetId: addrToBlock.get(tgt)!,
          kind: 'taken',
          count: st?.taken ?? 0,
        });
      }
      if (i + 1 < blocks.length) {
        b.edges.push({
          targetId: i + 1,
          kind: 'fallthrough',
          count: st?.notTaken ?? 0,
        });
      }
      continue;
    }
    if (i + 1 < blocks.length) {
      b.edges.push({ targetId: i + 1, kind: 'fallthrough', count: 0 });
    }
  }

  // Simple layered BFS layout
  const levels = new Map<number, number>();
  const queue: number[] = [0];
  levels.set(0, 0);
  while (queue.length > 0) {
    const id = queue.shift()!;
    const lv = levels.get(id)!;
    for (const edge of blocks[id].edges) {
      if (!levels.has(edge.targetId)) {
        levels.set(edge.targetId, lv + 1);
        queue.push(edge.targetId);
      }
    }
  }
  // Place unreachable blocks at the bottom
  let maxLv = 0;
  levels.forEach((lv) => {
    if (lv > maxLv) maxLv = lv;
  });
  for (const b of blocks) {
    if (!levels.has(b.id)) levels.set(b.id, ++maxLv);
  }

  const byLevel = new Map<number, CfgBlock[]>();
  for (const b of blocks) {
    const lv = levels.get(b.id)!;
    const arr = byLevel.get(lv) ?? [];
    arr.push(b);
    byLevel.set(lv, arr);
  }

  let curY = 18;
  const sortedLevels = Array.from(byLevel.keys()).sort((a, b) => a - b);
  for (const lv of sortedLevels) {
    const row = byLevel.get(lv)!;
    const totalW = row.length * 224 + (row.length - 1) * 32;
    let curX = Math.max(18, (Math.max(totalW + 36, 520) - totalW) / 2);
    let maxH = 0;
    for (const b of row) {
      b.x = curX;
      b.y = curY;
      curX += b.width + 32;
      if (b.height > maxH) maxH = b.height;
    }
    curY += maxH + 34;
  }

  return blocks;
}
