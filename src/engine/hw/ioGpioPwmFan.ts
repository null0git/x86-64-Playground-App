/**
 * Modular I/O Expansion, PWM Bank, Cooling Fan & Programmable Speaker:
 * - GPIO Expansion (Ports A & B) at 0x520140..0x52015F
 * - PWM Controller Bank (4 extra channels CH0..CH3) at 0x520160..0x52017F
 * - Cooling Fan w/ RPM Feedback at 0x5201C0..0x5201CF
 * - Programmable Speaker & Tone Queue at 0x5201D0..0x5201DF
 */

import { DeviceStatusSummary, HardwareDevice, IRQ_BITS, RegisterDef } from './types';

export class GpioDevice implements HardwareDevice {
  readonly id = 'gpio';
  readonly name = 'GPIO Expansion Controller (Port A/B)';
  readonly category = 'io-pwm' as const;
  readonly baseOffset = 0x140;
  readonly size = 0x20;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'GPIO_DDRA', width: 8, access: 'RW', desc: 'Port A direction (1=output, 0=input)' },
    { offset: 0x01, name: 'GPIO_OUTA', width: 8, access: 'RW', desc: 'Port A output latch' },
    { offset: 0x02, name: 'GPIO_INA', width: 8, access: 'R', desc: 'Port A live pin state (OUT where DDR=1, EXT where DDR=0)' },
    { offset: 0x03, name: 'GPIO_DDRB', width: 8, access: 'RW', desc: 'Port B direction (1=output, 0=input)' },
    { offset: 0x04, name: 'GPIO_OUTB', width: 8, access: 'RW', desc: 'Port B output latch' },
    { offset: 0x05, name: 'GPIO_INB', width: 8, access: 'R', desc: 'Port B live pin state' },
    { offset: 0x06, name: 'GPIO_INT_EN', width: 8, access: 'RW', desc: 'Port A pin interrupt enable mask' },
    { offset: 0x07, name: 'GPIO_INT_EDGE', width: 8, access: 'RW', desc: 'Port A edge select (1=rising, 0=falling)' },
    { offset: 0x08, name: 'GPIO_INT_FLAG', width: 8, access: 'W1C', desc: 'Port A interrupt flags (write 1 to clear)' },
  ];

  public ddrA = 0;
  public outA = 0;
  public extInA = 0;
  public ddrB = 0;
  public outB = 0;
  public extInB = 0;
  public intEn = 0;
  public intEdge = 0xff; // 1 = rising
  public intFlag = 0;
  private onIrq: () => void;

  constructor(onIrq: () => void) {
    this.onIrq = onIrq;
  }

  public getEffectiveA(): number {
    return ((this.outA & this.ddrA) | (this.extInA & ~this.ddrA)) & 0xff;
  }

  public getEffectiveB(): number {
    return ((this.outB & this.ddrB) | (this.extInB & ~this.ddrB)) & 0xff;
  }

  public setExternalPinA(pin: number, high: boolean): void {
    const bit = 1 << (pin & 7);
    const prev = this.getEffectiveA();
    this.extInA = high ? (this.extInA | bit) : (this.extInA & ~bit);
    const next = this.getEffectiveA();
    const rising = (~prev & next) & bit;
    const falling = (prev & ~next) & bit;
    const matched = (this.intEdge & bit) ? rising : falling;
    if (matched && (this.intEn & bit)) {
      this.intFlag |= bit;
      this.onIrq();
    }
  }

  public setExternalPinB(pin: number, high: boolean): void {
    const bit = 1 << (pin & 7);
    this.extInB = high ? (this.extInB | bit) : (this.extInB & ~bit);
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return this.ddrA;
      case 0x01: return this.outA;
      case 0x02: return this.getEffectiveA();
      case 0x03: return this.ddrB;
      case 0x04: return this.outB;
      case 0x05: return this.getEffectiveB();
      case 0x06: return this.intEn;
      case 0x07: return this.intEdge;
      case 0x08: return this.intFlag;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    switch (off) {
      case 0x00: this.ddrA = b; break;
      case 0x01: this.outA = b; break;
      case 0x03: this.ddrB = b; break;
      case 0x04: this.outB = b; break;
      case 0x06: this.intEn = b; break;
      case 0x07: this.intEdge = b; break;
      case 0x08: this.intFlag &= ~b; break;
      default: break;
    }
  }

  public reset(): void {
    this.ddrA = 0;
    this.outA = 0;
    this.extInA = 0;
    this.ddrB = 0;
    this.outB = 0;
    this.extInB = 0;
    this.intEn = 0;
    this.intEdge = 0xff;
    this.intFlag = 0;
  }

  public getStatus(): DeviceStatusSummary {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `PA=0x${this.getEffectiveA().toString(16).padStart(2, '0')} PB=0x${this.getEffectiveB().toString(16).padStart(2, '0')}`,
      irqBit: IRQ_BITS.GPIO,
      active: this.getEffectiveA() !== 0 || this.getEffectiveB() !== 0 || this.intFlag !== 0,
    };
  }
}

export interface PwmChannelState {
  enabled: boolean;
  duty: number; // 0..255
  freq: number; // Hz
  phase: number; // 0..255
  outputHigh: boolean;
}

export class PwmBankDevice implements HardwareDevice {
  readonly id = 'pwm';
  readonly name = 'PWM Controller Bank (CH0–CH3)';
  readonly category = 'io-pwm' as const;
  readonly baseOffset = 0x160;
  readonly size = 0x20;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'PWM0_CTRL', width: 8, access: 'RW', desc: 'CH0 bit0=enable, bit7=output state (R)' },
    { offset: 0x01, name: 'PWM0_DUTY', width: 8, access: 'RW', desc: 'CH0 duty cycle (0..255)' },
    { offset: 0x02, name: 'PWM0_FREQ_LO', width: 8, access: 'RW', desc: 'CH0 frequency low byte (Hz)' },
    { offset: 0x03, name: 'PWM0_FREQ_HI', width: 8, access: 'RW', desc: 'CH0 frequency high byte (Hz)' },
    { offset: 0x04, name: 'PWM1_CTRL', width: 8, access: 'RW', desc: 'CH1 control' },
    { offset: 0x05, name: 'PWM1_DUTY', width: 8, access: 'RW', desc: 'CH1 duty cycle' },
    { offset: 0x06, name: 'PWM1_FREQ_LO', width: 8, access: 'RW', desc: 'CH1 frequency low byte' },
    { offset: 0x07, name: 'PWM1_FREQ_HI', width: 8, access: 'RW', desc: 'CH1 frequency high byte' },
    { offset: 0x08, name: 'PWM2_CTRL', width: 8, access: 'RW', desc: 'CH2 control' },
    { offset: 0x09, name: 'PWM2_DUTY', width: 8, access: 'RW', desc: 'CH2 duty cycle' },
    { offset: 0x0a, name: 'PWM2_FREQ_LO', width: 8, access: 'RW', desc: 'CH2 frequency low byte' },
    { offset: 0x0b, name: 'PWM2_FREQ_HI', width: 8, access: 'RW', desc: 'CH2 frequency high byte' },
    { offset: 0x0c, name: 'PWM3_CTRL', width: 8, access: 'RW', desc: 'CH3 control' },
    { offset: 0x0d, name: 'PWM3_DUTY', width: 8, access: 'RW', desc: 'CH3 duty cycle' },
    { offset: 0x0e, name: 'PWM3_FREQ_LO', width: 8, access: 'RW', desc: 'CH3 frequency low byte' },
    { offset: 0x0f, name: 'PWM3_FREQ_HI', width: 8, access: 'RW', desc: 'CH3 frequency high byte' },
    { offset: 0x10, name: 'PWM_OUT_MASK', width: 8, access: 'R', desc: 'Live output bitmask (bits 0..3 = CH0..CH3)' },
  ];

  public channels: PwmChannelState[] = [
    { enabled: false, duty: 128, freq: 1000, phase: 0, outputHigh: false },
    { enabled: false, duty: 64, freq: 500, phase: 64, outputHigh: false },
    { enabled: false, duty: 192, freq: 2000, phase: 128, outputHigh: false },
    { enabled: false, duty: 0, freq: 1000, phase: 192, outputHigh: false },
  ];

  public tick(stepNum: number): void {
    for (const ch of this.channels) {
      if (!ch.enabled || ch.duty === 0) {
        ch.outputHigh = false;
      } else if (ch.duty >= 255) {
        ch.outputHigh = true;
      } else {
        const period = Math.max(4, Math.min(64, Math.round(16000 / Math.max(100, ch.freq))));
        const pos = (stepNum + ch.phase) % period;
        ch.outputHigh = pos < Math.round((ch.duty / 255) * period);
      }
    }
  }

  public getOutMask(): number {
    let m = 0;
    for (let i = 0; i < 4; i++) {
      if (this.channels[i].outputHigh) m |= 1 << i;
    }
    return m;
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    if (off === 0x10) return this.getOutMask();
    if (off >= 0x11 && off <= 0x14) return this.channels[off - 0x11].phase;
    const chIdx = off >> 2;
    if (chIdx < 0 || chIdx >= 4) return 0;
    const ch = this.channels[chIdx];
    switch (off & 3) {
      case 0: return (ch.enabled ? 1 : 0) | (ch.outputHigh ? 0x80 : 0);
      case 1: return ch.duty;
      case 2: return ch.freq & 0xff;
      case 3: return (ch.freq >> 8) & 0xff;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    if (off >= 0x11 && off <= 0x14) {
      this.channels[off - 0x11].phase = b;
      return;
    }
    const chIdx = off >> 2;
    if (chIdx < 0 || chIdx >= 4) return;
    const ch = this.channels[chIdx];
    switch (off & 3) {
      case 0: ch.enabled = (b & 1) !== 0; break;
      case 1: ch.duty = b; break;
      case 2: ch.freq = (ch.freq & 0xff00) | b; break;
      case 3: ch.freq = (ch.freq & 0x00ff) | (b << 8); break;
      default: break;
    }
  }

  public reset(): void {
    this.channels.forEach((ch, i) => {
      ch.enabled = false;
      ch.duty = i === 0 ? 128 : 0;
      ch.freq = 1000;
      ch.outputHigh = false;
    });
  }

  public getStatus(): DeviceStatusSummary {
    const activeCount = this.channels.filter((c) => c.enabled).length;
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `${activeCount}/4 active · CH0=${Math.round((this.channels[0].duty / 255) * 100)}%`,
      active: activeCount > 0,
    };
  }
}

export class CoolingFanDevice implements HardwareDevice {
  readonly id = 'fan';
  readonly name = 'Cooling Fan & Tachometer';
  readonly category = 'io-pwm' as const;
  readonly baseOffset = 0x1c0;
  readonly size = 0x10;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'FAN_PWM', width: 8, access: 'RW', desc: 'Target PWM speed (0..255)' },
    { offset: 0x01, name: 'FAN_RPM_LO', width: 8, access: 'R', desc: 'Measured RPM low byte (0..4500 RPM)' },
    { offset: 0x02, name: 'FAN_RPM_HI', width: 8, access: 'R', desc: 'Measured RPM high byte' },
    { offset: 0x03, name: 'FAN_CTRL', width: 8, access: 'RW', desc: 'bit0=enable, bit1=stall IRQ enable, bit2=force stall fault' },
    { offset: 0x04, name: 'FAN_STATUS', width: 8, access: 'RW', desc: 'bit0=tach pulse, bit1=stall alarm (W1C)' },
  ];

  public pwmTarget = 0;
  public rpm = 0;
  public ctrl = 0x01; // enabled
  public status = 0;
  private tachPhase = 0;
  private onStall: () => void;

  constructor(onStall: () => void) {
    this.onStall = onStall;
  }

  public tick(): void {
    const stalled = (this.ctrl & 0x04) !== 0;
    const targetRpm = (this.ctrl & 0x01) && !stalled ? Math.round((this.pwmTarget / 255) * 4500) : 0;
    // Smooth spin-up/down inertia
    const delta = targetRpm - this.rpm;
    if (Math.abs(delta) <= 45) this.rpm = targetRpm;
    else this.rpm += Math.round(delta * 0.25);

    if (this.rpm > 0) {
      this.tachPhase = (this.tachPhase + Math.max(1, Math.round(this.rpm / 600))) & 0xff;
      if ((this.tachPhase & 1) === 0) this.status |= 0x01;
      else this.status &= ~0x01;
    } else {
      this.status &= ~0x01;
    }

    if ((this.ctrl & 0x01) && this.pwmTarget > 40 && (stalled || this.rpm < 200)) {
      const wasStalled = (this.status & 0x02) !== 0;
      this.status |= 0x02;
      if (!wasStalled && (this.ctrl & 0x02)) {
        this.onStall();
      }
    }
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return this.pwmTarget;
      case 0x01: return this.rpm & 0xff;
      case 0x02: return (this.rpm >> 8) & 0xff;
      case 0x03: return this.ctrl;
      case 0x04: return this.status;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    switch (off) {
      case 0x00:
        this.pwmTarget = b;
        // Immediate step response so short NASM programs observe RPM shift
        this.tick();
        break;
      case 0x03: this.ctrl = b; this.tick(); break;
      case 0x04: this.status &= ~b; break;
      default: break;
    }
  }

  public reset(): void {
    this.pwmTarget = 0;
    this.rpm = 0;
    this.ctrl = 0x01;
    this.status = 0;
    this.tachPhase = 0;
  }

  public getStatus(): DeviceStatusSummary {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `${this.rpm} RPM (${Math.round((this.pwmTarget / 255) * 100)}%)${(this.status & 2) ? ' STALL!' : ''}`,
      irqBit: IRQ_BITS.FAN,
      active: this.rpm > 0 || (this.status & 2) !== 0,
    };
  }
}

export interface ToneEntry {
  freq: number;
  duration: number;
  wave: number;
}

export class SpeakerDevice implements HardwareDevice {
  readonly id = 'speaker';
  readonly name = 'Programmable Speaker / Tone Queue';
  readonly category = 'audio-motion' as const;
  readonly baseOffset = 0x1d0;
  readonly size = 0x10;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'SPK_WAVE', width: 8, access: 'RW', desc: '0=Square, 1=Triangle, 2=Sine, 3=Noise' },
    { offset: 0x01, name: 'SPK_GATE', width: 8, access: 'RW', desc: 'PC speaker gate (bit0=timer gate, bit1=speaker enable)' },
    { offset: 0x02, name: 'SPK_DUR', width: 8, access: 'RW', desc: 'Duration in 10ms units for queued tone' },
    { offset: 0x03, name: 'SPK_PUSH', width: 8, access: 'W', desc: 'Write 1 to enqueue current freq/wave/duration into FIFO' },
    { offset: 0x04, name: 'SPK_QLEN', width: 8, access: 'R', desc: 'Number of tones queued (max 16)' },
    { offset: 0x05, name: 'SPK_CLEAR', width: 8, access: 'W', desc: 'Write 1 to clear tone queue' },
  ];

  public wave = 0; // 0=sq, 1=tri, 2=sin, 3=noise
  public gate = 0;
  public duration = 20;
  public queue: ToneEntry[] = [];
  private getFreq: () => number;

  constructor(getFreq: () => number) {
    this.getFreq = getFreq;
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return this.wave;
      case 0x01: return this.gate;
      case 0x02: return this.duration;
      case 0x04: return this.queue.length;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    switch (off) {
      case 0x00: this.wave = b & 3; break;
      case 0x01: this.gate = b & 3; break;
      case 0x02: this.duration = b; break;
      case 0x03:
        if (b !== 0 && this.queue.length < 16) {
          this.queue.push({ freq: this.getFreq(), duration: this.duration * 10, wave: this.wave });
        }
        break;
      case 0x05:
        if (b !== 0) this.queue = [];
        break;
      default: break;
    }
  }

  public reset(): void {
    this.wave = 0;
    this.gate = 0;
    this.duration = 20;
    this.queue = [];
  }

  public getStatus(): DeviceStatusSummary {
    const waves = ['SQ', 'TRI', 'SIN', 'NOISE'];
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `${waves[this.wave]} · gate=${(this.gate & 3) === 3 ? 'ON' : 'OFF'} · Q=${this.queue.length}`,
      active: (this.gate & 3) === 3 || this.queue.length > 0,
    };
  }
}
