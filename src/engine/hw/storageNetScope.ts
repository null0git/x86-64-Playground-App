/**
 * Modular Oscilloscope/Waveform Generator, Virtual SD Card & Ethernet Controller:
 * - Oscilloscope & WaveGen control at 0x520180..0x52019F (256B sample buffer at 0x520C00..0x520CFF)
 * - Virtual SD Card control at 0x520200..0x52021F (512B sector window at 0x520800..0x5209FF)
 * - Ethernet Controller control at 0x520220..0x52023F (256B TX at 0x520A00..0x520AFF, RX at 0x520B00..0x520BFF)
 */

import {
  DeviceStatusSummary,
  ETH_RX_SIZE,
  ETH_TX_SIZE,
  HardwareDevice,
  IRQ_BITS,
  RegisterDef,
  SCOPE_WIN_SIZE,
  SD_WIN_SIZE,
} from './types';

export class ScopeWaveGenDevice implements HardwareDevice {
  readonly id = 'scope';
  readonly name = 'Oscilloscope & Waveform Generator';
  readonly category = 'scope' as const;
  readonly baseOffset = 0x180;
  readonly size = 0x20;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'GEN_WAVE', width: 8, access: 'RW', desc: '0=Sine, 1=Square, 2=Triangle, 3=Sawtooth, 4=Noise' },
    { offset: 0x01, name: 'GEN_FREQ_LO', width: 8, access: 'RW', desc: 'Generator frequency low byte (Hz)' },
    { offset: 0x02, name: 'GEN_FREQ_HI', width: 8, access: 'RW', desc: 'Generator frequency high byte (Hz)' },
    { offset: 0x03, name: 'GEN_AMP', width: 8, access: 'RW', desc: 'Generator amplitude (0..127)' },
    { offset: 0x04, name: 'GEN_OFFSET', width: 8, access: 'RW', desc: 'DC offset (default 128)' },
    { offset: 0x05, name: 'GEN_CTRL', width: 8, access: 'RW', desc: 'bit0=generator enable, bit1=scope run, bit2=capture now' },
    { offset: 0x06, name: 'SCOPE_TIMEBASE', width: 8, access: 'RW', desc: 'Timebase divider (1..16)' },
    { offset: 0x07, name: 'SCOPE_TRIG_LVL', width: 8, access: 'RW', desc: 'Trigger threshold level (0..255)' },
    { offset: 0x08, name: 'SCOPE_TRIG_MODE', width: 8, access: 'RW', desc: '0=auto, 1=rising edge, 2=falling edge' },
    { offset: 0x09, name: 'SCOPE_STATUS', width: 8, access: 'R', desc: 'bit0=triggered, bit1=buffer ready' },
    { offset: 0x0a, name: 'SCOPE_VMIN', width: 8, access: 'R', desc: 'Minimum sample value in window' },
    { offset: 0x0b, name: 'SCOPE_VMAX', width: 8, access: 'R', desc: 'Maximum sample value in window' },
    { offset: 0x0c, name: 'SCOPE_VPP', width: 8, access: 'R', desc: 'Peak-to-peak amplitude (VMAX - VMIN)' },
  ];

  public genWave = 0;
  public genFreq = 440;
  public genAmp = 96;
  public genOffset = 128;
  public ctrl = 0x03; // gen on, scope run
  public timebase = 1;
  public trigLevel = 128;
  public trigMode = 0;
  public triggered = false;
  public samples = new Uint8Array(SCOPE_WIN_SIZE).fill(128);
  private phase = 0;
  private vmin = 128;
  private vmax = 128;

  constructor() {
    this.capture();
  }

  public sampleValue(t: number): number {
    const p = t - Math.floor(t);
    let n = 0;
    switch (this.genWave) {
      case 0: n = Math.sin(p * Math.PI * 2); break;
      case 1: n = p < 0.5 ? 1 : -1; break;
      case 2: n = p < 0.5 ? p * 4 - 1 : 3 - p * 4; break;
      case 3: n = p * 2 - 1; break;
      case 4: n = Math.sin(t * 97.3) * 0.5 + Math.cos(t * 41.7) * 0.5; break;
      default: n = 0;
    }
    return Math.max(0, Math.min(255, Math.round(this.genOffset + n * this.genAmp)));
  }

  public capture(): void {
    const tb = Math.max(1, Math.min(16, this.timebase));
    const freqScale = Math.max(1, this.genFreq / 110);
    let lo = 255;
    let hi = 0;
    let trigHit = this.trigMode === 0;
    let prev = this.sampleValue(this.phase);
    for (let i = 0; i < SCOPE_WIN_SIZE; i++) {
      const t = this.phase + (i / SCOPE_WIN_SIZE) * freqScale * tb;
      const v = this.sampleValue(t);
      if (this.trigMode === 1 && prev < this.trigLevel && v >= this.trigLevel) trigHit = true;
      if (this.trigMode === 2 && prev > this.trigLevel && v <= this.trigLevel) trigHit = true;
      prev = v;
      this.samples[i] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    this.triggered = trigHit;
    this.vmin = lo;
    this.vmax = hi;
    this.phase = (this.phase + 0.08) % 1000;
  }

  public tick(stepNum: number): void {
    if ((this.ctrl & 0x03) === 0x03 && stepNum % 16 === 0) {
      this.capture();
    }
  }

  public readWindow(off: number): number {
    return off >= 0 && off < SCOPE_WIN_SIZE ? this.samples[off] : 0;
  }

  public writeWindow(off: number, val: number): void {
    if (off >= 0 && off < SCOPE_WIN_SIZE) {
      this.samples[off] = val & 0xff;
    }
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return this.genWave;
      case 0x01: return this.genFreq & 0xff;
      case 0x02: return (this.genFreq >> 8) & 0xff;
      case 0x03: return this.genAmp;
      case 0x04: return this.genOffset;
      case 0x05: return this.ctrl;
      case 0x06: return this.timebase;
      case 0x07: return this.trigLevel;
      case 0x08: return this.trigMode;
      case 0x09: return (this.triggered ? 1 : 0) | 2;
      case 0x0a: return this.vmin;
      case 0x0b: return this.vmax;
      case 0x0c: return Math.max(0, this.vmax - this.vmin);
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    switch (off) {
      case 0x00: this.genWave = b % 5; this.capture(); break;
      case 0x01: this.genFreq = (this.genFreq & 0xff00) | b; this.capture(); break;
      case 0x02: this.genFreq = (this.genFreq & 0x00ff) | (b << 8); this.capture(); break;
      case 0x03: this.genAmp = Math.min(127, b); this.capture(); break;
      case 0x04: this.genOffset = b; this.capture(); break;
      case 0x05:
        this.ctrl = b & 0x03;
        if (b & 0x04) this.capture();
        break;
      case 0x06: this.timebase = Math.max(1, Math.min(16, b)); this.capture(); break;
      case 0x07: this.trigLevel = b; this.capture(); break;
      case 0x08: this.trigMode = b % 3; this.capture(); break;
      default: break;
    }
  }

  public reset(): void {
    this.genWave = 0;
    this.genFreq = 440;
    this.genAmp = 96;
    this.genOffset = 128;
    this.ctrl = 0x03;
    this.timebase = 1;
    this.trigLevel = 128;
    this.trigMode = 0;
    this.phase = 0;
    this.capture();
  }

  public getStatus(): DeviceStatusSummary {
    const waves = ['SIN', 'SQ', 'TRI', 'SAW', 'NOISE'];
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `${waves[this.genWave]} ${this.genFreq}Hz Vpp=${this.vmax - this.vmin}`,
      active: (this.ctrl & 0x03) !== 0,
    };
  }
}

export class SdCardDevice implements HardwareDevice {
  readonly id = 'sd';
  readonly name = 'Virtual SD Card (32KB, 64 Sectors)';
  readonly category = 'storage-net' as const;
  readonly baseOffset = 0x200;
  readonly size = 0x20;
  readonly sectorCount = 64;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'SD_LBA_LO', width: 8, access: 'RW', desc: 'Target sector LBA (0..63)' },
    { offset: 0x01, name: 'SD_CMD', width: 8, access: 'W', desc: '1=READ sector->0x520800, 2=WRITE 0x520800->sector, 3=ERASE, 4=INFO' },
    { offset: 0x02, name: 'SD_STATUS', width: 8, access: 'R', desc: 'bit0=present, bit1=ready, bit2=error' },
    { offset: 0x03, name: 'SD_SECTORS', width: 8, access: 'R', desc: 'Total available sectors (64)' },
    { offset: 0x04, name: 'SD_CRC', width: 8, access: 'R', desc: 'Simple XOR checksum of active 512B buffer' },
    { offset: 0x05, name: 'SD_READ_CNT', width: 8, access: 'R', desc: 'Completed sector reads (mod 256)' },
    { offset: 0x06, name: 'SD_WRITE_CNT', width: 8, access: 'R', desc: 'Completed sector writes (mod 256)' },
  ];

  public lba = 0;
  public status = 0x03; // present + ready
  public readCount = 0;
  public writeCount = 0;
  public buffer = new Uint8Array(SD_WIN_SIZE);
  public storage = new Uint8Array(this.sectorCount * SD_WIN_SIZE);
  private onEvent?: (msg: string, level?: 'info' | 'warn') => void;

  constructor(onEvent?: (msg: string, level?: 'info' | 'warn') => void) {
    this.onEvent = onEvent;
    this.seedBootSector();
  }

  private seedBootSector(): void {
    const hdr = 'X86-64 PLAYGROUND SD VOLUME v1\n';
    for (let i = 0; i < hdr.length; i++) this.storage[i] = hdr.charCodeAt(i);
    this.storage[510] = 0x55;
    this.storage[511] = 0xaa;
  }

  public computeCrc(): number {
    let x = 0;
    for (let i = 0; i < SD_WIN_SIZE; i++) x ^= this.buffer[i];
    return x & 0xff;
  }

  public execCmd(cmd: number): void {
    if (this.lba >= this.sectorCount) {
      this.status = 0x07; // error
      this.onEvent?.(`SD invalid LBA ${this.lba}`, 'warn');
      return;
    }
    const base = this.lba * SD_WIN_SIZE;
    if (cmd === 1) {
      this.buffer.set(this.storage.subarray(base, base + SD_WIN_SIZE));
      this.readCount = (this.readCount + 1) & 0xff;
      this.status = 0x03;
      this.onEvent?.(`SD READ sector ${this.lba} (CRC 0x${this.computeCrc().toString(16)})`, 'info');
    } else if (cmd === 2) {
      this.storage.set(this.buffer, base);
      this.writeCount = (this.writeCount + 1) & 0xff;
      this.status = 0x03;
      this.onEvent?.(`SD WRITE sector ${this.lba} (CRC 0x${this.computeCrc().toString(16)})`, 'info');
    } else if (cmd === 3) {
      this.storage.fill(0, base, base + SD_WIN_SIZE);
      this.buffer.fill(0);
      this.status = 0x03;
      this.onEvent?.(`SD ERASE sector ${this.lba}`, 'info');
    } else if (cmd === 4) {
      this.buffer.fill(0);
      const sig = 'PGSD';
      for (let i = 0; i < sig.length; i++) this.buffer[i] = sig.charCodeAt(i);
      this.buffer[4] = this.sectorCount;
      this.status = 0x03;
    }
  }

  public readWindow(off: number): number {
    return off >= 0 && off < SD_WIN_SIZE ? this.buffer[off] : 0;
  }

  public writeWindow(off: number, val: number): void {
    if (off >= 0 && off < SD_WIN_SIZE) this.buffer[off] = val & 0xff;
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return this.lba;
      case 0x02: return this.status;
      case 0x03: return this.sectorCount;
      case 0x04: return this.computeCrc();
      case 0x05: return this.readCount;
      case 0x06: return this.writeCount;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    if (off === 0x00) this.lba = b;
    else if (off === 0x01) this.execCmd(b);
  }

  public reset(): void {
    this.lba = 0;
    this.status = 0x03;
    this.readCount = 0;
    this.writeCount = 0;
    this.buffer.fill(0);
    this.storage.fill(0);
    this.seedBootSector();
  }

  public getStatus(): DeviceStatusSummary {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `LBA ${this.lba}/${this.sectorCount - 1} · R=${this.readCount} W=${this.writeCount}`,
      active: this.readCount > 0 || this.writeCount > 0,
    };
  }
}

export interface EthFrameLog {
  id: number;
  dir: 'TX' | 'RX';
  len: number;
  preview: string;
}

export class EthernetDevice implements HardwareDevice {
  readonly id = 'eth';
  readonly name = 'Ethernet Controller (Loopback MAC)';
  readonly category = 'storage-net' as const;
  readonly baseOffset = 0x220;
  readonly size = 0x20;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'ETH_MAC0', width: 8, access: 'RW', desc: 'MAC address byte 0' },
    { offset: 0x01, name: 'ETH_MAC1', width: 8, access: 'RW', desc: 'MAC address byte 1' },
    { offset: 0x02, name: 'ETH_MAC2', width: 8, access: 'RW', desc: 'MAC address byte 2' },
    { offset: 0x03, name: 'ETH_MAC3', width: 8, access: 'RW', desc: 'MAC address byte 3' },
    { offset: 0x04, name: 'ETH_MAC4', width: 8, access: 'RW', desc: 'MAC address byte 4' },
    { offset: 0x05, name: 'ETH_MAC5', width: 8, access: 'RW', desc: 'MAC address byte 5' },
    { offset: 0x06, name: 'ETH_STATUS', width: 8, access: 'R', desc: 'bit0=link up, bit1=RX frame ready' },
    { offset: 0x07, name: 'ETH_CTRL', width: 8, access: 'RW', desc: 'bit0=link enable, bit1=loopback mode' },
    { offset: 0x08, name: 'ETH_TX_LEN', width: 8, access: 'RW', desc: 'TX frame length (0..255; buffer 0x520A00)' },
    { offset: 0x09, name: 'ETH_RX_LEN', width: 8, access: 'R', desc: 'RX frame length (buffer 0x520B00)' },
    { offset: 0x0a, name: 'ETH_CMD', width: 8, access: 'W', desc: '1=SEND TX frame, 2=CLEAR RX ready' },
    { offset: 0x0b, name: 'ETH_TX_CNT', width: 8, access: 'R', desc: 'TX packet count (mod 256)' },
    { offset: 0x0c, name: 'ETH_RX_CNT', width: 8, access: 'R', desc: 'RX packet count (mod 256)' },
  ];

  public mac: [number, number, number, number, number, number] = [0x02, 0x58, 0x36, 0x34, 0x00, 0x01];
  public ctrl = 0x03; // link up + loopback enabled
  public txLen = 0;
  public rxLen = 0;
  public rxReady = false;
  public txCount = 0;
  public rxCount = 0;
  public txBuf = new Uint8Array(ETH_TX_SIZE);
  public rxBuf = new Uint8Array(ETH_RX_SIZE);
  public frameLog: EthFrameLog[] = [];
  private nextFrameId = 1;
  private onRxIrq: () => void;
  private onEvent?: (msg: string, level?: 'info' | 'irq') => void;

  constructor(onRxIrq: () => void, onEvent?: (msg: string, level?: 'info' | 'irq') => void) {
    this.onRxIrq = onRxIrq;
    this.onEvent = onEvent;
  }

  private formatPreview(buf: Uint8Array, len: number): string {
    const n = Math.min(len, 16);
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(buf[i].toString(16).padStart(2, '0'));
    return out.join(' ') + (len > 16 ? '…' : '');
  }

  public sendTx(): void {
    if ((this.ctrl & 0x01) === 0 || this.txLen === 0) return;
    const len = Math.min(this.txLen, ETH_TX_SIZE);
    this.txCount = (this.txCount + 1) & 0xff;
    this.frameLog.unshift({ id: this.nextFrameId++, dir: 'TX', len, preview: this.formatPreview(this.txBuf, len) });
    if (this.frameLog.length > 20) this.frameLog.pop();
    this.onEvent?.(`ETH TX ${len}B`, 'info');
    if (this.ctrl & 0x02) {
      this.rxBuf.set(this.txBuf.subarray(0, len));
      this.rxLen = len;
      this.rxReady = true;
      this.rxCount = (this.rxCount + 1) & 0xff;
      this.frameLog.unshift({ id: this.nextFrameId++, dir: 'RX', len, preview: this.formatPreview(this.rxBuf, len) });
      if (this.frameLog.length > 20) this.frameLog.pop();
      this.onRxIrq();
    }
  }

  public injectRx(bytes: Uint8Array): void {
    const len = Math.min(bytes.length, ETH_RX_SIZE);
    this.rxBuf.fill(0);
    this.rxBuf.set(bytes.subarray(0, len));
    this.rxLen = len;
    this.rxReady = len > 0;
    if (len > 0) {
      this.rxCount = (this.rxCount + 1) & 0xff;
      this.frameLog.unshift({ id: this.nextFrameId++, dir: 'RX', len, preview: this.formatPreview(this.rxBuf, len) });
      if (this.frameLog.length > 20) this.frameLog.pop();
      this.onRxIrq();
    }
  }

  public readTxWindow(off: number): number {
    return off >= 0 && off < ETH_TX_SIZE ? this.txBuf[off] : 0;
  }

  public writeTxWindow(off: number, val: number): void {
    if (off >= 0 && off < ETH_TX_SIZE) this.txBuf[off] = val & 0xff;
  }

  public readRxWindow(off: number): number {
    return off >= 0 && off < ETH_RX_SIZE ? this.rxBuf[off] : 0;
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    if (off >= 0 && off <= 5) return this.mac[off];
    switch (off) {
      case 0x06: return ((this.ctrl & 0x01) ? 1 : 0) | (this.rxReady ? 2 : 0);
      case 0x07: return this.ctrl;
      case 0x08: return this.txLen;
      case 0x09: return this.rxLen;
      case 0x0b: return this.txCount;
      case 0x0c: return this.rxCount;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    if (off >= 0 && off <= 5) {
      this.mac[off] = b;
      return;
    }
    switch (off) {
      case 0x07: this.ctrl = b & 0x03; break;
      case 0x08: this.txLen = b; break;
      case 0x0a:
        if (b === 1) this.sendTx();
        else if (b === 2) { this.rxReady = false; this.rxLen = 0; }
        break;
      default: break;
    }
  }

  public reset(): void {
    this.mac = [0x02, 0x58, 0x36, 0x34, 0x00, 0x01];
    this.ctrl = 0x03;
    this.txLen = 0;
    this.rxLen = 0;
    this.rxReady = false;
    this.txCount = 0;
    this.rxCount = 0;
    this.txBuf.fill(0);
    this.rxBuf.fill(0);
    this.frameLog = [];
  }

  public getStatus(): DeviceStatusSummary {
    const macStr = this.mac.map((m) => m.toString(16).padStart(2, '0')).join(':');
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `${(this.ctrl & 1) ? 'UP' : 'DOWN'} ${macStr} TX=${this.txCount} RX=${this.rxCount}`,
      irqBit: IRQ_BITS.ETH,
      active: this.rxReady || this.txCount > 0,
    };
  }
}
