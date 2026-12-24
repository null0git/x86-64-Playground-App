/**
 * GDB Remote Serial Protocol (RSP) helpers for WebSocket bridges (e.g. websockify)
 * and direct TCP connections via the native Tauri backend.
 */
import type { X64Emulator } from './emulator';
import type { CompiledProgram, RegisterName } from './types';

export const GDB_TARGET_XML = [
  '<?xml version="1.0"?>',
  '<!DOCTYPE target SYSTEM "gdb-target.dtd">',
  '<target version="1.0">',
  '<architecture>i386:x86-64</architecture>',
  '<feature name="org.gnu.gdb.i386.core">',
  '<reg name="rax" bitsize="64" type="int64"/>',
  '<reg name="rbx" bitsize="64" type="int64"/>',
  '<reg name="rcx" bitsize="64" type="int64"/>',
  '<reg name="rdx" bitsize="64" type="int64"/>',
  '<reg name="rsi" bitsize="64" type="int64"/>',
  '<reg name="rdi" bitsize="64" type="int64"/>',
  '<reg name="rbp" bitsize="64" type="data_ptr"/>',
  '<reg name="rsp" bitsize="64" type="data_ptr"/>',
  '<reg name="r8" bitsize="64" type="int64"/>',
  '<reg name="r9" bitsize="64" type="int64"/>',
  '<reg name="r10" bitsize="64" type="int64"/>',
  '<reg name="r11" bitsize="64" type="int64"/>',
  '<reg name="r12" bitsize="64" type="int64"/>',
  '<reg name="r13" bitsize="64" type="int64"/>',
  '<reg name="r14" bitsize="64" type="int64"/>',
  '<reg name="r15" bitsize="64" type="int64"/>',
  '<reg name="rip" bitsize="64" type="code_ptr"/>',
  '<reg name="eflags" bitsize="32" type="uint32"/>',
  '<reg name="cs" bitsize="32" type="uint32"/>',
  '<reg name="ss" bitsize="32" type="uint32"/>',
  '<reg name="ds" bitsize="32" type="uint32"/>',
  '<reg name="es" bitsize="32" type="uint32"/>',
  '<reg name="fs" bitsize="32" type="uint32"/>',
  '<reg name="gs" bitsize="32" type="uint32"/>',
  '</feature>',
  '</target>',
].join('');

export const GDB_X86_64_REGS: (RegisterName | 'eflags' | 'cs' | 'ss' | 'ds' | 'es' | 'fs' | 'gs')[] = [
  'rax', 'rbx', 'rcx', 'rdx', 'rsi', 'rdi', 'rbp', 'rsp',
  'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15',
  'rip', 'eflags', 'cs', 'ss', 'ds', 'es', 'fs', 'gs',
];

const SEGMENT_OR_FLAGS = new Set(['eflags', 'cs', 'ss', 'ds', 'es', 'fs', 'gs']);

/** Escapes reserved RSP bytes ('#', '$', '}', '*') as '}' followed by byte ^ 0x20. */
export function escapeRspData(payload: string): string {
  let out = '';
  for (let i = 0; i < payload.length; i++) {
    const code = payload.charCodeAt(i);
    if (code === 0x23 || code === 0x24 || code === 0x7d || code === 0x2a) {
      out += '}' + String.fromCharCode(code ^ 0x20);
    } else {
      out += payload[i];
    }
  }
  return out;
}

/** Unescapes RSP '}' escape sequences (byte ^ 0x20). */
export function unescapeRspData(data: string): string {
  let out = '';
  for (let i = 0; i < data.length; i++) {
    if (data[i] === '}' && i + 1 < data.length) {
      out += String.fromCharCode(data.charCodeAt(i + 1) ^ 0x20);
      i++;
    } else {
      out += data[i];
    }
  }
  return out;
}

/**
 * Expands GDB RSP run-length encoding (`c*n`, where repeat count = n.charCodeAt(0) - 29).
 * The character `c` is emitted once plus `repeat` additional times.
 */
export function decodeRspRle(data: string): string {
  let out = '';
  for (let i = 0; i < data.length; i++) {
    const ch = data[i];
    if (ch === '*' && i + 1 < data.length && out.length > 0) {
      const n = data.charCodeAt(i + 1);
      if (n >= 32 && n <= 126) {
        out += out[out.length - 1].repeat(n - 29);
        i++;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/**
 * Single-pass wire decoder that handles both RSP '}' escaping and '*' RLE
 * without allowing an escaped literal '*' to be misread as an RLE marker.
 */
function decodeRspWire(wire: string): string {
  let out = '';
  let lastChar = '';
  for (let i = 0; i < wire.length; i++) {
    const ch = wire[i];
    if (ch === '}' && i + 1 < wire.length) {
      const decoded = String.fromCharCode(wire.charCodeAt(i + 1) ^ 0x20);
      out += decoded;
      lastChar = decoded;
      i++;
    } else if (ch === '*' && i + 1 < wire.length && lastChar.length > 0) {
      const n = wire.charCodeAt(i + 1);
      if (n >= 32 && n <= 126) {
        out += lastChar.repeat(n - 29);
        i++;
      } else {
        out += ch;
        lastChar = ch;
      }
    } else {
      out += ch;
      lastChar = ch;
    }
  }
  return out;
}

/** Computes the 2-hex-digit modulo-256 RSP checksum over wire (escaped) bytes. */
export function computeRspChecksum(escapedPayload: string): string {
  let sum = 0;
  for (let i = 0; i < escapedPayload.length; i++) {
    sum = (sum + (escapedPayload.charCodeAt(i) & 0xff)) & 0xff;
  }
  return sum.toString(16).padStart(2, '0');
}

export interface RspVerifyResult {
  valid: boolean;
  checksumOk: boolean;
  payload: string;
  rawData: string;
  expectedChecksum: string;
  receivedChecksum: string;
}

/** Parses and verifies a framed `$data#cksum` RSP packet (stripping leading +/- ACKs). */
export function verifyRspPacket(packet: string): RspVerifyResult {
  let trimmed = packet;
  while (trimmed.startsWith('+') || trimmed.startsWith('-')) {
    trimmed = trimmed.slice(1);
  }
  const start = trimmed.indexOf('$');
  const end = start >= 0 ? trimmed.indexOf('#', start + 1) : -1;
  if (start < 0 || end <= start) {
    return {
      valid: false,
      checksumOk: false,
      payload: '',
      rawData: '',
      expectedChecksum: '',
      receivedChecksum: '',
    };
  }
  const rawData = trimmed.slice(start + 1, end);
  const expectedChecksum = computeRspChecksum(rawData);
  const receivedChecksum = trimmed.slice(end + 1, end + 3).toLowerCase();
  const hasChecksum = /^[0-9a-f]{2}$/.test(receivedChecksum);
  const checksumOk = hasChecksum && receivedChecksum === expectedChecksum;
  return {
    valid: checksumOk,
    checksumOk,
    payload: decodeRspWire(rawData),
    rawData,
    expectedChecksum,
    receivedChecksum,
  };
}

/** Builds a properly escaped and checksummed GDB RSP packet `$<escaped>#<xx>`. */
export function buildRspPacket(payload: string): string {
  const escaped = escapeRspData(payload);
  return `$${escaped}#${computeRspChecksum(escaped)}`;
}

/**
 * Extracts and decodes the payload from an RSP packet.
 * Strips leading ACK bytes, matches the first '#' after '$', verifies checksum
 * when present, and performs single-pass unescape + RLE expansion.
 */
export function extractRspPayload(raw: string): string {
  let s = raw;
  while (s.startsWith('+') || s.startsWith('-')) {
    s = s.slice(1);
  }
  const start = s.indexOf('$');
  const end = start >= 0 ? s.indexOf('#', start + 1) : -1;
  if (start >= 0 && end >= start + 1) {
    const rawData = s.slice(start + 1, end);
    const tail = s.slice(end + 1, end + 3);
    if (tail.length === 2) {
      if (!/^[0-9a-fA-F]{2}$/.test(tail)) return '';
      if (tail.toLowerCase() !== computeRspChecksum(rawData)) return '';
    }
    return decodeRspWire(rawData);
  }
  return s.trim();
}

export function parseX86_64GdbRegs(hexPayload: string): Record<string, string> {
  const out: Record<string, string> = {};
  const decoded = decodeRspWire(hexPayload);
  const clean = decoded.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  let pos = 0;
  for (const name of GDB_X86_64_REGS) {
    const width = SEGMENT_OR_FLAGS.has(name) ? 8 : 16;
    if (pos + width > clean.length) break;
    const chunk = clean.slice(pos, pos + width);
    pos += width;
    // Little-endian byte swap to human-readable hex
    const bytes: string[] = [];
    for (let b = width - 2; b >= 0; b -= 2) bytes.push(chunk.slice(b, b + 2));
    out[name] = '0x' + bytes.join('');
  }
  return out;
}

export class WebSocketGdbClient {
  private ws: WebSocket | null = null;
  private pendingResolve: ((resp: string) => void) | null = null;
  private buffer = '';

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public connect(wsUrl: string, onLog: (msg: string) => void): Promise<void> {
    this.disconnect();
    return new Promise((resolve, reject) => {
      try {
        const ws = new WebSocket(wsUrl);
        this.ws = ws;
        ws.onopen = () => {
          onLog(`Connected to GDB WebSocket bridge: ${wsUrl}`);
          resolve();
        };
        ws.onerror = () => {
          onLog(`WebSocket connection failed: ${wsUrl}`);
          reject(new Error('WebSocket connection failed'));
        };
        ws.onclose = () => {
          onLog('Disconnected from remote GDB.');
          this.ws = null;
        };
        ws.onmessage = (ev) => {
          const text = typeof ev.data === 'string' ? ev.data : '';
          this.buffer += text;
          while (this.buffer.length > 0) {
            // Discard standalone ACK/NACK bytes
            if (this.buffer[0] === '+' || this.buffer[0] === '-') {
              this.buffer = this.buffer.slice(1);
              continue;
            }
            const start = this.buffer.indexOf('$');
            if (start < 0) {
              this.buffer = '';
              break;
            }
            if (start > 0) {
              this.buffer = this.buffer.slice(start);
            }
            const end = this.buffer.indexOf('#', 1);
            if (end < 0 || this.buffer.length < end + 3) {
              // Incomplete frame — wait for remaining bytes
              break;
            }
            const pkt = this.buffer.slice(0, end + 3);
            this.buffer = this.buffer.slice(end + 3);
            const verified = verifyRspPacket(pkt);
            if (!verified.checksumOk) {
              ws.send('-');
              onLog(`! Bad RSP checksum (got ${verified.receivedChecksum}, expected ${verified.expectedChecksum})`);
              continue;
            }
            ws.send('+');
            if (this.pendingResolve) {
              const fn = this.pendingResolve;
              this.pendingResolve = null;
              fn(pkt);
            } else {
              onLog(`← ${pkt}`);
            }
          }
        };
      } catch (err) {
        reject(err);
      }
    });
  }

  public send(payload: string): Promise<string> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Not connected'));
    }
    const pkt = buildRspPacket(payload);
    return new Promise((resolve) => {
      this.pendingResolve = resolve;
      this.ws!.send(pkt);
      window.setTimeout(() => {
        if (this.pendingResolve === resolve) {
          this.pendingResolve = null;
          resolve('');
        }
      }, 2000);
    });
  }

  public disconnect(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.buffer = '';
    this.pendingResolve = null;
  }
}

function u64ToLeHex(val: bigint): string {
  let v = BigInt.asUintN(64, val);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += Number(v & 0xffn).toString(16).padStart(2, '0');
    v >>= 8n;
  }
  return out;
}

function u32ToLeHex(val: number): string {
  let v = val >>> 0;
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += (v & 0xff).toString(16).padStart(2, '0');
    v >>>= 8;
  }
  return out;
}

function leHexToBigInt(hex: string): bigint {
  let out = 0n;
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const b = parseInt(hex.slice(i, i + 2), 16);
    if (!Number.isNaN(b)) out |= BigInt(b) << BigInt((i / 2) * 8);
  }
  return out;
}

function isStrictHex(raw: string): boolean {
  return raw.length > 0 && /^[0-9a-fA-F]+$/.test(raw);
}

function stripThreadSuffix(raw: string): string {
  const semi = raw.indexOf(';');
  return semi >= 0 ? raw.slice(0, semi) : raw;
}

function safeParseHexBigInt(raw: string | undefined): bigint | null {
  const clean = (raw ?? '').trim().replace(/^0x/i, '');
  if (!isStrictHex(clean)) return null;
  try {
    return BigInt('0x' + clean);
  } catch {
    return null;
  }
}

function safeParseHexInt(raw: string | undefined): number | null {
  const clean = (raw ?? '').trim();
  if (!isStrictHex(clean)) return null;
  const val = parseInt(clean, 16);
  return Number.isFinite(val) ? val : null;
}

function hexEncodeAscii(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    out += (s.charCodeAt(i) & 0xff).toString(16).padStart(2, '0');
  }
  return out;
}

function handleXferFeaturesRead(cmd: string): string {
  const rest = cmd.slice('qXfer:features:read:'.length);
  const colon = rest.indexOf(':');
  if (colon < 0) return 'E00';
  const annex = rest.slice(0, colon);
  if (annex !== 'target.xml') return 'E00';
  const range = rest.slice(colon + 1);
  const [offHex, lenHex] = range.split(',');
  const offset = offHex !== undefined && offHex !== '' ? safeParseHexInt(offHex) : 0;
  const length = lenHex !== undefined && lenHex !== '' ? safeParseHexInt(lenHex) : 0xfff;
  if (offset === null || length === null || offset < 0 || length < 0) return 'E01';
  const bytes = new TextEncoder().encode(GDB_TARGET_XML);
  if (offset >= bytes.length) return 'l';
  const end = Math.min(bytes.length, offset + Math.max(1, length));
  const slice = new TextDecoder().decode(bytes.slice(offset, end));
  return end >= bytes.length ? `l${slice}` : `m${slice}`;
}

/** Encodes the live emulator register file as the exact 328-char hex reply for `g`. */
export function encodeRegisterPacket(snap: ReturnType<X64Emulator['getSnapshot']>): string {
  const rflags = snap.rflagsValue ?? 0x202n;
  let hex = '';
  for (const r of GDB_X86_64_REGS) {
    if (r === 'eflags') hex += u32ToLeHex(Number(rflags & 0xffffffffn));
    else if (r === 'cs') hex += u32ToLeHex(0x33);
    else if (r === 'ss' || r === 'ds' || r === 'es') hex += u32ToLeHex(0x2b);
    else if (r === 'fs' || r === 'gs') hex += u32ToLeHex(0);
    else hex += u64ToLeHex(snap.regs[r] ?? 0n);
  }
  return hex;
}

/**
 * Handles an incoming GDB Remote Serial Protocol (RSP) command from the Tauri TCP server
 * directly against the live X64Emulator instance.
 */
export function handleGdbServerCommand(
  payload: string,
  emu: X64Emulator,
  program: CompiledProgram | null,
  breakpoints: Set<number>,
  conditions: Record<number, string>,
  onUpdateBp?: (next: Set<number>) => void,
): string {
  const cmd = payload.trim();
  if (!cmd) return '';

  if (cmd === '?') {
    const s = emu.getSnapshot();
    if (s.status === 'exited') {
      const code = ((s.exitCode ?? 0) & 0xff).toString(16).padStart(2, '0');
      return `W${code}`;
    }
    return 'S05';
  }

  if (cmd === 'CTRL_C') {
    return 'S02';
  }

  // Handshake, feature negotiation, and thread/query packets
  if (cmd.startsWith('qSupported')) {
    return 'PacketSize=4000;QStartNoAckMode+;qXfer:features:read+';
  }
  if (cmd === 'QStartNoAckMode') return 'OK';
  if (cmd.startsWith('qXfer:features:read:')) return handleXferFeaturesRead(cmd);
  if (cmd.startsWith('qXfer:')) return '';
  if (cmd.startsWith('qAttached')) return '1';
  if (cmd === 'qTStatus') return '';
  if (
    cmd === 'qTfV' || cmd === 'qTsV' ||
    cmd === 'qTfP' || cmd === 'qTsP' ||
    cmd === 'qTfSTM' || cmd === 'qTsSTM'
  ) {
    return 'l';
  }
  if (cmd === 'qOffsets') return 'Text=0;Data=0;Bss=0';
  if (cmd.startsWith('qSymbol')) return 'OK';
  if (cmd === 'qC') return 'QC1';
  if (cmd === 'qfThreadInfo') return 'm1';
  if (cmd === 'qsThreadInfo') return 'l';
  if (cmd.startsWith('qThreadExtraInfo')) return hexEncodeAscii('x86-64 Playground');
  if (cmd === 'vMustReplyEmpty') return '';
  if (cmd === 'vCont?') return 'vCont;c;s;C;S';
  if (cmd === 'vStopped') return 'OK';
  if (
    cmd.startsWith('QPassSignals') ||
    cmd.startsWith('QProgramSignals') ||
    cmd.startsWith('QThreadEvents') ||
    cmd.startsWith('QNonStop')
  ) {
    return 'OK';
  }
  if (cmd === 'D' || cmd.startsWith('D;') || cmd === 'k') return 'OK';
  if (cmd.startsWith('H') || cmd.startsWith('T')) return 'OK';
  if (cmd.startsWith('q') || cmd.startsWith('Q')) return '';

  if (cmd === 'g') {
    return encodeRegisterPacket(emu.getSnapshot());
  }

  if (cmd.startsWith('G')) {
    const data = stripThreadSuffix(cmd.slice(1));
    if (!isStrictHex(data) || data.length % 2 !== 0) return 'E01';
    let pos = 0;
    for (const r of GDB_X86_64_REGS) {
      const width = SEGMENT_OR_FLAGS.has(r) ? 8 : 16;
      if (pos + width > data.length) break;
      const chunk = data.slice(pos, pos + width);
      pos += width;
      if (width === 16) emu.setRegisterValue(r as RegisterName, leHexToBigInt(chunk));
    }
    return 'OK';
  }

  if (cmd.startsWith('p')) {
    const idxHex = stripThreadSuffix(cmd.slice(1));
    const idx = safeParseHexInt(idxHex);
    if (idx === null) return '';
    const r = GDB_X86_64_REGS[idx];
    if (!r) return '';
    const s = emu.getSnapshot();
    const rflags = s.rflagsValue ?? 0x202n;
    if (r === 'eflags') return u32ToLeHex(Number(rflags & 0xffffffffn));
    if (r === 'cs') return u32ToLeHex(0x33);
    if (r === 'ss' || r === 'ds' || r === 'es') return u32ToLeHex(0x2b);
    if (r === 'fs' || r === 'gs') return u32ToLeHex(0);
    return u64ToLeHex(s.regs[r] ?? 0n);
  }

  if (cmd.startsWith('P')) {
    const eq = cmd.indexOf('=');
    if (eq < 0) return 'E01';
    const idx = safeParseHexInt(cmd.slice(1, eq));
    if (idx === null) return 'E01';
    const valHex = stripThreadSuffix(cmd.slice(eq + 1));
    if (!isStrictHex(valHex) || valHex.length % 2 !== 0) return 'E01';
    const val = leHexToBigInt(valHex);
    const r = GDB_X86_64_REGS[idx];
    if (!r || SEGMENT_OR_FLAGS.has(r)) {
      return 'OK';
    }
    emu.setRegisterValue(r as RegisterName, val);
    return 'OK';
  }

  if (cmd.startsWith('m')) {
    const [addrHex, lenHex] = stripThreadSuffix(cmd.slice(1)).split(',');
    const addr = safeParseHexBigInt(addrHex);
    const rawLen = safeParseHexInt(lenHex);
    if (addr === null || rawLen === null) return 'E01';
    const len = Math.min(4096, Math.max(0, rawLen));
    if (len === 0) return '';
    try {
      const bytes = emu.readBytes(addr, len);
      return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return 'E14';
    }
  }

  if (cmd.startsWith('M')) {
    const colon = cmd.indexOf(':', 1);
    if (colon < 0) return 'E01';
    const meta = stripThreadSuffix(cmd.slice(1, colon));
    const hexData = stripThreadSuffix(cmd.slice(colon + 1));
    const [addrHex, lenHex] = meta.split(',');
    const addr = safeParseHexBigInt(addrHex);
    if (addr === null) return 'E01';
    const expectedLen = lenHex !== undefined && lenHex !== '' ? safeParseHexInt(lenHex) : null;
    if (lenHex !== undefined && lenHex !== '' && expectedLen === null) return 'E01';
    if (expectedLen === 0) return 'OK';
    if (!isStrictHex(hexData) || hexData.length % 2 !== 0) return 'E01';
    if (expectedLen !== null && hexData.length !== expectedLen * 2) return 'E01';
    try {
      for (let i = 0; i < hexData.length; i += 2) {
        const b = parseInt(hexData.slice(i, i + 2), 16);
        const ok = emu.patchByte(addr + BigInt(i / 2), b);
        if (!ok) return 'E14';
      }
      return 'OK';
    } catch {
      return 'E14';
    }
  }

  if (cmd.startsWith('Z0,') || cmd.startsWith('z0,')) {
    const isAdd = cmd[0] === 'Z';
    const addrHex = stripThreadSuffix(cmd.slice(3)).split(',')[0];
    const addr = safeParseHexBigInt(addrHex);
    if (addr === null) return 'E01';
    const instr = program?.instructions.find((x) => x.address === addr);
    if (instr && onUpdateBp) {
      const next = new Set(breakpoints);
      if (isAdd) next.add(instr.sourceLine);
      else next.delete(instr.sourceLine);
      onUpdateBp(next);
    }
    return 'OK';
  }

  const runStopReply = (): string => {
    const s = emu.getSnapshot();
    if (s.status === 'exited') {
      return `W${((s.exitCode ?? 0) & 0xff).toString(16).padStart(2, '0')}`;
    }
    return 'S05';
  };

  // Single-step: `s`, `s<addr>`, `S<sig>[;<addr>]`, `vCont;s*`, `vCont;S*`
  if (
    cmd === 's' ||
    (cmd.startsWith('s') && isStrictHex(stripThreadSuffix(cmd.slice(1)))) ||
    cmd.startsWith('S') ||
    cmd.startsWith('vCont;s') ||
    cmd.startsWith('vCont;S')
  ) {
    let targetAddr: bigint | null = null;
    if (cmd.startsWith('S')) {
      const semi = cmd.indexOf(';');
      if (semi >= 0) targetAddr = safeParseHexBigInt(cmd.slice(semi + 1));
    } else if (cmd.startsWith('s') && cmd.length > 1) {
      targetAddr = safeParseHexBigInt(stripThreadSuffix(cmd.slice(1)));
    }
    if (targetAddr !== null) emu.setRegisterValue('rip', targetAddr);
    emu.step();
    return runStopReply();
  }

  // Continue: `c`, `c<addr>`, `C<sig>[;<addr>]`, `vCont;c*`, `vCont;C*`
  if (
    cmd === 'c' ||
    (cmd.startsWith('c') && isStrictHex(stripThreadSuffix(cmd.slice(1)))) ||
    cmd.startsWith('C') ||
    cmd.startsWith('vCont;c') ||
    cmd.startsWith('vCont;C')
  ) {
    let targetAddr: bigint | null = null;
    if (cmd.startsWith('C')) {
      const semi = cmd.indexOf(';');
      if (semi >= 0) targetAddr = safeParseHexBigInt(cmd.slice(semi + 1));
    } else if (cmd.startsWith('c') && cmd.length > 1) {
      targetAddr = safeParseHexBigInt(stripThreadSuffix(cmd.slice(1)));
    }
    if (targetAddr !== null) emu.setRegisterValue('rip', targetAddr);
    emu.run(breakpoints, 200000, conditions);
    return runStopReply();
  }

  return '';
}
