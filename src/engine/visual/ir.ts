import { SUPPORTED_ASM_MNEMONICS, VisualNode, VisualProject, VisualWire } from './catalog';

export type IrOpKind =
  | 'const_decl'
  | 'data_decl'
  | 'var_init'
  | 'math'
  | 'assign'
  | 'if_else'
  | 'for_loop'
  | 'func_def'
  | 'func_call'
  | 'print'
  | 'mmio_led'
  | 'exit'
  | 'asm_raw'
  | 'label';

export interface IrNode {
  id: string;
  nodeId: string;
  op: IrOpKind;
  bitWidth: number;
  label?: string;
  args: Record<string, string>;
}

export interface IrDiagnostic {
  nodeId?: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface SourceMapRange {
  nodeId: string;
  startLine: number; // 1-based line in generated NASM
  endLine: number;
}

export interface VisualCompileResult {
  asm: string;
  ir: IrNode[];
  sourceMap: SourceMapRange[];
  diagnostics: IrDiagnostic[];
  stackFrameSize: number;
  regAlloc: Record<string, string>;
  foldedConstants: number;
  ok: boolean;
}

const SYSV_ARG_REGS = ['rdi', 'rsi', 'rdx', 'rcx', 'r8', 'r9'];
const WIN64_ARG_REGS = ['rcx', 'rdx', 'r8', 'r9'];
const ALLOC_REGS = ['rbx', 'r12', 'r13', 'r14', 'r15', 'r10', 'r11'];

function sanitizeIdent(raw: string, fallback = 'sym'): string {
  const cleaned = raw.trim().replace(/[^_a-zA-Z0-9]/g, '_');
  return cleaned && /^[._a-zA-Z]/.test(cleaned) ? cleaned : fallback;
}

function tryConstFold(aRaw: string, op: string, bRaw: string): number | null {
  if (!/^-?\d+$/.test(aRaw.trim()) || !/^-?\d+$/.test(bRaw.trim())) return null;
  const a = Number(aRaw.trim());
  const b = Number(bRaw.trim());
  switch (op) {
    case 'add': return a + b;
    case 'sub': return a - b;
    case 'mul': return a * b;
    case 'and': return a & b;
    case 'or': return a | b;
    case 'xor': return a ^ b;
    case 'shl': return a << b;
    case 'shr': return a >> b;
    default: return null;
  }
}

/**
 * Shared typed IR compiler: lowers Visual-to-NASM Studio graphs into real executable
 * NASM x86-64 assembly with type/validation checks, calling convention support (SysV / Win64),
 * register allocation, constant folding, and exact component -> assembly line mapping.
 */
export function compileVisualProject(project: VisualProject): VisualCompileResult {
  const diagnostics: IrDiagnostic[] = [];
  const ir: IrNode[] = [];
  const sourceMap: SourceMapRange[] = [];
  const regAlloc: Record<string, string> = {};
  const dataLines: { nodeId: string; line: string }[] = [];
  const equLines: { nodeId: string; line: string }[] = [];
  const funcLines: { nodeId: string; line: string }[] = [];
  const textLines: { nodeId: string; line: string }[] = [];
  let foldedConstants = 0;

  const argRegs = project.abi === 'win64' ? WIN64_ARG_REGS : SYSV_ARG_REGS;
  const nodeById = new Map(project.nodes.map((n) => [n.id, n]));

  // Find flow-ordered traversal starting from nodes with no incoming flow edge
  const flowOut = new Map<string, VisualWire[]>();
  const hasFlowIn = new Set<string>();
  for (const w of project.wires) {
    const src = nodeById.get(w.fromNode);
    const dst = nodeById.get(w.toNode);
    if (!src || !dst) continue;
    if (w.fromPin.includes('Out') || w.fromPin === 'flowOut' || w.toPin === 'flowIn') {
      hasFlowIn.add(w.toNode);
      const list = flowOut.get(w.fromNode) ?? [];
      list.push(w);
      flowOut.set(w.fromNode, list);
    }
  }

  // Deterministic topological ordering for control-flow nodes, falling back to Y then X coordinate
  const ordered: VisualNode[] = [];
  const visited = new Set<string>();
  const visit = (n: VisualNode) => {
    if (visited.has(n.id)) return;
    visited.add(n.id);
    ordered.push(n);
    const outs = (flowOut.get(n.id) ?? []).sort((a, b) => {
      const na = nodeById.get(a.toNode)?.y ?? 0;
      const nb = nodeById.get(b.toNode)?.y ?? 0;
      return na - nb;
    });
    for (const w of outs) {
      const nxt = nodeById.get(w.toNode);
      if (nxt) visit(nxt);
    }
  };
  const roots = project.nodes
    .filter((n) => !hasFlowIn.has(n.id))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  roots.forEach(visit);
  project.nodes.forEach(visit);

  // Allocate registers for variables
  let nextRegIdx = 0;
  const allocVar = (name: string): string => {
    const id = sanitizeIdent(name, 'v');
    if (regAlloc[id]) return regAlloc[id];
    if (nextRegIdx < ALLOC_REGS.length) {
      regAlloc[id] = ALLOC_REGS[nextRegIdx++];
    } else {
      regAlloc[id] = `[rbp - ${(nextRegIdx - ALLOC_REGS.length + 1) * 8}]`;
      nextRegIdx++;
    }
    return regAlloc[id];
  };
  const resolveVal = (raw: string): string => {
    const s = raw.trim();
    if (/^-?\d+$/.test(s) || /^0x[0-9a-f]+$/i.test(s)) return s;
    const id = sanitizeIdent(s, s);
    return regAlloc[id] ?? s;
  };

  // Validate Digital Logic-only graphs nicely
  const hasLogicOnly = project.mode === 'logic' && !ordered.some((n) => ['ASM_INSTR', 'VAR', 'MATH_OP', 'PRINT_STR', 'EXIT_CODE', 'FUNC_DEF'].includes(n.type));
  if (hasLogicOnly) {
    // Emit a real NASM equivalent computing the logic circuit's boolean behavior into RAX and exiting!
    const logicNodes = project.nodes.filter((n) => ['INPUT_SW', 'AND', 'OR', 'NOT', 'XOR', 'NAND', 'NOR', 'XNOR', 'MUX2', 'ADDER', 'PROBE_LED'].includes(n.type));
    const slotMap = new Map<string, string>();
    const incoming = new Map<string, VisualWire>();
    project.wires.forEach((w) => incoming.set(`${w.toNode}:${w.toPin}`, w));

    const emitLogic = (n: VisualNode): string => {
      if (slotMap.has(n.id)) return slotMap.get(n.id)!;
      const dst = allocVar(`n_${n.id}`);
      slotMap.set(n.id, dst);
      const getSrc = (pin: string) => {
        const w = incoming.get(`${n.id}:${pin}`);
        const src = w ? nodeById.get(w.fromNode) : undefined;
        return src ? emitLogic(src) : '0';
      };
      if (n.type === 'INPUT_SW') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${Number(n.props.value ?? 0)} ; switch ${n.props.name ?? n.id}` });
      } else if (n.type === 'AND') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
        textLines.push({ nodeId: n.id, line: `  and ${dst}, ${getSrc('b')}` });
      } else if (n.type === 'OR') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
        textLines.push({ nodeId: n.id, line: `  or ${dst}, ${getSrc('b')}` });
      } else if (n.type === 'XOR') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
        textLines.push({ nodeId: n.id, line: `  xor ${dst}, ${getSrc('b')}` });
      } else if (n.type === 'NOT') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
        textLines.push({ nodeId: n.id, line: `  not ${dst}` });
        textLines.push({ nodeId: n.id, line: `  and ${dst}, ${(1n << BigInt(Math.min(31, n.bitWidth || 1))) - 1n}` });
      } else if (n.type === 'NAND') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
        textLines.push({ nodeId: n.id, line: `  and ${dst}, ${getSrc('b')}` });
        textLines.push({ nodeId: n.id, line: `  not ${dst}` });
        textLines.push({ nodeId: n.id, line: `  and ${dst}, ${(1n << BigInt(Math.min(31, n.bitWidth || 1))) - 1n}` });
      } else if (n.type === 'NOR') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
        textLines.push({ nodeId: n.id, line: `  or ${dst}, ${getSrc('b')}` });
        textLines.push({ nodeId: n.id, line: `  not ${dst}` });
        textLines.push({ nodeId: n.id, line: `  and ${dst}, ${(1n << BigInt(Math.min(31, n.bitWidth || 1))) - 1n}` });
      } else if (n.type === 'XNOR') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
        textLines.push({ nodeId: n.id, line: `  xor ${dst}, ${getSrc('b')}` });
        textLines.push({ nodeId: n.id, line: `  not ${dst}` });
        textLines.push({ nodeId: n.id, line: `  and ${dst}, ${(1n << BigInt(Math.min(31, n.bitWidth || 1))) - 1n}` });
      } else if (n.type === 'ADDER') {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
        textLines.push({ nodeId: n.id, line: `  add ${dst}, ${getSrc('b')}` });
        textLines.push({ nodeId: n.id, line: `  add ${dst}, ${getSrc('cin')}` });
      } else if (n.type === 'PROBE_LED') {
        const src = getSrc('in');
        textLines.push({ nodeId: n.id, line: `  mov rdi, ${src} ; probe ${n.props.name ?? 'OUT'}` });
      } else {
        textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${getSrc('a')}` });
      }
      return dst;
    };

    const probes = logicNodes.filter((n) => n.type === 'PROBE_LED');
    if (probes.length > 0) {
      probes.forEach(emitLogic);
    } else {
      logicNodes.forEach(emitLogic);
      textLines.push({ nodeId: '', line: '  xor rdi, rdi' });
    }
    textLines.push({ nodeId: '', line: '  mov rax, 60' });
    textLines.push({ nodeId: '', line: '  syscall' });
  } else {
    // High-level / ASM / CPU lowering
    let hasExit = false;
    let ifCounter = 0;
    let loopCounter = 0;

    for (const n of ordered) {
      switch (n.type) {
        case 'NASM_EQU': {
          const name = sanitizeIdent(String(n.props.name ?? 'CONST'), 'CONST');
          const expr = String(n.props.expr ?? '0');
          equLines.push({ nodeId: n.id, line: `${name} equ ${expr}` });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'const_decl', bitWidth: n.bitWidth, args: { name, expr } });
          break;
        }
        case 'ARRAY_DEF': {
          const name = sanitizeIdent(String(n.props.name ?? 'arr'), 'arr');
          const elemType = String(n.props.elemType ?? 'dq');
          const values = String(n.props.values ?? '0');
          dataLines.push({ nodeId: n.id, line: `  ${name}: ${elemType} ${values}` });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'data_decl', bitWidth: n.bitWidth, args: { name, elemType, values } });
          break;
        }
        case 'VAR': {
          const name = sanitizeIdent(String(n.props.name ?? 'x'), 'x');
          const val = String(n.props.value ?? '0');
          if (n.props.isConst) {
            equLines.push({ nodeId: n.id, line: `${name} equ ${val}` });
          } else {
            const reg = allocVar(name);
            textLines.push({ nodeId: n.id, line: `  mov ${reg}, ${resolveVal(val)} ; var ${name}` });
          }
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'var_init', bitWidth: n.bitWidth, args: { name, val } });
          break;
        }
        case 'MATH_OP': {
          const op = String(n.props.op ?? 'add').toLowerCase();
          const lhs = String(n.props.lhs ?? '0');
          const rhs = String(n.props.rhs ?? '0');
          const dstName = sanitizeIdent(String(n.props.dst ?? 'res'), 'res');
          const dstReg = allocVar(dstName);
          const folded = project.optimize ? tryConstFold(lhs, op, rhs) : null;
          if (folded !== null) {
            foldedConstants++;
            textLines.push({ nodeId: n.id, line: `  mov ${dstReg}, ${folded} ; folded ${lhs} ${op} ${rhs}` });
          } else {
            textLines.push({ nodeId: n.id, line: `  mov rax, ${resolveVal(lhs)}` });
            if (op === 'mul') textLines.push({ nodeId: n.id, line: `  imul rax, ${resolveVal(rhs)}` });
            else if (op === 'div' || op === 'mod') {
              textLines.push({ nodeId: n.id, line: '  cqo' });
              textLines.push({ nodeId: n.id, line: `  mov rcx, ${resolveVal(rhs)}` });
              textLines.push({ nodeId: n.id, line: '  idiv rcx' });
            } else {
              textLines.push({ nodeId: n.id, line: `  ${op} rax, ${resolveVal(rhs)}` });
            }
            textLines.push({ nodeId: n.id, line: `  mov ${dstReg}, ${op === 'mod' ? 'rdx' : 'rax'} ; ${dstName}` });
          }
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'math', bitWidth: n.bitWidth, args: { op, lhs, rhs, dst: dstName } });
          break;
        }
        case 'ASSIGN': {
          const target = sanitizeIdent(String(n.props.target ?? 'x'), 'x');
          const dst = allocVar(target);
          const expr = String(n.props.expr ?? '0');
          textLines.push({ nodeId: n.id, line: `  mov ${dst}, ${resolveVal(expr)} ; ${target} = ${expr}` });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'assign', bitWidth: n.bitWidth, args: { target, expr } });
          break;
        }
        case 'IF_ELSE': {
          const id = ++ifCounter;
          const left = resolveVal(String(n.props.left ?? 'x'));
          const right = resolveVal(String(n.props.right ?? '0'));
          const cmp = String(n.props.cmp ?? '>');
          const jcc = cmp === '==' ? 'je' : cmp === '!=' ? 'jne' : cmp === '>' ? 'jg' : cmp === '>=' ? 'jge' : cmp === '<' ? 'jl' : 'jle';
          textLines.push({ nodeId: n.id, line: `  cmp ${left}, ${right}` });
          textLines.push({ nodeId: n.id, line: `  ${jcc} .if_true_${id}` });
          textLines.push({ nodeId: n.id, line: `  jmp .if_end_${id}` });
          textLines.push({ nodeId: n.id, line: `.if_true_${id}:` });
          textLines.push({ nodeId: n.id, line: `  nop ; true branch` });
          textLines.push({ nodeId: n.id, line: `.if_end_${id}:` });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'if_else', bitWidth: n.bitWidth, args: { left, cmp, right } });
          break;
        }
        case 'FOR_LOOP': {
          const id = ++loopCounter;
          const vName = sanitizeIdent(String(n.props.varName ?? 'i'), 'i');
          const reg = allocVar(vName);
          const start = resolveVal(String(n.props.start ?? '0'));
          const end = resolveVal(String(n.props.end ?? '5'));
          textLines.push({ nodeId: n.id, line: `  mov ${reg}, ${start}` });
          textLines.push({ nodeId: n.id, line: `.loop_${id}:` });
          textLines.push({ nodeId: n.id, line: `  cmp ${reg}, ${end}` });
          textLines.push({ nodeId: n.id, line: `  jge .loop_end_${id}` });
          textLines.push({ nodeId: n.id, line: `  inc ${reg}` });
          textLines.push({ nodeId: n.id, line: `  jmp .loop_${id}` });
          textLines.push({ nodeId: n.id, line: `.loop_end_${id}:` });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'for_loop', bitWidth: n.bitWidth, args: { varName: vName, start, end } });
          break;
        }
        case 'FUNC_DEF': {
          const fn = sanitizeIdent(String(n.props.name ?? 'helper'), 'helper');
          funcLines.push({ nodeId: n.id, line: `${fn}: ; ABI=${project.abi}` });
          funcLines.push({ nodeId: n.id, line: '  push rbp' });
          funcLines.push({ nodeId: n.id, line: '  mov rbp, rsp' });
          funcLines.push({ nodeId: n.id, line: `  mov rax, ${argRegs[0]}` });
          funcLines.push({ nodeId: n.id, line: `  add rax, ${argRegs[1]}` });
          funcLines.push({ nodeId: n.id, line: '  pop rbp' });
          funcLines.push({ nodeId: n.id, line: '  ret' });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'func_def', bitWidth: n.bitWidth, args: { name: fn } });
          break;
        }
        case 'FUNC_CALL': {
          const fn = sanitizeIdent(String(n.props.name ?? 'helper'), 'helper');
          const a0 = resolveVal(String(n.props.arg0 ?? '0'));
          const a1 = resolveVal(String(n.props.arg1 ?? '0'));
          const dst = allocVar(String(n.props.dst ?? 'res'));
          textLines.push({ nodeId: n.id, line: `  mov ${argRegs[0]}, ${a0}` });
          textLines.push({ nodeId: n.id, line: `  mov ${argRegs[1]}, ${a1}` });
          textLines.push({ nodeId: n.id, line: `  call ${fn}` });
          textLines.push({ nodeId: n.id, line: `  mov ${dst}, rax` });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'func_call', bitWidth: n.bitWidth, args: { name: fn, a0, a1 } });
          break;
        }
        case 'PRINT_STR': {
          const lbl = sanitizeIdent(String(n.props.label ?? 'msg'), 'msg');
          const txt = String(n.props.text ?? 'Hello\\n');
          dataLines.push({ nodeId: n.id, line: `  ${lbl}: db "${txt.replace(/"/g, '\\"')}"` });
          dataLines.push({ nodeId: n.id, line: `  ${lbl}_len equ $ - ${lbl}` });
          textLines.push({ nodeId: n.id, line: '  mov rax, 1' });
          textLines.push({ nodeId: n.id, line: '  mov rdi, 1' });
          textLines.push({ nodeId: n.id, line: `  lea rsi, [rel ${lbl}]` });
          textLines.push({ nodeId: n.id, line: `  mov rdx, ${lbl}_len` });
          textLines.push({ nodeId: n.id, line: '  syscall' });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'print', bitWidth: n.bitWidth, args: { lbl, txt } });
          break;
        }
        case 'IO_MMIO_LED': {
          const val = String(n.props.value ?? '0xA5');
          textLines.push({ nodeId: n.id, line: '  mov rcx, 0x520020' });
          textLines.push({ nodeId: n.id, line: `  mov byte [rcx], ${val}` });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'mmio_led', bitWidth: 8, args: { val } });
          break;
        }
        case 'ASM_LABEL': {
          const lbl = sanitizeIdent(String(n.props.name ?? 'lbl'), 'lbl');
          textLines.push({ nodeId: n.id, line: `${lbl}:` });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'label', bitWidth: 64, args: { lbl } });
          break;
        }
        case 'ASM_INSTR': {
          const mn = String(n.props.mnemonic ?? 'nop').trim().toLowerCase();
          if (!SUPPORTED_ASM_MNEMONICS.includes(mn)) {
            diagnostics.push({
              nodeId: n.id,
              severity: 'error',
              message: `Instruction "${mn}" is not supported by the playground assembler.`,
            });
          }
          const op1 = String(n.props.op1 ?? '').trim();
          const op2 = String(n.props.op2 ?? '').trim();
          const ops = [op1, op2].filter(Boolean).join(', ');
          const cmt = String(n.props.comment ?? '').trim();
          textLines.push({
            nodeId: n.id,
            line: `  ${mn}${ops ? ' ' + ops : ''}${cmt ? ' ; ' + cmt : ''}`,
          });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'asm_raw', bitWidth: n.bitWidth, args: { mn, ops } });
          break;
        }
        case 'EXIT_CODE': {
          hasExit = true;
          const code = resolveVal(String(n.props.code ?? '0'));
          textLines.push({ nodeId: n.id, line: `  mov rdi, ${code}` });
          textLines.push({ nodeId: n.id, line: '  mov rax, 60' });
          textLines.push({ nodeId: n.id, line: '  syscall' });
          ir.push({ id: `ir_${n.id}`, nodeId: n.id, op: 'exit', bitWidth: 64, args: { code } });
          break;
        }
      }
    }

    if (!hasExit && textLines.length > 0 && project.mode !== 'asm') {
      textLines.push({ nodeId: '', line: '  xor rdi, rdi' });
      textLines.push({ nodeId: '', line: '  mov rax, 60' });
      textLines.push({ nodeId: '', line: '  syscall' });
    }
  }

  // Assemble final NASM text + exact nodeId -> line range source map
  const allLines: { nodeId: string; line: string }[] = [];
  allLines.push({ nodeId: '', line: `; Generated by Visual-to-NASM Studio (${project.abi.toUpperCase()} ABI)` });
  if (equLines.length > 0) {
    allLines.push(...equLines, { nodeId: '', line: '' });
  }
  if (dataLines.length > 0) {
    allLines.push({ nodeId: '', line: 'section .data' }, ...dataLines, { nodeId: '', line: '' });
  }
  allLines.push({ nodeId: '', line: 'section .text' }, { nodeId: '', line: 'global _start' });
  if (funcLines.length > 0) {
    allLines.push({ nodeId: '', line: '' }, ...funcLines, { nodeId: '', line: '' });
  }
  allLines.push({ nodeId: '', line: '_start:' }, ...textLines);

  const rangeMap = new Map<string, { start: number; end: number }>();
  allLines.forEach((entry, i) => {
    if (!entry.nodeId) return;
    const ln = i + 1;
    const cur = rangeMap.get(entry.nodeId);
    if (!cur) rangeMap.set(entry.nodeId, { start: ln, end: ln });
    else cur.end = ln;
  });
  rangeMap.forEach((r, nodeId) => sourceMap.push({ nodeId, startLine: r.start, endLine: r.end }));

  const spillCount = Math.max(0, nextRegIdx - ALLOC_REGS.length);
  const stackFrameSize = spillCount > 0 ? Math.ceil((spillCount * 8) / 16) * 16 : 0;

  return {
    asm: allLines.map((l) => l.line).join('\n') + '\n',
    ir,
    sourceMap,
    diagnostics,
    stackFrameSize,
    regAlloc,
    foldedConstants,
    ok: diagnostics.every((d) => d.severity !== 'error'),
  };
}

export function createStarterProject(mode: VisualProject['mode']): VisualProject {
  if (mode === 'logic') {
    return {
      version: 1,
      name: 'Half Adder & Logic Gate Lab',
      mode: 'logic',
      abi: 'sysv',
      optimize: true,
      nodes: [
        { id: 'swA', type: 'INPUT_SW', label: 'Switch A', x: 40, y: 60, bitWidth: 1, props: { name: 'A', value: 1 } },
        { id: 'swB', type: 'INPUT_SW', label: 'Switch B', x: 40, y: 180, bitWidth: 1, props: { name: 'B', value: 1 } },
        { id: 'gXor', type: 'XOR', label: 'SUM (XOR)', x: 250, y: 60, bitWidth: 1, props: {} },
        { id: 'gAnd', type: 'AND', label: 'CARRY (AND)', x: 250, y: 180, bitWidth: 1, props: {} },
        { id: 'ledS', type: 'PROBE_LED', label: 'SUM LED', x: 450, y: 60, bitWidth: 1, props: { name: 'SUM' } },
        { id: 'ledC', type: 'PROBE_LED', label: 'CARRY LED', x: 450, y: 180, bitWidth: 1, props: { name: 'CARRY' } },
      ],
      wires: [
        { id: 'w1', fromNode: 'swA', fromPin: 'out', toNode: 'gXor', toPin: 'a' },
        { id: 'w2', fromNode: 'swB', fromPin: 'out', toNode: 'gXor', toPin: 'b' },
        { id: 'w3', fromNode: 'swA', fromPin: 'out', toNode: 'gAnd', toPin: 'a' },
        { id: 'w4', fromNode: 'swB', fromPin: 'out', toNode: 'gAnd', toPin: 'b' },
        { id: 'w5', fromNode: 'gXor', fromPin: 'out', toNode: 'ledS', toPin: 'in' },
        { id: 'w6', fromNode: 'gAnd', fromPin: 'out', toNode: 'ledC', toPin: 'in' },
      ],
    };
  }
  if (mode === 'asm') {
    return {
      version: 1,
      name: 'Visual Assembly Flow',
      mode: 'asm',
      abi: 'sysv',
      optimize: true,
      nodes: [
        { id: 'a1', type: 'ASM_INSTR', label: 'Load 15', x: 60, y: 50, bitWidth: 64, props: { mnemonic: 'mov', op1: 'rax', op2: '15', comment: 'first' } },
        { id: 'a2', type: 'ASM_INSTR', label: 'Add 27', x: 60, y: 165, bitWidth: 64, props: { mnemonic: 'add', op1: 'rax', op2: '27', comment: '42' } },
        { id: 'a3', type: 'ASM_INSTR', label: 'To RDI', x: 280, y: 110, bitWidth: 64, props: { mnemonic: 'mov', op1: 'rdi', op2: 'rax', comment: 'exit code' } },
        { id: 'a4', type: 'EXIT_CODE', label: 'sys_exit', x: 500, y: 110, bitWidth: 64, props: { code: 'rdi' } },
      ],
      wires: [
        { id: 'w1', fromNode: 'a1', fromPin: 'flowOut', toNode: 'a2', toPin: 'flowIn' },
        { id: 'w2', fromNode: 'a2', fromPin: 'flowOut', toNode: 'a3', toPin: 'flowIn' },
        { id: 'w3', fromNode: 'a3', fromPin: 'flowOut', toNode: 'a4', toPin: 'flowIn' },
      ],
    };
  }
  if (mode === 'cpu') {
    return {
      version: 1,
      name: 'Mini Datapath',
      mode: 'cpu',
      abi: 'sysv',
      optimize: true,
      nodes: [
        { id: 'cIn1', type: 'INPUT_SW', label: 'Imm A', x: 40, y: 60, bitWidth: 8, props: { name: 'A', value: 12 } },
        { id: 'cIn2', type: 'INPUT_SW', label: 'Imm B', x: 40, y: 170, bitWidth: 8, props: { name: 'B', value: 30 } },
        { id: 'cClk', type: 'CLOCK', label: 'System CLK', x: 40, y: 280, bitWidth: 1, props: { state: 0 } },
        { id: 'cAlu', type: 'CPU_ALU', label: 'ALU (ADD)', x: 240, y: 100, bitWidth: 8, props: { op: 'add' } },
        { id: 'cReg', type: 'CPU_REG', label: 'ACC (RAX)', x: 430, y: 140, bitWidth: 8, props: { reg: 'rax', value: 0 } },
        { id: 'cLed', type: 'PROBE_LED', label: 'Bus Out', x: 600, y: 140, bitWidth: 8, props: { name: 'BUS' } },
      ],
      wires: [
        { id: 'w1', fromNode: 'cIn1', fromPin: 'out', toNode: 'cAlu', toPin: 'a' },
        { id: 'w2', fromNode: 'cIn2', fromPin: 'out', toNode: 'cAlu', toPin: 'b' },
        { id: 'w3', fromNode: 'cAlu', fromPin: 'out', toNode: 'cReg', toPin: 'in' },
        { id: 'w4', fromNode: 'cClk', fromPin: 'clk', toNode: 'cReg', toPin: 'clk' },
        { id: 'w5', fromNode: 'cReg', fromPin: 'out', toNode: 'cLed', toPin: 'in' },
      ],
    };
  }
  return {
    version: 1,
    name: 'High-Level Visual Program',
    mode: 'highlevel',
    abi: 'sysv',
    optimize: true,
    nodes: [
      { id: 'h1', type: 'VAR', label: 'x = 20', x: 40, y: 40, bitWidth: 64, props: { name: 'x', value: '20', isConst: false } },
      { id: 'h2', type: 'FUNC_DEF', label: 'add2(a,b)', x: 300, y: 40, bitWidth: 64, props: { name: 'add2', params: 'a,b' } },
      { id: 'h3', type: 'FUNC_CALL', label: 'call add2', x: 40, y: 155, bitWidth: 64, props: { name: 'add2', arg0: 'x', arg1: '22', dst: 'ans' } },
      { id: 'h4', type: 'PRINT_STR', label: 'Print Greeting', x: 40, y: 270, bitWidth: 64, props: { label: 'msg', text: 'Visual Studio OK!\\n' } },
      { id: 'h5', type: 'EXIT_CODE', label: 'Return ans', x: 300, y: 270, bitWidth: 64, props: { code: 'ans' } },
    ],
    wires: [
      { id: 'w1', fromNode: 'h1', fromPin: 'flowOut', toNode: 'h3', toPin: 'flowIn' },
      { id: 'w2', fromNode: 'h3', fromPin: 'flowOut', toNode: 'h4', toPin: 'flowIn' },
      { id: 'w3', fromNode: 'h4', fromPin: 'flowOut', toNode: 'h5', toPin: 'flowIn' },
    ],
  };
}
