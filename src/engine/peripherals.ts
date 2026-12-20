/**
 * Virtual Hardware & Embedded Lab peripheral bus (MMIO 0x520000..0x5207FF + x86 I/O ports).
 * Pure TypeScript so it works identically across Tauri desktop, web browser, and headless tests.
 */

export const HW_MMIO_BASE = 0x520000n;
export const HW_MMIO_END = 0x520800n;
export const OLED_BASE = 0x520400n;
export const OLED_BYTES = 1024; // 128x64 / 8 pages

export const KEYPAD_LAYOUT: string[][] = [
  ['1', '2', '3', 'A'],
  ['4', '5', '6', 'B'],
  ['7', '8', '9', 'C'],
  ['*', '0', '#', 'D'],
];

export interface BusTransaction {
  id: number;
  bus: 'I2C' | 'SPI';
  dir: 'W' | 'R';
  dev: string;
  addr: number;
  data: number;
  note: string;
  step: number;
}

export interface LogicSample {
  step: number;
  // Bitmask: 0=LED0, 1=LED1, 2=LED2, 3=BUZZER, 4=BTN0, 5=PWM_HI, 6=UART_TX, 7=STEP0
  mask: number;
}

export interface HardwareSnapshot {
  version: number;
  buttons: number;
  switches: number;
  keypadRowSel: number;
  keypadQueueLen: number;
  potAdc12: number;
  sensorTemp: number;
  sensorLight: number;
  sensorDist: number;
  sensorWaveMode: boolean;
  leds: number;
  rgbR: number;
  rgbG: number;
  rgbB: number;
  segRaw: [number, number, number, number];
  segValue16: number;
  segMode: number;
  lcdChars: string; // 32 chars (16x2)
  lcdCursor: number;
  lcdCtrl: number; // bit0=backlight, bit1=showCursor, bit2=blueTheme
  oledTheme: 'cyan' | 'amber' | 'green' | 'white';
  oledData: Uint8Array;
  buzzerFreq: number;
  buzzerCtrl: number; // bit0=on, bits4..7=volume(0..15)
  servoAngle: number; // 0..180
  stepperCoils: number; // lower 4 bits
  stepperAngle: number; // degrees
  dcDir: number; // 0=stop, 1=fwd, 2=rev, 3=brake
  dcPwm: number; // 0..255
  uartTxLog: string;
  uartRxLen: number;
  uartLoopback: boolean;
  busLog: BusTransaction[];
  eepromPreview: Uint8Array;
  wdtTimeout: number;
  wdtCounter: number;
  wdtFired: boolean;
  irqPending: number; // bit0=BTN, bit1=TMR, bit2=UART, bit3=WDT
  irqMask: number;
  logicSamples: LogicSample[];
}

export class VirtualHardwareBus {
  public version = 0;

  // Inputs
  public buttons = 0;
  public switches = 0;
  public keypadRowSel = 0x0f;
  public keypadPressed: { row: number; col: number } | null = null;
  private keypadQueue: number[] = [];
  public potAdc12 = 2048;
  public sensorTemp = 24;
  public sensorLight = 140;
  public sensorDist = 65;
  public sensorWaveMode = false;

  // Lights & Displays
  public leds = 0;
  public rgbR = 0;
  public rgbG = 0;
  public rgbB = 0;
  public segRaw: [number, number, number, number] = [0, 0, 0, 0];
  public segValue16 = 0;
  public segMode = 0; // bit0=auto hex, bit1=green tint
  public lcdMem = new Uint8Array(32).fill(0x20);
  public lcdCursor = 0;
  public lcdCtrl = 0x01; // backlight on
  public oledTheme: 'cyan' | 'amber' | 'green' | 'white' = 'cyan';
  public oledData = new Uint8Array(OLED_BYTES);

  // Sound & Motion
  public buzzerFreq = 440;
  public buzzerCtrl = 0x80; // volume=8, off
  public servoAngle = 90;
  public stepperCoils = 0;
  public stepperAngle = 0;
  private lastCoilIdx = -1;
  public dcDir = 0;
  public dcPwm = 0;

  // Serial (UART COM1)
  public uartTxLog = '';
  public uartRxQueue: number[] = [];
  public uartLoopback = false;
  private uartTxPulse = false;

  // I2C / SPI + EEPROM
  public eeprom = new Uint8Array(256);
  private busAddr = 0;
  private busData = 0;
  private busDev = 0x50;
  public busLog: BusTransaction[] = [];
  private nextBusId = 1;

  // Watchdog & IRQs
  public wdtTimeout = 0;
  public wdtCounter = 0;
  public wdtFired = false;
  public irqPending = 0;
  public irqMask = 0x0f;

  // Logic Analyzer
  public logicSamples: LogicSample[] = [];
  private currentStep = 0;

  public reset(): void {
    this.leds = 0;
    this.rgbR = 0;
    this.rgbG = 0;
    this.rgbB = 0;
    this.segRaw = [0, 0, 0, 0];
    this.segValue16 = 0;
    this.lcdMem.fill(0x20);
    this.lcdCursor = 0;
    this.lcdCtrl = 0x01;
    this.oledData.fill(0);
    this.buzzerFreq = 440;
    this.buzzerCtrl = 0x80;
    this.servoAngle = 90;
    this.stepperCoils = 0;
    this.stepperAngle = 0;
    this.lastCoilIdx = -1;
    this.dcDir = 0;
    this.dcPwm = 0;
    this.uartTxLog = '';
    this.uartRxQueue = [];
    this.uartTxPulse = false;
    this.busLog = [];
    this.busAddr = 0;
    this.busData = 0;
    this.wdtTimeout = 0;
    this.wdtCounter = 0;
    this.wdtFired = false;
    this.irqPending = 0;
    this.logicSamples = [];
    this.keypadQueue = [];
    this.currentStep = 0;
    this.touch();
  }

  private touch(): void {
    this.version++;
  }

  private sampleLogic(): void {
    const mask =
      (this.leds & 0x07) |
      ((this.buzzerCtrl & 1) ? 0x08 : 0) |
      ((this.buttons & 1) ? 0x10 : 0) |
      (this.dcPwm > 127 ? 0x20 : 0) |
      (this.uartTxPulse ? 0x40 : 0) |
      ((this.stepperCoils & 1) ? 0x80 : 0);
    this.uartTxPulse = false;
    this.logicSamples.push({ step: this.currentStep, mask });
    if (this.logicSamples.length > 96) {
      this.logicSamples.shift();
    }
  }

  public tick(stepNum: number): boolean {
    this.currentStep = stepNum;
    if (this.sensorWaveMode && stepNum % 8 === 0) {
      const phase = stepNum * 0.08;
      this.sensorTemp = Math.round(25 + Math.sin(phase) * 18);
      this.sensorLight = Math.round(128 + Math.cos(phase * 0.7) * 110);
      this.sensorDist = Math.max(2, Math.round(80 + Math.sin(phase * 1.3) * 60));
    }
    let fired = false;
    if (this.wdtTimeout > 0 && !this.wdtFired) {
      this.wdtCounter++;
      if (this.wdtCounter >= this.wdtTimeout) {
        this.wdtFired = true;
        this.irqPending |= 0x08;
        fired = true;
        this.touch();
      }
    }
    if (stepNum % 32 === 0) {
      this.sampleLogic();
    }
    return fired;
  }

  public setButton(idx: number, pressed: boolean): void {
    const bit = 1 << (idx & 7);
    const wasDown = (this.buttons & bit) !== 0;
    this.buttons = pressed ? (this.buttons | bit) : (this.buttons & ~bit);
    if (pressed && !wasDown) {
      this.irqPending |= 0x01;
    }
    this.sampleLogic();
    this.touch();
  }

  public toggleSwitch(idx: number): void {
    this.switches ^= 1 << (idx & 7);
    this.touch();
  }

  public pressKeypad(row: number, col: number): void {
    const ch = KEYPAD_LAYOUT[row]?.[col];
    if (!ch) return;
    this.keypadPressed = { row, col };
    this.keypadQueue.push(ch.charCodeAt(0));
    if (this.keypadQueue.length > 32) this.keypadQueue.shift();
    this.irqPending |= 0x01;
    this.touch();
  }

  public releaseKeypad(): void {
    this.keypadPressed = null;
    this.touch();
  }

  public pushUartRx(text: string): void {
    for (let i = 0; i < text.length; i++) {
      this.uartRxQueue.push(text.charCodeAt(i) & 0xff);
    }
    if (text.length > 0) this.irqPending |= 0x04;
    this.touch();
  }

  public clearUart(): void {
    this.uartTxLog = '';
    this.uartRxQueue = [];
    this.touch();
  }

  public triggerIrq(bit: number): void {
    this.irqPending |= 1 << (bit & 7);
    this.touch();
  }

  public clearIrqs(): void {
    this.irqPending = 0;
    this.wdtFired = false;
    this.wdtCounter = 0;
    this.touch();
  }

  public setOledTheme(theme: 'cyan' | 'amber' | 'green' | 'white'): void {
    this.oledTheme = theme;
    this.touch();
  }

  private writeLcdChar(ch: number): void {
    const pos = this.lcdCursor & 31;
    this.lcdMem[pos] = ch >= 32 && ch <= 126 ? ch : 0x20;
    this.lcdCursor = (pos + 1) & 31;
    this.touch();
  }

  private writeLcdCmd(cmd: number): void {
    if (cmd === 0x01) {
      this.lcdMem.fill(0x20);
      this.lcdCursor = 0;
    } else if (cmd === 0x02) {
      this.lcdCursor = 0;
    } else if ((cmd & 0x80) !== 0) {
      const ddram = cmd & 0x7f;
      this.lcdCursor = ddram >= 0x40 ? 16 + ((ddram - 0x40) & 0x0f) : ddram & 0x0f;
    }
    this.touch();
  }

  private execBusCmd(cmd: number): void {
    const rtc = new Date();
    if (cmd === 1) {
      this.eeprom[this.busAddr & 0xff] = this.busData & 0xff;
      this.pushBusLog('I2C', 'W', 'EEPROM(0x50)', this.busAddr, this.busData, 'WRITE');
    } else if (cmd === 2) {
      this.busData = this.eeprom[this.busAddr & 0xff];
      this.pushBusLog('I2C', 'R', 'EEPROM(0x50)', this.busAddr, this.busData, 'READ');
    } else if (cmd === 3) {
      this.pushBusLog('SPI', 'W', `DEV(0x${this.busDev.toString(16)})`, this.busAddr, this.busData, 'XFER');
    } else if (cmd === 4) {
      this.busData = rtc.getSeconds();
      this.pushBusLog('I2C', 'R', 'RTC(0x68)', this.busAddr, this.busData, 'TIME');
    }
    this.touch();
  }

  private pushBusLog(bus: 'I2C' | 'SPI', dir: 'W' | 'R', dev: string, addr: number, data: number, note: string): void {
    this.busLog.unshift({
      id: this.nextBusId++,
      bus,
      dir,
      dev,
      addr: addr & 0xff,
      data: data & 0xff,
      note,
      step: this.currentStep,
    });
    if (this.busLog.length > 40) this.busLog.pop();
  }

  private updateStepper(val: number): void {
    const coils = val & 0x0f;
    this.stepperCoils = coils;
    const seq = [0b0001, 0b0010, 0b0100, 0b1000];
    const idx = seq.indexOf(coils);
    if (idx >= 0) {
      if (this.lastCoilIdx >= 0) {
        const diff = (idx - this.lastCoilIdx + 4) % 4;
        if (diff === 1) this.stepperAngle = (this.stepperAngle + 15) % 360;
        else if (diff === 3) this.stepperAngle = (this.stepperAngle + 345) % 360;
      }
      this.lastCoilIdx = idx;
    }
    this.sampleLogic();
  }

  public readByte(addr: bigint): number {
    if (addr >= OLED_BASE && addr < OLED_BASE + BigInt(OLED_BYTES)) {
      return this.oledData[Number(addr - OLED_BASE)];
    }
    const off = Number(addr - HW_MMIO_BASE);
    if (off >= 0x50 && off < 0x70) return this.lcdMem[off - 0x50];
    const now = new Date();
    switch (off) {
      case 0x00: return this.buttons & 0xff;
      case 0x01: return this.switches & 0xff;
      case 0x02: return this.keypadRowSel & 0x0f;
      case 0x03: {
        if (!this.keypadPressed) return 0;
        const rowBit = 1 << this.keypadPressed.row;
        return (this.keypadRowSel & rowBit) !== 0 ? (1 << this.keypadPressed.col) : 0;
      }
      case 0x04: {
        const k = this.keypadQueue.shift() ?? 0;
        this.touch();
        return k;
      }
      case 0x05: return this.keypadQueue.length > 0 ? 1 : 0;
      case 0x10: return this.potAdc12 & 0xff;
      case 0x11: return (this.potAdc12 >> 8) & 0x0f;
      case 0x12: return (this.potAdc12 >> 4) & 0xff;
      case 0x14: return this.sensorTemp & 0xff;
      case 0x15: return this.sensorLight & 0xff;
      case 0x16: return this.sensorDist & 0xff;
      case 0x20: return this.leds & 0xff;
      case 0x21: return this.rgbR & 0xff;
      case 0x22: return this.rgbG & 0xff;
      case 0x23: return this.rgbB & 0xff;
      case 0x30: return this.segRaw[0];
      case 0x31: return this.segRaw[1];
      case 0x32: return this.segRaw[2];
      case 0x33: return this.segRaw[3];
      case 0x34: return this.segValue16 & 0xff;
      case 0x35: return (this.segValue16 >> 8) & 0xff;
      case 0x36: return this.segMode & 0xff;
      case 0x42: return this.lcdCursor & 31;
      case 0x43: return this.lcdCtrl & 0xff;
      case 0x80: return this.buzzerFreq & 0xff;
      case 0x81: return (this.buzzerFreq >> 8) & 0xff;
      case 0x82: return this.buzzerCtrl & 0xff;
      case 0x90: return this.servoAngle & 0xff;
      case 0x91: return this.stepperCoils & 0x0f;
      case 0x92: return this.dcDir & 0x03;
      case 0x93: return this.dcPwm & 0xff;
      case 0xa0: {
        const b = this.uartRxQueue.shift() ?? 0;
        this.touch();
        return b;
      }
      case 0xa1: return 0x60 | (this.uartRxQueue.length > 0 ? 0x01 : 0x00);
      case 0xa2: return this.uartLoopback ? 0x10 : 0x00;
      case 0xb0: return this.busAddr & 0xff;
      case 0xb1: return this.busData & 0xff;
      case 0xb3: return this.busDev & 0xff;
      case 0xb8: return now.getHours();
      case 0xb9: return now.getMinutes();
      case 0xba: return now.getSeconds();
      case 0xc0: return this.wdtTimeout & 0xff;
      case 0xc1: return (this.wdtTimeout >> 8) & 0xff;
      case 0xc3: return this.irqPending & 0xff;
      case 0xc4: return this.irqMask & 0xff;
      case 0xc5: return this.wdtFired ? 1 : 0;
      default: return 0;
    }
  }

  public writeByte(addr: bigint, val: number): void {
    const b = val & 0xff;
    if (addr >= OLED_BASE && addr < OLED_BASE + BigInt(OLED_BYTES)) {
      this.oledData[Number(addr - OLED_BASE)] = b;
      this.touch();
      return;
    }
    const off = Number(addr - HW_MMIO_BASE);
    if (off >= 0x50 && off < 0x70) {
      this.lcdMem[off - 0x50] = b >= 32 && b <= 126 ? b : 0x20;
      this.touch();
      return;
    }
    switch (off) {
      case 0x02: this.keypadRowSel = b & 0x0f; this.touch(); break;
      case 0x20: this.leds = b; this.sampleLogic(); this.touch(); break;
      case 0x21: this.rgbR = b; this.touch(); break;
      case 0x22: this.rgbG = b; this.touch(); break;
      case 0x23: this.rgbB = b; this.touch(); break;
      case 0x30: this.segRaw[0] = b; this.touch(); break;
      case 0x31: this.segRaw[1] = b; this.touch(); break;
      case 0x32: this.segRaw[2] = b; this.touch(); break;
      case 0x33: this.segRaw[3] = b; this.touch(); break;
      case 0x34: this.segValue16 = (this.segValue16 & 0xff00) | b; this.segMode |= 1; this.touch(); break;
      case 0x35: this.segValue16 = (this.segValue16 & 0x00ff) | (b << 8); this.segMode |= 1; this.touch(); break;
      case 0x36: this.segMode = b; this.touch(); break;
      case 0x40: this.writeLcdCmd(b); break;
      case 0x41: this.writeLcdChar(b); break;
      case 0x42: this.lcdCursor = b & 31; this.touch(); break;
      case 0x43: this.lcdCtrl = b; this.touch(); break;
      case 0x80: this.buzzerFreq = (this.buzzerFreq & 0xff00) | b; this.touch(); break;
      case 0x81: this.buzzerFreq = (this.buzzerFreq & 0x00ff) | (b << 8); this.touch(); break;
      case 0x82: this.buzzerCtrl = b; this.sampleLogic(); this.touch(); break;
      case 0x90: this.servoAngle = Math.min(180, b); this.touch(); break;
      case 0x91: this.updateStepper(b); this.touch(); break;
      case 0x92: this.dcDir = b & 0x03; this.touch(); break;
      case 0x93: this.dcPwm = b; this.sampleLogic(); this.touch(); break;
      case 0xa0: {
        this.uartTxLog = (this.uartTxLog + String.fromCharCode(b)).slice(-1024);
        this.uartTxPulse = true;
        if (this.uartLoopback) {
          this.uartRxQueue.push(b);
          this.irqPending |= 0x04;
        }
        this.sampleLogic();
        this.touch();
        break;
      }
      case 0xa2: this.uartLoopback = (b & 0x10) !== 0; this.touch(); break;
      case 0xb0: this.busAddr = b; break;
      case 0xb1: this.busData = b; break;
      case 0xb2: this.execBusCmd(b); break;
      case 0xb3: this.busDev = b; break;
      case 0xc0: this.wdtTimeout = (this.wdtTimeout & 0xff00) | b; this.wdtCounter = 0; this.touch(); break;
      case 0xc1: this.wdtTimeout = (this.wdtTimeout & 0x00ff) | (b << 8); this.wdtCounter = 0; this.touch(); break;
      case 0xc2: if (b !== 0) { this.wdtCounter = 0; this.wdtFired = false; } this.touch(); break;
      case 0xc3: this.irqPending &= ~b; this.touch(); break;
      case 0xc4: this.irqMask = b; this.touch(); break;
      case 0xc5: if (b === 0) { this.wdtFired = false; this.wdtCounter = 0; } this.touch(); break;
      default: break;
    }
  }

  public readPort(port: number): number {
    switch (port & 0xffff) {
      case 0x60: return this.buttons & 0xff;
      case 0x61: return this.switches & 0xff;
      case 0x62: return this.keypadRowSel & 0x0f;
      case 0x63: return this.readByte(HW_MMIO_BASE + 0x03n);
      case 0x64: return this.readByte(HW_MMIO_BASE + 0x04n);
      case 0x65: return this.readByte(HW_MMIO_BASE + 0x05n);
      case 0x80: return this.leds & 0xff;
      case 0x3f8: return this.readByte(HW_MMIO_BASE + 0xa0n);
      case 0x3fc: return this.readByte(HW_MMIO_BASE + 0xa2n);
      case 0x3fd: return this.readByte(HW_MMIO_BASE + 0xa1n);
      default: return 0;
    }
  }

  public writePort(port: number, val: number): void {
    switch (port & 0xffff) {
      case 0x42: this.writeByte(HW_MMIO_BASE + 0x80n, val); break;
      case 0x43: this.writeByte(HW_MMIO_BASE + 0x82n, val); break;
      case 0x62: this.writeByte(HW_MMIO_BASE + 0x02n, val); break;
      case 0x80: this.writeByte(HW_MMIO_BASE + 0x20n, val); break;
      case 0x84: this.writeByte(HW_MMIO_BASE + 0x34n, val); break;
      case 0x3f8: this.writeByte(HW_MMIO_BASE + 0xa0n, val); break;
      case 0x3fc: this.writeByte(HW_MMIO_BASE + 0xa2n, val); break;
      default: break;
    }
  }

  public getSnapshot(): HardwareSnapshot {
    let lcdChars = '';
    for (let i = 0; i < 32; i++) lcdChars += String.fromCharCode(this.lcdMem[i]);
    return {
      version: this.version,
      buttons: this.buttons,
      switches: this.switches,
      keypadRowSel: this.keypadRowSel,
      keypadQueueLen: this.keypadQueue.length,
      potAdc12: this.potAdc12,
      sensorTemp: this.sensorTemp,
      sensorLight: this.sensorLight,
      sensorDist: this.sensorDist,
      sensorWaveMode: this.sensorWaveMode,
      leds: this.leds,
      rgbR: this.rgbR,
      rgbG: this.rgbG,
      rgbB: this.rgbB,
      segRaw: [...this.segRaw] as [number, number, number, number],
      segValue16: this.segValue16,
      segMode: this.segMode,
      lcdChars,
      lcdCursor: this.lcdCursor,
      lcdCtrl: this.lcdCtrl,
      oledTheme: this.oledTheme,
      oledData: this.oledData.slice(),
      buzzerFreq: this.buzzerFreq,
      buzzerCtrl: this.buzzerCtrl,
      servoAngle: this.servoAngle,
      stepperCoils: this.stepperCoils,
      stepperAngle: this.stepperAngle,
      dcDir: this.dcDir,
      dcPwm: this.dcPwm,
      uartTxLog: this.uartTxLog,
      uartRxLen: this.uartRxQueue.length,
      uartLoopback: this.uartLoopback,
      busLog: this.busLog.slice(0, 20),
      eepromPreview: this.eeprom.slice(0, 32),
      wdtTimeout: this.wdtTimeout,
      wdtCounter: this.wdtCounter,
      wdtFired: this.wdtFired,
      irqPending: this.irqPending,
      irqMask: this.irqMask,
      logicSamples: this.logicSamples.slice(),
    };
  }
}
