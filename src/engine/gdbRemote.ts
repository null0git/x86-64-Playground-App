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
