/**
 * Modular Timing & Interrupt Devices:
 * - PIC (8259-style Programmable Interrupt Controller) at 0x520100..0x52010F
 * - PIT (3-channel Programmable Interval Timer) at 0x520110..0x52011F
 * - RTC (Settable Real-Time Clock with Alarms) at 0x520120..0x52013F (plus legacy mirror 0x5200B8..BA)
 */

import { DeviceStatusSummary, HardwareDevice, IRQ_BITS, RegisterDef } from './types';

function toBcd(v: number): number {
  const n = Math.max(0, Math.min(99, Math.floor(v)));
  return (((n / 10) | 0) << 4) | (n % 10);
}

function fromBcd(v: number): number {
  return ((v >> 4) & 0x0f) * 10 + (v & 0x0f);
}

export class PicDevice implements HardwareDevice {
  readonly id = 'pic';
  readonly name = 'PIC (8259 Interrupt Controller)';
  readonly category = 'timer-irq' as const;
  readonly baseOffset = 0x100;
  readonly size = 0x10;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'PIC_IRR', width: 8, access: 'RW', desc: 'Interrupt Request Register (write 1 to clear latch / W1C)' },
    { offset: 0x01, name: 'PIC_IMR', width: 8, access: 'RW', desc: 'Interrupt Mask Register (1=enabled, 0=masked; default 0xFF)' },
    { offset: 0x02, name: 'PIC_ISR', width: 8, access: 'R', desc: 'In-Service Register (currently servicing IRQ bits)' },
    { offset: 0x03, name: 'PIC_EOI', width: 8, access: 'W', desc: 'End-of-Interrupt command (0x20=generic EOI, or 0x60|irq)' },
    { offset: 0x04, name: 'PIC_VECTOR', width: 8, access: 'R', desc: 'Highest-priority pending vector (base + irq, or 0xFF if none)' },
    { offset: 0x05, name: 'PIC_BASE', width: 8, access: 'RW', desc: 'Interrupt vector base offset (default 0x20)' },
    { offset: 0x06, name: 'PIC_CTRL', width: 8, access: 'RW', desc: 'bit0=auto-EOI, bit1=priority rotate' },
    { offset: 0x07, name: 'PIC_COUNT', width: 8, access: 'R', desc: 'Total accepted IRQ count (mod 256)' },
    { offset: 0x08, name: 'PIC_LAST_IRQ', width: 8, access: 'R', desc: 'Most recently raised IRQ line (0..7, 0xFF=none)' },
    { offset: 0x09, name: 'PIC_ACK', width: 8, access: 'W', desc: 'Acknowledge highest pending IRR -> move into ISR' },
  ];

  public irr = 0; // Interrupt Request Register (raw pending unmasked lines)
  public imr = 0xff; // 1 = unmasked / enabled (matches existing irqMask convention!)
  public isr = 0; // In-Service Register
  public vectorBase = 0x20;
  public ctrl = 0;
  public irqCount = 0;
  public lastIrq = 0xff;

  private onEvent?: (msg: string, level?: 'info' | 'irq' | 'warn') => void;

  constructor(onEvent?: (msg: string, level?: 'info' | 'irq' | 'warn') => void) {
    this.onEvent = onEvent;
  }

  public raiseIrq(bit: number, source?: string): boolean {
    const b = bit & 7;
    const mask = 1 << b;
    // Respect mask! Only latch IRQ into IRR when enabled (IMR bit = 1)
    if ((this.imr & mask) === 0) {
      return false;
    }
    const newlySet = (this.irr & mask) === 0;
    this.irr |= mask;
    this.lastIrq = b;
    if (newlySet) {
      this.irqCount = (this.irqCount + 1) & 0xff;
      this.onEvent?.(`IRQ${b}${source ? ` (${source})` : ''} raised → vec 0x${(this.vectorBase + b).toString(16)}`, 'irq');
    }
    return true;
  }

  public ackHighest(): number {
    const active = this.irr & this.imr;
    if (active === 0) return 0xff;
    for (let i = 0; i < 8; i++) {
      if ((active & (1 << i)) !== 0) {
        this.irr &= ~(1 << i);
        if ((this.ctrl & 1) === 0) {
          this.isr |= 1 << i;
        }
        return this.vectorBase + i;
      }
    }
    return 0xff;
  }

  public getHighestPendingVector(): number {
    const active = this.irr & this.imr;
    for (let i = 0; i < 8; i++) {
      if ((active & (1 << i)) !== 0) return this.vectorBase + i;
    }
    return 0xff;
  }

  public eoi(cmd: number): void {
    if (cmd === 0x20 || cmd === 0xff) {
      for (let i = 0; i < 8; i++) {
        if ((this.isr & (1 << i)) !== 0) {
          this.isr &= ~(1 << i);
          break;
        }
      }
    } else if ((cmd & 0xe0) === 0x60) {
      const irq = cmd & 7;
      this.isr &= ~(1 << irq);
    } else {
      this.isr &= ~cmd;
    }
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return this.irr & 0xff;
      case 0x01: return this.imr & 0xff;
      case 0x02: return this.isr & 0xff;
      case 0x03: return 0;
      case 0x04: return this.getHighestPendingVector();
      case 0x05: return this.vectorBase & 0xff;
      case 0x06: return this.ctrl & 0xff;
      case 0x07: return this.irqCount & 0xff;
      case 0x08: return this.lastIrq & 0xff;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    switch (off) {
      case 0x00: this.irr &= ~b; break; // W1C
      case 0x01: this.imr = b; break;
      case 0x03: this.eoi(b); break;
      case 0x05: this.vectorBase = b; break;
      case 0x06: this.ctrl = b; break;
      case 0x09: this.ackHighest(); break;
      default: break;
    }
  }

  public reset(): void {
    this.irr = 0;
    this.imr = 0xff;
    this.isr = 0;
    this.vectorBase = 0x20;
    this.ctrl = 0;
    this.irqCount = 0;
    this.lastIrq = 0xff;
  }

  public getStatus(): DeviceStatusSummary {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `IRR=0x${this.irr.toString(16).padStart(2, '0')} IMR=0x${this.imr.toString(16).padStart(2, '0')} ISR=0x${this.isr.toString(16).padStart(2, '0')}`,
      active: (this.irr & this.imr) !== 0 || this.isr !== 0,
    };
  }
}

export class PitDevice implements HardwareDevice {
  readonly id = 'pit';
  readonly name = 'PIT (Programmable Interval Timer)';
  readonly category = 'timer-irq' as const;
  readonly baseOffset = 0x110;
  readonly size = 0x10;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'PIT_CH0_LO', width: 8, access: 'RW', desc: 'Channel 0 reload divisor low byte (IRQ1 timer)' },
    { offset: 0x01, name: 'PIT_CH0_HI', width: 8, access: 'RW', desc: 'Channel 0 reload divisor high byte' },
    { offset: 0x02, name: 'PIT_CH1_LO', width: 8, access: 'RW', desc: 'Channel 1 reload divisor low byte (general timer)' },
    { offset: 0x03, name: 'PIT_CH1_HI', width: 8, access: 'RW', desc: 'Channel 1 reload divisor high byte' },
    { offset: 0x04, name: 'PIT_CH2_LO', width: 8, access: 'RW', desc: 'Channel 2 reload divisor low byte (speaker gate)' },
    { offset: 0x05, name: 'PIT_CH2_HI', width: 8, access: 'RW', desc: 'Channel 2 reload divisor high byte' },
    { offset: 0x06, name: 'PIT_CTRL', width: 8, access: 'RW', desc: 'bit0=CH0 en, bit1=CH1 en, bit2=CH2 en, bit4=one-shot CH0' },
    { offset: 0x07, name: 'PIT_STATUS', width: 8, access: 'RW', desc: 'Terminal count flags (bit0..2); write 1 to clear' },
    { offset: 0x08, name: 'PIT_CNT0_LO', width: 8, access: 'R', desc: 'Channel 0 live counter low byte' },
    { offset: 0x09, name: 'PIT_CNT0_HI', width: 8, access: 'R', desc: 'Channel 0 live counter high byte' },
    { offset: 0x0a, name: 'PIT_TICKS_LO', width: 8, access: 'R', desc: 'Total CH0 terminal-count ticks low byte' },
    { offset: 0x0b, name: 'PIT_TICKS_HI', width: 8, access: 'R', desc: 'Total CH0 terminal-count ticks high byte' },
    { offset: 0x0c, name: 'PIT_CMD', width: 8, access: 'W', desc: '8253-compatible mode command byte (PIO 0x43)' },
  ];

  public reload: [number, number, number] = [64, 0, 0];
  public counter: [number, number, number] = [64, 0, 0];
  public ctrl = 0x01; // CH0 enabled by default for backward-compatible PIT ticks
  public status = 0;
  public ticks = 0;
  public lastCmd = 0;

  private onIrq: () => void;

  constructor(onIrq: () => void) {
    this.onIrq = onIrq;
  }

  public tick(): boolean {
    let ch0Fired = false;
    for (let ch = 0; ch < 3; ch++) {
      if ((this.ctrl & (1 << ch)) === 0) continue;
      if (this.reload[ch] === 0) continue;
      if (this.counter[ch] > 0) this.counter[ch]--;
      if (this.counter[ch] === 0) {
        this.status |= 1 << ch;
        if (ch === 0) {
          this.ticks = (this.ticks + 1) & 0xffff;
          ch0Fired = true;
          this.onIrq();
          if (this.ctrl & 0x10) {
            this.ctrl &= ~0x01; // one-shot
          } else {
            this.counter[0] = this.reload[0];
          }
        } else {
          this.counter[ch] = this.reload[ch];
        }
      }
    }
    return ch0Fired;
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return this.reload[0] & 0xff;
      case 0x01: return (this.reload[0] >> 8) & 0xff;
      case 0x02: return this.reload[1] & 0xff;
      case 0x03: return (this.reload[1] >> 8) & 0xff;
      case 0x04: return this.reload[2] & 0xff;
      case 0x05: return (this.reload[2] >> 8) & 0xff;
      case 0x06: return this.ctrl & 0xff;
      case 0x07: return this.status & 0xff;
      case 0x08: return this.counter[0] & 0xff;
      case 0x09: return (this.counter[0] >> 8) & 0xff;
      case 0x0a: return this.ticks & 0xff;
      case 0x0b: return (this.ticks >> 8) & 0xff;
      case 0x0c: return this.lastCmd & 0xff;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    switch (off) {
      case 0x00:
        this.reload[0] = (this.reload[0] & 0xff00) | b;
        this.counter[0] = this.reload[0];
        break;
      case 0x01:
        this.reload[0] = (this.reload[0] & 0x00ff) | (b << 8);
        this.counter[0] = this.reload[0];
        break;
      case 0x02:
        this.reload[1] = (this.reload[1] & 0xff00) | b;
        this.counter[1] = this.reload[1];
        break;
      case 0x03:
        this.reload[1] = (this.reload[1] & 0x00ff) | (b << 8);
        this.counter[1] = this.reload[1];
        break;
      case 0x04:
        this.reload[2] = (this.reload[2] & 0xff00) | b;
        this.counter[2] = this.reload[2];
        break;
      case 0x05:
        this.reload[2] = (this.reload[2] & 0x00ff) | (b << 8);
        this.counter[2] = this.reload[2];
        break;
      case 0x06:
        this.ctrl = b;
        break;
      case 0x07:
        this.status &= ~b;
        break;
      case 0x0c:
        this.lastCmd = b;
        break;
      default:
        break;
    }
  }

  public reset(): void {
    this.reload = [64, 0, 0];
    this.counter = [64, 0, 0];
    this.ctrl = 0x01;
    this.status = 0;
    this.ticks = 0;
    this.lastCmd = 0;
  }

  public getStatus(): DeviceStatusSummary {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `CH0=${this.reload[0]} cnt=${this.counter[0]} ticks=${this.ticks}`,
      irqBit: IRQ_BITS.PIT,
      active: (this.ctrl & 0x07) !== 0,
    };
  }
}

export class RtcDevice implements HardwareDevice {
  readonly id = 'rtc';
  readonly name = 'RTC (Real-Time Clock & Alarm)';
  readonly category = 'timer-irq' as const;
  readonly baseOffset = 0x120;
  readonly size = 0x20;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'RTC_SEC', width: 8, access: 'RW', desc: 'Seconds (0..59, writable to set offset)' },
    { offset: 0x01, name: 'RTC_MIN', width: 8, access: 'RW', desc: 'Minutes (0..59, writable to set offset)' },
    { offset: 0x02, name: 'RTC_HOUR', width: 8, access: 'RW', desc: 'Hours (0..23, writable to set offset)' },
    { offset: 0x03, name: 'RTC_DAY', width: 8, access: 'R', desc: 'Day of month (1..31)' },
    { offset: 0x04, name: 'RTC_MON', width: 8, access: 'R', desc: 'Month (1..12)' },
    { offset: 0x05, name: 'RTC_YEAR', width: 8, access: 'R', desc: 'Year offset from 2000' },
    { offset: 0x06, name: 'RTC_ALM_SEC', width: 8, access: 'RW', desc: 'Alarm seconds (0..59)' },
    { offset: 0x07, name: 'RTC_ALM_MIN', width: 8, access: 'RW', desc: 'Alarm minutes (0..59)' },
    { offset: 0x08, name: 'RTC_ALM_HOUR', width: 8, access: 'RW', desc: 'Alarm hours (0..23)' },
    { offset: 0x09, name: 'RTC_CTRL', width: 8, access: 'RW', desc: 'bit0=alarm en, bit1=BCD mode, bit2=freeze offset' },
    { offset: 0x0a, name: 'RTC_STATUS', width: 8, access: 'RW', desc: 'bit0=alarm fired (W1C)' },
  ];

  public offsetMs = 0;
  public frozenDate: Date | null = null;
  public alarmHour = 0;
  public alarmMin = 0;
  public alarmSec = 0;
  public ctrl = 0; // bit0=alarmEn, bit1=bcd, bit2=frozen
  public status = 0; // bit0=alarmFired
  private lastAlarmKey = '';
  private onAlarm: () => void;

  constructor(onAlarm: () => void) {
    this.onAlarm = onAlarm;
  }

  public getNow(): Date {
    if (this.ctrl & 0x04 && this.frozenDate) return this.frozenDate;
    return new Date(Date.now() + this.offsetMs);
  }

  private fmt(v: number): number {
    return this.ctrl & 0x02 ? toBcd(v) : v;
  }

  private parse(v: number): number {
    return this.ctrl & 0x02 ? fromBcd(v) : v;
  }

  public tick(): void {
    if ((this.ctrl & 0x01) === 0) return;
    const now = this.getNow();
    const h = now.getHours();
    const m = now.getMinutes();
    const s = now.getSeconds();
    if (h === this.alarmHour && m === this.alarmMin && s === this.alarmSec) {
      const key = `${now.toDateString()}-${h}:${m}:${s}`;
      if (this.lastAlarmKey !== key) {
        this.lastAlarmKey = key;
        this.status |= 0x01;
        this.onAlarm();
      }
    }
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    const now = this.getNow();
    switch (off) {
      case 0x00: return this.fmt(now.getSeconds());
      case 0x01: return this.fmt(now.getMinutes());
      case 0x02: return this.fmt(now.getHours());
      case 0x03: return this.fmt(now.getDate());
      case 0x04: return this.fmt(now.getMonth() + 1);
      case 0x05: return this.fmt(now.getFullYear() % 100);
      case 0x06: return this.fmt(this.alarmSec);
      case 0x07: return this.fmt(this.alarmMin);
      case 0x08: return this.fmt(this.alarmHour);
      case 0x09: return this.ctrl & 0xff;
      case 0x0a: return this.status & 0xff;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    const now = this.getNow();
    switch (off) {
      case 0x00: {
        const next = new Date(now.getTime());
        next.setSeconds(Math.min(59, this.parse(b)));
        this.offsetMs = next.getTime() - Date.now();
        if (this.ctrl & 0x04) this.frozenDate = next;
        break;
      }
      case 0x01: {
        const next = new Date(now.getTime());
        next.setMinutes(Math.min(59, this.parse(b)));
        this.offsetMs = next.getTime() - Date.now();
        if (this.ctrl & 0x04) this.frozenDate = next;
        break;
      }
      case 0x02: {
        const next = new Date(now.getTime());
        next.setHours(Math.min(23, this.parse(b)));
        this.offsetMs = next.getTime() - Date.now();
        if (this.ctrl & 0x04) this.frozenDate = next;
        break;
      }
      case 0x06: this.alarmSec = Math.min(59, this.parse(b)); this.lastAlarmKey = ''; break;
      case 0x07: this.alarmMin = Math.min(59, this.parse(b)); this.lastAlarmKey = ''; break;
      case 0x08: this.alarmHour = Math.min(23, this.parse(b)); this.lastAlarmKey = ''; break;
      case 0x09: {
        const wasFrozen = (this.ctrl & 0x04) !== 0;
        this.ctrl = b;
        if ((b & 0x04) && !wasFrozen) this.frozenDate = new Date(Date.now() + this.offsetMs);
        else if (!(b & 0x04)) this.frozenDate = null;
        break;
      }
      case 0x0a: this.status &= ~b; break;
      default: break;
    }
    this.tick();
  }

  public reset(): void {
    this.offsetMs = 0;
    this.frozenDate = null;
    this.alarmHour = 0;
    this.alarmMin = 0;
    this.alarmSec = 0;
    this.ctrl = 0;
    this.status = 0;
    this.lastAlarmKey = '';
  }

  public getStatus(): DeviceStatusSummary {
    const d = this.getNow();
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${this.ctrl & 1 ? ` ALM ${pad(this.alarmHour)}:${pad(this.alarmMin)}:${pad(this.alarmSec)}` : ''}`,
      irqBit: IRQ_BITS.RTC,
      active: (this.status & 1) !== 0 || (this.ctrl & 1) !== 0,
    };
  }
}
