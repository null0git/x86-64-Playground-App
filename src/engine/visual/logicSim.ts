import { VisualNode, VisualWire, getNodeDef } from './catalog';

export interface LogicSimState {
  pinValues: Record<string, bigint>; // key: `${nodeId}:${pinId}`
  memState: Record<string, bigint>;  // sequential state for DFF, SR_LATCH, COUNTER, CPU_REG
  prevClock: Record<string, bigint>;
  warnings: string[];
  tickCount: number;
}

export function createLogicSimState(): LogicSimState {
  return {
    pinValues: {},
    memState: {},
    prevClock: {},
    warnings: [],
    tickCount: 0,
  };
}

function maskWidth(val: bigint, bits: number): bigint {
  const w = Math.max(1, Math.min(64, bits));
  return BigInt.asUintN(w, val);
}

/**
 * Pure gate-level & datapath digital logic simulator.
 * Completely separate from x86-64 CPU execution!
 * Evaluates combinational gates to a fixed point and updates sequential elements on rising CLK edge.
 */
export function evaluateLogicCircuit(
  nodes: VisualNode[],
  wires: VisualWire[],
  prevState: LogicSimState,
  advanceClock = false,
): LogicSimState {
  const pinValues: Record<string, bigint> = {};
  const memState: Record<string, bigint> = { ...prevState.memState };
  const prevClock: Record<string, bigint> = { ...prevState.prevClock };
  const warnings: string[] = [];

  // Map incoming wires by destination pin
  const incoming = new Map<string, VisualWire>();
  for (const w of wires) {
    incoming.set(`${w.toNode}:${w.toPin}`, w);
  }

  const getIn = (nodeId: string, pinId: string, fallback = 0n): bigint => {
    const w = incoming.get(`${nodeId}:${pinId}`);
    if (!w) return fallback;
    return pinValues[`${w.fromNode}:${w.fromPin}`] ?? fallback;
  };

  // Seed outputs of sequential & input elements
  for (const n of nodes) {
    const w = n.bitWidth || 1;
    if (n.type === 'INPUT_SW') {
      pinValues[`${n.id}:out`] = maskWidth(BigInt(Number(n.props.value ?? 0)), w);
    } else if (n.type === 'CLOCK') {
      const nextClk = advanceClock ? (prevClock[n.id] ? 0n : 1n) : BigInt(Number(n.props.state ?? prevClock[n.id] ?? 0));
      pinValues[`${n.id}:clk`] = nextClk & 1n;
    } else if (n.type === 'DFF' || n.type === 'SR_LATCH') {
      const q = maskWidth(memState[n.id] ?? BigInt(Number(n.props.q ?? 0)), w);
      pinValues[`${n.id}:q`] = q;
      pinValues[`${n.id}:qn`] = maskWidth(~q, w);
    } else if (n.type === 'COUNTER') {
      pinValues[`${n.id}:q`] = maskWidth(memState[n.id] ?? BigInt(Number(n.props.q ?? 0)), w);
    } else if (n.type === 'CPU_REG') {
      pinValues[`${n.id}:out`] = maskWidth(memState[n.id] ?? BigInt(Number(n.props.value ?? 0)), w);
    }
  }

  // Fixed-point relaxation for combinational logic
  const MAX_ITERS = 16;
  let converged = false;
  for (let iter = 0; iter < MAX_ITERS; iter++) {
    let changed = false;
    const setOut = (nodeId: string, pinId: string, val: bigint, width: number) => {
      const key = `${nodeId}:${pinId}`;
      const masked = maskWidth(val, width);
      if (pinValues[key] !== masked) {
        pinValues[key] = masked;
        changed = true;
      }
    };

    for (const n of nodes) {
      const w = n.bitWidth || getNodeDef(n.type).defaultBitWidth || 1;
      switch (n.type) {
        case 'AND':
          setOut(n.id, 'out', getIn(n.id, 'a') & getIn(n.id, 'b'), w);
          break;
        case 'OR':
          setOut(n.id, 'out', getIn(n.id, 'a') | getIn(n.id, 'b'), w);
          break;
        case 'NOT':
          setOut(n.id, 'out', ~getIn(n.id, 'a'), w);
          break;
        case 'XOR':
          setOut(n.id, 'out', getIn(n.id, 'a') ^ getIn(n.id, 'b'), w);
          break;
        case 'NAND':
          setOut(n.id, 'out', ~(getIn(n.id, 'a') & getIn(n.id, 'b')), w);
          break;
        case 'NOR':
          setOut(n.id, 'out', ~(getIn(n.id, 'a') | getIn(n.id, 'b')), w);
          break;
        case 'XNOR':
          setOut(n.id, 'out', ~(getIn(n.id, 'a') ^ getIn(n.id, 'b')), w);
          break;
        case 'MUX2':
          setOut(n.id, 'out', (getIn(n.id, 'sel') & 1n) === 0n ? getIn(n.id, 'a') : getIn(n.id, 'b'), w);
          break;
        case 'DEMUX2': {
          const d = getIn(n.id, 'in');
          const s = getIn(n.id, 'sel') & 1n;
          setOut(n.id, 'y0', s === 0n ? d : 0n, w);
          setOut(n.id, 'y1', s === 1n ? d : 0n, w);
          break;
        }
        case 'ADDER': {
          const sumFull = getIn(n.id, 'a') + getIn(n.id, 'b') + (getIn(n.id, 'cin') & 1n);
          setOut(n.id, 'sum', sumFull, w);
          setOut(n.id, 'cout', (sumFull >> BigInt(Math.min(63, w))) & 1n, 1);
          break;
        }
        case 'COMPARATOR': {
          const a = maskWidth(getIn(n.id, 'a'), w);
          const b = maskWidth(getIn(n.id, 'b'), w);
          setOut(n.id, 'eq', a === b ? 1n : 0n, 1);
          setOut(n.id, 'gt', a > b ? 1n : 0n, 1);
          setOut(n.id, 'lt', a < b ? 1n : 0n, 1);
          break;
        }
        case 'ENC2': {
          const d0 = getIn(n.id, 'd0') & 1n;
          const d1 = getIn(n.id, 'd1') & 1n;
          setOut(n.id, 'out', d1 === 1n ? 1n : 0n, 1);
          setOut(n.id, 'valid', d0 | d1, 1);
          break;
        }
        case 'DEC2': {
          const s = getIn(n.id, 'sel') & 1n;
          const en = incoming.has(`${n.id}:en`) ? getIn(n.id, 'en') & 1n : 1n;
          setOut(n.id, 'y0', en === 1n && s === 0n ? 1n : 0n, 1);
          setOut(n.id, 'y1', en === 1n && s === 1n ? 1n : 0n, 1);
          break;
        }
        case 'CPU_ALU': {
          const a = maskWidth(getIn(n.id, 'a'), w);
          const b = maskWidth(getIn(n.id, 'b'), w);
          const op = String(n.props.op ?? 'add').toLowerCase();
          let res = 0n;
          if (op === 'add') res = a + b;
          else if (op === 'sub') res = a - b;
          else if (op === 'and') res = a & b;
          else if (op === 'or') res = a | b;
          else if (op === 'xor') res = a ^ b;
          else if (op === 'shl') res = a << (b & 63n);
          else if (op === 'shr') res = a >> (b & 63n);
          else if (op === 'mul') res = a * b;
          const masked = maskWidth(res, w);
          setOut(n.id, 'out', masked, w);
          setOut(n.id, 'zf', masked === 0n ? 1n : 0n, 1);
          break;
        }
        case 'PROBE_LED': {
          setOut(n.id, 'in', getIn(n.id, 'in'), w);
          break;
        }
      }
    }

    if (!changed) {
      converged = true;
      break;
    }
  }

  if (!converged) {
    warnings.push('Combinational feedback loop did not stabilize within 16 iterations.');
  }

  // Update asynchronous SR latches & rising-edge sequential elements
  for (const n of nodes) {
    const w = n.bitWidth || 1;
    if (n.type === 'SR_LATCH') {
      const s = getIn(n.id, 's') & 1n;
      const r = getIn(n.id, 'r') & 1n;
      if (s === 1n && r === 1n) {
        warnings.push(`SR Latch "${n.label}" has forbidden state S=1, R=1.`);
      } else if (s === 1n) {
        memState[n.id] = 1n;
      } else if (r === 1n) {
        memState[n.id] = 0n;
      }
      pinValues[`${n.id}:q`] = memState[n.id] ?? 0n;
      pinValues[`${n.id}:qn`] = (memState[n.id] ?? 0n) ^ 1n;
    } else if (n.type === 'DFF') {
      const clk = getIn(n.id, 'clk') & 1n;
      const prev = prevClock[`${n.id}:clk`] ?? 0n;
      if (prev === 0n && clk === 1n) {
        memState[n.id] = maskWidth(getIn(n.id, 'd'), w);
      }
      prevClock[`${n.id}:clk`] = clk;
      pinValues[`${n.id}:q`] = memState[n.id] ?? 0n;
      pinValues[`${n.id}:qn`] = maskWidth(~(memState[n.id] ?? 0n), w);
    } else if (n.type === 'COUNTER') {
      const clk = getIn(n.id, 'clk') & 1n;
      const rst = getIn(n.id, 'rst') & 1n;
      const prev = prevClock[`${n.id}:clk`] ?? 0n;
      if (rst === 1n) {
        memState[n.id] = 0n;
      } else if (prev === 0n && clk === 1n) {
        memState[n.id] = maskWidth((memState[n.id] ?? 0n) + 1n, w);
      }
      prevClock[`${n.id}:clk`] = clk;
      pinValues[`${n.id}:q`] = memState[n.id] ?? 0n;
    } else if (n.type === 'CPU_REG') {
      const clk = getIn(n.id, 'clk') & 1n;
      const prev = prevClock[`${n.id}:clk`] ?? 0n;
      if (prev === 0n && clk === 1n && incoming.has(`${n.id}:in`)) {
        memState[n.id] = maskWidth(getIn(n.id, 'in'), w);
      }
      prevClock[`${n.id}:clk`] = clk;
      pinValues[`${n.id}:out`] = memState[n.id] ?? BigInt(Number(n.props.value ?? 0));
    } else if (n.type === 'CLOCK') {
      prevClock[n.id] = pinValues[`${n.id}:clk`] ?? 0n;
    }
  }

  // Immediately propagate latched sequential values to downstream PROBE_LEDs
  for (const n of nodes) {
    if (n.type === 'PROBE_LED') {
      const w = incoming.get(`${n.id}:in`);
      if (w) {
        const key = `${w.fromNode}:${w.fromPin}`;
        if (pinValues[key] !== undefined) {
          pinValues[`${n.id}:in`] = maskWidth(pinValues[key], n.bitWidth || 1);
        }
      }
    }
  }

  return {
    pinValues,
    memState,
    prevClock,
    warnings,
    tickCount: prevState.tickCount + (advanceClock ? 1 : 0),
  };
}
