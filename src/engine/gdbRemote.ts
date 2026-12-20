/**
 * GDB Remote Serial Protocol (RSP) helpers for WebSocket bridges (e.g. websockify)
 * and direct TCP connections via the native Tauri backend.
 */
export function buildRspPacket(payload: string): string {
  let sum = 0;
  for (let i = 0; i < payload.length; i++) {
    sum = (sum + payload.charCodeAt(i)) & 0xff;
  }
  return `$${payload}#${sum.toString(16).padStart(2, '0')}`;
}

export function extractRspPayload(raw: string): string {
  const start = raw.indexOf('$');
  const end = raw.lastIndexOf('#');
  if (start >= 0 && end > start) {
    return raw.slice(start + 1, end);
  }
  return raw.trim();
}

export function parseX86_64GdbRegs(hexPayload: string): Record<string, string> {
  const names = [
    'rax', 'rbx', 'rcx', 'rdx', 'rsi', 'rdi', 'rbp', 'rsp',
    'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15', 'rip',
  ];
  const out: Record<string, string> = {};
  const clean = hexPayload.replace(/[^0-9a-fA-F]/g, '');
  for (let i = 0; i < names.length; i++) {
    const chunk = clean.slice(i * 16, i * 16 + 16);
    if (chunk.length < 16) break;
    // Little-endian byte swap to human-readable hex
    const bytes: string[] = [];
    for (let b = 14; b >= 0; b -= 2) bytes.push(chunk.slice(b, b + 2));
    out[names[i]] = '0x' + bytes.join('');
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
          const end = this.buffer.lastIndexOf('#');
          if (end >= 0 && this.buffer.length >= end + 3) {
            const full = this.buffer;
            this.buffer = '';
            ws.send('+');
            if (this.pendingResolve) {
              const fn = this.pendingResolve;
              this.pendingResolve = null;
              fn(full);
            } else {
              onLog(`← ${full}`);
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
    this.pendingResolve = null;
  }
}

import type { X64Emulator } from './emulator';
import type { CompiledProgram, RegisterName } from './types';

export const GDB_X86_64_REGS: (RegisterName | 'eflags' | 'cs' | 'ss' | 'ds' | 'es' | 'fs' | 'gs')[] = [
  'rax', 'rbx', 'rcx', 'rdx', 'rsi', 'rdi', 'rbp', 'rsp',
  'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15',
  'rip', 'eflags', 'cs', 'ss', 'ds', 'es', 'fs', 'gs',
];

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

  if (cmd === 'g') {
    const s = emu.getSnapshot();
    let hex = '';
    for (const r of GDB_X86_64_REGS) {
      if (r === 'eflags') hex += u32ToLeHex(Number(s.rflagsValue & 0xffffffffn));
      else if (r === 'cs') hex += u32ToLeHex(0x33);
      else if (r === 'ss' || r === 'ds' || r === 'es') hex += u32ToLeHex(0x2b);
      else if (r === 'fs' || r === 'gs') hex += u32ToLeHex(0);
      else hex += u64ToLeHex(s.regs[r]);
    }
    return hex;
  }

  if (cmd.startsWith('G')) {
    const data = cmd.slice(1);
    let pos = 0;
    for (const r of GDB_X86_64_REGS) {
      const width = r === 'eflags' || r === 'cs' || r === 'ss' || r === 'ds' || r === 'es' || r === 'fs' || r === 'gs' ? 8 : 16;
      if (pos + width > data.length) break;
      const chunk = data.slice(pos, pos + width);
      pos += width;
      if (width === 16) emu.setRegisterValue(r as RegisterName, leHexToBigInt(chunk));
    }
    return 'OK';
  }

  if (cmd.startsWith('p')) {
    const idx = parseInt(cmd.slice(1), 16);
    const r = GDB_X86_64_REGS[idx];
    if (!r) return '0000000000000000';
    const s = emu.getSnapshot();
    if (r === 'eflags') return u32ToLeHex(Number(s.rflagsValue & 0xffffffffn));
    if (r === 'cs') return u32ToLeHex(0x33);
    if (r === 'ss' || r === 'ds' || r === 'es') return u32ToLeHex(0x2b);
    if (r === 'fs' || r === 'gs') return u32ToLeHex(0);
    return u64ToLeHex(s.regs[r]);
  }

  if (cmd.startsWith('P')) {
    const eq = cmd.indexOf('=');
    if (eq < 0) return 'E01';
    const idx = parseInt(cmd.slice(1, eq), 16);
    const val = leHexToBigInt(cmd.slice(eq + 1));
    const r = GDB_X86_64_REGS[idx];
    if (!r || r === 'eflags' || r === 'cs' || r === 'ss' || r === 'ds' || r === 'es' || r === 'fs' || r === 'gs') {
      return 'OK';
    }
    emu.setRegisterValue(r, val);
    return 'OK';
  }

  if (cmd.startsWith('m')) {
    const [addrHex, lenHex] = cmd.slice(1).split(',');
    const addr = BigInt('0x' + (addrHex || '0'));
    const len = Math.min(4096, Math.max(0, parseInt(lenHex || '0', 16)));
    const bytes = emu.readBytes(addr, len);
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  if (cmd.startsWith('M')) {
    const [meta, hexData] = cmd.slice(1).split(':');
    const [addrHex] = (meta || '').split(',');
    const addr = BigInt('0x' + (addrHex || '0'));
    const clean = hexData || '';
    for (let i = 0; i + 1 < clean.length; i += 2) {
      const b = parseInt(clean.slice(i, i + 2), 16);
      if (!Number.isNaN(b)) emu.patchByte(addr + BigInt(i / 2), b);
    }
    return 'OK';
  }

  if (cmd.startsWith('Z0,') || cmd.startsWith('z0,')) {
    const isAdd = cmd[0] === 'Z';
    const addrHex = cmd.slice(3).split(',')[0];
    const addr = BigInt('0x' + (addrHex || '0'));
    const instr = program?.instructions.find((x) => x.address === addr);
    if (instr && onUpdateBp) {
      const next = new Set(breakpoints);
      if (isAdd) next.add(instr.sourceLine);
      else next.delete(instr.sourceLine);
      onUpdateBp(next);
    }
    return 'OK';
  }

  if (cmd === 's' || cmd.startsWith('vCont;s')) {
    emu.step();
    const s = emu.getSnapshot();
    if (s.status === 'exited') {
      return `W${((s.exitCode ?? 0) & 0xff).toString(16).padStart(2, '0')}`;
    }
    return 'S05';
  }

  if (cmd === 'c' || cmd.startsWith('vCont;c')) {
    emu.run(breakpoints, 200000, conditions);
    const s = emu.getSnapshot();
    if (s.status === 'exited') {
      return `W${((s.exitCode ?? 0) & 0xff).toString(16).padStart(2, '0')}`;
    }
    return 'S05';
  }

  return '';
}
