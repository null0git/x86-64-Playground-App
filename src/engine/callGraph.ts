import { AssembledInstruction, CompiledProgram } from './types';

export interface CallGraphNode {
  id: string;
  name: string;
  address: bigint;
  line: number;
  endLine: number;
  instrCount: number;
  codeBytes: number;
  isEntry: boolean;
  isGlobal: boolean;
  isLeaf: boolean;
  isRoot: boolean;
  isRecursive: boolean;
  isUnreachable: boolean;
  isSynthetic?: boolean;
  inDegree: number;
  outDegree: number;
  rank: number;
  sccId: number;
  sourceFile?: string;
}

export interface CallGraphEdge {
  from: string;
  to: string;
  kind: 'direct' | 'tail' | 'indirect';
  count: number;
  lines: number[];
  isRecursiveEdge: boolean;
}

export interface CallGraphResult {
  nodes: CallGraphNode[];
  edges: CallGraphEdge[];
  cycles: string[][];
  maxDepth: number;
  totalCalls: number;
  indirectCalls: number;
  unreachableCount: number;
  activeNodeId: string | null;
  entryNodeId: string | null;
}

function isTopLevelLabel(name: string): boolean {
  if (!name) return false;
  if (name.startsWith('.') || name.startsWith('..@')) return false;
  if (name.includes('.')) return false;
  return true;
}

function isTerminator(ins: AssembledInstruction): boolean {
  const m = ins.mnemonic.toLowerCase();
  if (m === 'ret' || m === 'hlt' || m === 'jmp') return true;
  if (m === 'syscall' || m === 'int') return false; // syscalls usually fall through
  return false;
}

export function buildCallGraph(
  program: CompiledProgram | null,
  currentLine: number | null = null,
): CallGraphResult {
  const empty: CallGraphResult = {
    nodes: [],
    edges: [],
    cycles: [],
    maxDepth: 0,
    totalCalls: 0,
    indirectCalls: 0,
    unreachableCount: 0,
    activeNodeId: null,
    entryNodeId: null,
  };
  if (!program || program.instructions.length === 0) return empty;

  const instrs = program.instructions;
  const globalSet = new Set(program.linker?.globals ?? []);
  const symMeta = new Map((program.linker?.symbolTable ?? []).map((s) => [s.name, s]));

  // Find direct call targets so every called label becomes a node
  const calledTargets = new Set<string>();
  for (const ins of instrs) {
    if (ins.mnemonic.toLowerCase() === 'call') {
      const op = ins.operands[0];
      if (op?.kind === 'label' && op.label) {
        calledTargets.add(op.label);
      }
    }
  }

  // Map every top-level symbol address back to its label name(s), since standalone label lines
  // live in program.symbols rather than ins.label on the following instruction.
  const addrToLabels = new Map<bigint, string[]>();
  for (const [name, addr] of program.symbols.entries()) {
    if (!isTopLevelLabel(name)) continue;
    const list = addrToLabels.get(addr) ?? [];
    if (!list.includes(name)) list.push(name);
    addrToLabels.set(addr, list);
  }
  for (const ins of instrs) {
    if (ins.label && isTopLevelLabel(ins.label)) {
      const list = addrToLabels.get(ins.address) ?? [];
      if (!list.includes(ins.label)) list.push(ins.label);
      addrToLabels.set(ins.address, list);
    }
  }

  // Determine entry label name
  let entryName: string | null = null;
  const entryLabels = addrToLabels.get(program.entryPoint);
  if (entryLabels && entryLabels.length > 0) {
    entryName = program.linker?.entrySymbol && entryLabels.includes(program.linker.entrySymbol)
      ? program.linker.entrySymbol
      : entryLabels[0];
  } else {
    const firstAddrLabels = addrToLabels.get(instrs[0].address);
    entryName = firstAddrLabels?.[0] ?? '<entry>';
  }

  // Identify function start instruction indices
  const fnStarts: { idx: number; name: string; addr: bigint; line: number }[] = [];
  const seenNames = new Set<string>();

  for (let i = 0; i < instrs.length; i++) {
    const ins = instrs[i];
    const labelsHere = addrToLabels.get(ins.address) ?? [];
    if (labelsHere.length === 0) continue;

    for (const lbl of labelsHere) {
      const prevTerminated = i === 0 || isTerminator(instrs[i - 1]);
      const hasPrologue = ins.mnemonic.toLowerCase() === 'push' && ins.operands[0]?.reg?.toLowerCase() === 'rbp';
      const isImportant =
        lbl === entryName ||
        globalSet.has(lbl) ||
        calledTargets.has(lbl) ||
        ins.address === program.entryPoint ||
        hasPrologue ||
        prevTerminated;

      if (isImportant && !seenNames.has(lbl)) {
        seenNames.add(lbl);
        fnStarts.push({ idx: i, name: lbl, addr: ins.address, line: ins.sourceLine });
        break; // one canonical function name per entry address
      }
    }
  }

  if (fnStarts.length === 0) {
    fnStarts.push({
      idx: 0,
      name: entryName,
      addr: instrs[0].address,
      line: instrs[0].sourceLine,
    });
  } else if (fnStarts[0].idx > 0 && !seenNames.has(entryName)) {
    fnStarts.unshift({
      idx: 0,
      name: entryName,
      addr: instrs[0].address,
      line: instrs[0].sourceLine,
    });
  }

  const nodeMap = new Map<string, CallGraphNode>();
  const ownerOfInstr: string[] = new Array(instrs.length).fill(fnStarts[0].name);
  let activeNodeId: string | null = null;

  for (let f = 0; f < fnStarts.length; f++) {
    const start = fnStarts[f];
    const endIdx = f + 1 < fnStarts.length ? fnStarts[f + 1].idx : instrs.length;
    let codeBytes = 0;
    let endLine = start.line;
    for (let j = start.idx; j < endIdx; j++) {
      ownerOfInstr[j] = start.name;
      codeBytes += instrs[j].bytes.length;
      if (instrs[j].sourceLine > endLine) endLine = instrs[j].sourceLine;
      if (currentLine !== null && instrs[j].sourceLine === currentLine) {
        activeNodeId = start.name;
      }
    }
    const meta = symMeta.get(start.name);
    nodeMap.set(start.name, {
      id: start.name,
      name: start.name,
      address: start.addr,
      line: start.line,
      endLine,
      instrCount: Math.max(0, endIdx - start.idx),
      codeBytes,
      isEntry: start.addr === program.entryPoint || start.name === entryName,
      isGlobal: globalSet.has(start.name),
      isLeaf: true,
      isRoot: true,
      isRecursive: false,
      isUnreachable: false,
      inDegree: 0,
      outDegree: 0,
      rank: 0,
      sccId: -1,
      sourceFile: meta?.sourceFile,
    });
  }

  // Collect edges (direct calls, tail calls, indirect calls)
  const edgeMap = new Map<string, CallGraphEdge>();
  let totalCalls = 0;
  let indirectCalls = 0;
  const INDIRECT_ID = '<indirect>';

  const addEdge = (from: string, to: string, kind: CallGraphEdge['kind'], line: number) => {
    const key = `${from}::${to}::${kind}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.count++;
      if (!existing.lines.includes(line)) existing.lines.push(line);
    } else {
      edgeMap.set(key, { from, to, kind, count: 1, lines: [line], isRecursiveEdge: false });
    }
  };

  for (let i = 0; i < instrs.length; i++) {
    const ins = instrs[i];
    const m = ins.mnemonic.toLowerCase();
    const caller = ownerOfInstr[i];
    if (m === 'call') {
      totalCalls++;
      const op = ins.operands[0];
      if (op?.kind === 'label' && op.label) {
        const target = op.label;
        if (!nodeMap.has(target)) {
          const symAddr = program.symbols.get(target) ?? 0n;
          nodeMap.set(target, {
            id: target,
            name: target,
            address: symAddr,
            line: symMeta.get(target)?.sourceLine ?? 1,
            endLine: symMeta.get(target)?.sourceLine ?? 1,
            instrCount: 0,
            codeBytes: 0,
            isEntry: false,
            isGlobal: false,
            isLeaf: true,
            isRoot: false,
            isRecursive: false,
            isUnreachable: false,
            isSynthetic: true,
            inDegree: 0,
            outDegree: 0,
            rank: 0,
            sccId: -1,
          });
        }
        addEdge(caller, target, 'direct', ins.sourceLine);
      } else {
        indirectCalls++;
        if (!nodeMap.has(INDIRECT_ID)) {
          nodeMap.set(INDIRECT_ID, {
            id: INDIRECT_ID,
            name: '<indirect>',
            address: 0n,
            line: ins.sourceLine,
            endLine: ins.sourceLine,
            instrCount: 0,
            codeBytes: 0,
            isEntry: false,
            isGlobal: false,
            isLeaf: true,
            isRoot: false,
            isRecursive: false,
            isUnreachable: false,
            isSynthetic: true,
            inDegree: 0,
            outDegree: 0,
            rank: 0,
            sccId: -1,
          });
        }
        addEdge(caller, INDIRECT_ID, 'indirect', ins.sourceLine);
      }
    } else if (m === 'jmp') {
      const op = ins.operands[0];
      if (op?.kind === 'label' && op.label && op.label !== caller && nodeMap.has(op.label)) {
        // Inter-procedural tail jump into another function
        addEdge(caller, op.label, 'tail', ins.sourceLine);
      }
    }
  }

  const edges = Array.from(edgeMap.values());
  const adj = new Map<string, string[]>();
  for (const id of nodeMap.keys()) adj.set(id, []);
  for (const e of edges) {
    adj.get(e.from)?.push(e.to);
    const fromN = nodeMap.get(e.from);
    const toN = nodeMap.get(e.to);
    if (fromN) fromN.outDegree++;
    if (toN) toN.inDegree++;
  }

  for (const n of nodeMap.values()) {
    n.isLeaf = n.outDegree === 0;
    n.isRoot = n.inDegree === 0;
  }

  // Tarjan's SCC for direct & mutual recursion detection
  let nextIndex = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];
  let sccCounter = 0;

  const strongConnect = (v: string) => {
    indices.set(v, nextIndex);
    lowlink.set(v, nextIndex);
    nextIndex++;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      let w = '';
      do {
        w = stack.pop()!;
        onStack.delete(w);
        const node = nodeMap.get(w);
        if (node) node.sccId = sccCounter;
        comp.push(w);
      } while (w !== v);
      sccCounter++;

      const hasSelfLoop = comp.length === 1 && (adj.get(comp[0]) ?? []).includes(comp[0]);
      if (comp.length > 1 || hasSelfLoop) {
        cycles.push(comp);
        for (const id of comp) {
          const n = nodeMap.get(id);
          if (n) n.isRecursive = true;
        }
      }
    }
  };

  for (const id of nodeMap.keys()) {
    if (!indices.has(id)) strongConnect(id);
  }

  // Mark edges participating in cycles
  for (const e of edges) {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (e.from === e.to || (a && b && a.sccId === b.sccId && a.isRecursive)) {
      e.isRecursiveEdge = true;
    }
  }

  // Reachability + BFS layering from entry node
  const entryNode =
    Array.from(nodeMap.values()).find((n) => n.isEntry) ??
    nodeMap.get(fnStarts[0].name) ??
    null;

  const reachable = new Set<string>();
  const rankMap = new Map<string, number>();
  if (entryNode) {
    const q: string[] = [entryNode.id];
    reachable.add(entryNode.id);
    rankMap.set(entryNode.id, 0);
    while (q.length > 0) {
      const cur = q.shift()!;
      const curRank = rankMap.get(cur) ?? 0;
      for (const nxt of adj.get(cur) ?? []) {
        if (!reachable.has(nxt)) {
          reachable.add(nxt);
          rankMap.set(nxt, curRank + 1);
          q.push(nxt);
        }
      }
    }
  }

  // Compute max acyclic call depth via DFS with active-stack cycle cut
  let maxDepth = 0;
  const dfsDepth = (id: string, depth: number, visiting: Set<string>) => {
    if (depth > maxDepth) maxDepth = depth;
    if (depth >= 24) return;
    visiting.add(id);
    for (const nxt of adj.get(id) ?? []) {
      if (visiting.has(nxt)) continue;
      dfsDepth(nxt, depth + 1, visiting);
    }
    visiting.delete(id);
  };
  if (entryNode) {
    dfsDepth(entryNode.id, 1, new Set());
  }

  let unreachableCount = 0;
  const fallbackRank = (rankMap.size > 0 ? Math.max(...rankMap.values()) : 0) + 1;
  for (const n of nodeMap.values()) {
    if (rankMap.has(n.id)) {
      n.rank = rankMap.get(n.id)!;
    } else {
      n.isUnreachable = !n.isSynthetic;
      if (n.isUnreachable) unreachableCount++;
      n.rank = fallbackRank;
    }
  }

  const nodes = Array.from(nodeMap.values()).sort((a, b) => a.rank - b.rank || (a.address < b.address ? -1 : 1));

  return {
    nodes,
    edges,
    cycles,
    maxDepth,
    totalCalls,
    indirectCalls,
    unreachableCount,
    activeNodeId,
    entryNodeId: entryNode?.id ?? null,
  };
}
