/**
 * Virtual Hardware & Embedded Lab peripheral bus (MMIO 0x520000..0x520FFF + x86 I/O ports).
 * Orchestrates repaired core peripherals and 14 modular extended devices.
 * Pure TypeScript so it works identically across Tauri desktop, web browser, and headless tests.
 */

import {
  BusTransaction,
  DeviceStatusSummary,
  ETH_RX_BASE,
  ETH_RX_SIZE,
  ETH_TX_BASE,
  ETH_TX_SIZE,
  HW_MMIO_BASE,
  HW_MMIO_END,
  HardwareDevice,
  HwEventLogEntry,
  IRQ_BITS,
  KEYPAD_LAYOUT,
  LogicSample,
  OLED_BASE,
  OLED_BYTES,
  SCOPE_WIN_BASE,
  SCOPE_WIN_SIZE,
  SD_WIN_BASE,
  SD_WIN_SIZE,
} from './hw/types';
import { PicDevice, PitDevice, RtcDevice } from './hw/timersPicRtc';
import {
  CoolingFanDevice,
  GpioDevice,
  PwmBankDevice,
  SpeakerDevice,
  ToneEntry,
} from './hw/ioGpioPwmFan';
import { EnvSensorsDevice, ImuGyroDevice } from './hw/sensors';
import {
  EthernetDevice,
  EthFrameLog,
  ScopeWaveGenDevice,
  SdCardDevice,
} from './hw/storageNetScope';
import { buildFullRegisterDocs, DocumentedRegister, PIO_PORTS, WINDOW_RANGES } from './hw/registerMap';

export {
  HW_MMIO_BASE,
  HW_MMIO_END,
  OLED_BASE,
  OLED_BYTES,
  KEYPAD_LAYOUT,
  SD_WIN_BASE,
  ETH_TX_BASE,
  ETH_RX_BASE,
  SCOPE_WIN_BASE,
  PIO_PORTS,
  WINDOW_RANGES,
};
export type {
  BusTransaction,
  LogicSample,
  HwEventLogEntry,
  DeviceStatusSummary,
  DocumentedRegister,
  ToneEntry,
  EthFrameLog,
};

const UART_RX_MAX = 128;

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
  lcdCtrl: number; // bit0=backlight, bit1=showCursor, bit2=blueTheme, bit3=displayOff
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
  uartOverrun: boolean;
  uartLoopback: boolean;
  busLog: BusTransaction[];
  eepromPreview: Uint8Array;
  wdtTimeout: number;
  wdtCounter: number;
  wdtFired: boolean;
  irqPending: number; // mirrors PIC IRR (bits 0..7)
  irqMask: number; // mirrors PIC IMR (1=enabled)
  logicSamples: LogicSample[];
  // Extended peripheral snapshot
  pic: { irr: number; imr: number; isr: number; vectorBase: number; activeVector: number; irqCount: number; lastIrq: number };
  pit: { reload: [number, number, number]; counter: [number, number, number]; ctrl: number; status: number; ticks: number };
  rtc: { hour: number; min: number; sec: number; alarmHour: number; alarmMin: number; alarmSec: number; ctrl: number; status: number };
  gpio: { ddrA: number; outA: number; inA: number; ddrB: number; outB: number; inB: number; intEn: number; intEdge: number; intFlag: number };
  pwm: { enabled: boolean; duty: number; freq: number; outputHigh: boolean }[];
  fan: { pwmTarget: number; rpm: number; ctrl: number; status: number };
  speaker: { wave: number; gate: number; duration: number; queue: ToneEntry[] };
  sensorsExt: {
    humidityX10: number;
    pressureHpa: number;
    ultrasonicDistCm: number;
    echoPulseUs: number;
    usStatus: number;
    irAddr: number;
    irCmd: number;
    irStatus: number;
    irCarrierKhz: number;
    irProximity: number;
    ax: number;
    ay: number;
    az: number;
    gx: number;
    gy: number;
    gz: number;
    imuWave: boolean;
  };
  scope: { genWave: number; genFreq: number; genAmp: number; genOffset: number; ctrl: number; timebase: number; trigLevel: number; trigMode: number; triggered: boolean; samples: Uint8Array };
  sd: { lba: number; status: number; sectorCount: number; crc: number; readCount: number; writeCount: number; bufferPreview: Uint8Array };
  eth: { mac: string; linkUp: boolean; loopback: boolean; rxReady: boolean; txLen: number; rxLen: number; txCount: number; rxCount: number; frameLog: EthFrameLog[]; rxPreview: Uint8Array };
  eventLog: HwEventLogEntry[];
  deviceStatuses: DeviceStatusSummary[];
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
  public lcdCtrl = 0x01; // bit0=backlight, bit1=cursor, bit2=blueTheme, bit3=displayOff
  public lcdEntryInc = true;
  public oledTheme: 'cyan' | 'amber' | 'green' | 'white' = 'cyan';
  public oledData = new Uint8Array(OLED_BYTES);

  // Sound & Motion
  public buzzerFreq = 440;
  public buzzerCtrl = 0x80; // volume=8, off
  public servoAngle = 90;
  public stepperCoils = 0;
  public stepperAngle = 0;
  private lastHalfStepIdx = -1;
  public dcDir = 0;
  public dcPwm = 0;

  // Serial (UART COM1)
  public uartTxLog = '';
  public uartRxQueue: number[] = [];
  public uartOverrun = false;
  public uartLoopback = false;
  private uartTxPulse = false;

  // I2C / SPI + EEPROM
  public eeprom = new Uint8Array(256);
  private busAddr = 0;
  private busData = 0;
  private busDev = 0x50;
  public busLog: BusTransaction[] = [];
  private nextBusId = 1;

  // Watchdog
  public wdtTimeout = 0;
  public wdtCounter = 0;
  public wdtFired = false;

  // Logic Analyzer
  public logicSamples: LogicSample[] = [];
  private currentStep = 0;

  // Event Log
  public eventLog: HwEventLogEntry[] = [];
  private nextEventId = 1;

  // Modular Extended Devices
  public readonly pic: PicDevice;
  public readonly pit: PitDevice;
  public readonly rtc: RtcDevice;
  public readonly gpio: GpioDevice;
  public readonly pwm: PwmBankDevice;
  public readonly fan: CoolingFanDevice;
  public readonly speaker: SpeakerDevice;
  public readonly sensorsExt: EnvSensorsDevice;
  public readonly imuGyro: ImuGyroDevice;
  public readonly scope: ScopeWaveGenDevice;
  public readonly sd: SdCardDevice;
  public readonly eth: EthernetDevice;
  public readonly devices: HardwareDevice[];

  constructor() {
    this.pic = new PicDevice((msg, level) => this.logEvent('PIC', msg, level ?? 'irq'));
    this.pit = new PitDevice(() => {
      this.pic.raiseIrq(IRQ_BITS.PIT, 'PIT CH0');
    });
    this.rtc = new RtcDevice(() => {
      this.pic.raiseIrq(IRQ_BITS.RTC, 'RTC Alarm');
    });
    this.gpio = new GpioDevice(() => {
      this.pic.raiseIrq(IRQ_BITS.GPIO, 'GPIO Edge');
    });
    this.pwm = new PwmBankDevice();
    this.fan = new CoolingFanDevice(() => {
      this.pic.raiseIrq(IRQ_BITS.FAN, 'Fan Stall');
    });
    this.speaker = new SpeakerDevice(() => this.buzzerFreq);
    this.sensorsExt = new EnvSensorsDevice();
    this.imuGyro = new ImuGyroDevice(this.sensorsExt);
    this.scope = new ScopeWaveGenDevice();
    this.sd = new SdCardDevice((msg, level) => this.logEvent('SD', msg, level ?? 'info'));
    this.eth = new EthernetDevice(
      () => this.pic.raiseIrq(IRQ_BITS.ETH, 'ETH RX'),
      (msg, level) => this.logEvent('ETH', msg, level ?? 'info'),
    );

    this.devices = [
      this.pic,
      this.pit,
      this.rtc,
      this.gpio,
      this.pwm,
      this.fan,
      this.speaker,
      this.sensorsExt,
      this.imuGyro,
      this.scope,
      this.sd,
      this.eth,
    ];
  }

  // Backward-compatible getters/setters syncing with PIC IRR / IMR
  public get irqPending(): number {
    return this.pic.irr;
  }
  public set irqPending(v: number) {
    this.pic.irr = v & 0xff;
  }
  public get irqMask(): number {
    return this.pic.imr;
  }
  public set irqMask(v: number) {
    this.pic.imr = v & 0xff;
  }

  public logEvent(device: string, message: string, level: 'info' | 'irq' | 'warn' | 'err' = 'info'): void {
    this.eventLog.unshift({
      id: this.nextEventId++,
      step: this.currentStep,
      device,
      level,
      message,
    });
    if (this.eventLog.length > 60) this.eventLog.pop();
  }

  public reset(): void {
    // Core inputs (fix bug #4: fully reset stale state between runs)
    this.buttons = 0;
    this.switches = 0;
    this.keypadRowSel = 0x0f;
    this.keypadPressed = null;
    this.keypadQueue = [];
    this.potAdc12 = 2048;
    this.sensorTemp = 24;
    this.sensorLight = 140;
    this.sensorDist = 65;
    this.sensorWaveMode = false;

    // Lights & displays
    this.leds = 0;
    this.rgbR = 0;
    this.rgbG = 0;
    this.rgbB = 0;
    this.segRaw = [0, 0, 0, 0];
    this.segValue16 = 0;
    this.segMode = 0;
    this.lcdMem.fill(0x20);
    this.lcdCursor = 0;
    this.lcdCtrl = 0x01;
    this.lcdEntryInc = true;
    this.oledData.fill(0);

    // Sound & motion
    this.buzzerFreq = 440;
    this.buzzerCtrl = 0x80;
    this.servoAngle = 90;
    this.stepperCoils = 0;
    this.stepperAngle = 0;
    this.lastHalfStepIdx = -1;
    this.dcDir = 0;
    this.dcPwm = 0;

    // Serial & Bus
    this.uartTxLog = '';
    this.uartRxQueue = [];
    this.uartOverrun = false;
    this.uartLoopback = false;
    this.uartTxPulse = false;
    this.busLog = [];
    this.busAddr = 0;
    this.busData = 0;
    this.busDev = 0x50;

    // Watchdog & Logic
    this.wdtTimeout = 0;
    this.wdtCounter = 0;
    this.wdtFired = false;
    this.logicSamples = [];
    this.eventLog = [];
    this.currentStep = 0;

    // Reset all modular extended devices
    for (const dev of this.devices) dev.reset();
    this.touch();
  }

  public resetDevice(id: string): void {
    const dev = this.devices.find((d) => d.id === id);
    if (dev) {
      dev.reset();
      this.logEvent(dev.id.toUpperCase(), 'Device reset', 'info');
      this.touch();
      return;
    }
    switch (id) {
      case 'leds': this.leds = 0; this.rgbR = 0; this.rgbG = 0; this.rgbB = 0; break;
      case 'seg7': this.segRaw = [0, 0, 0, 0]; this.segValue16 = 0; this.segMode = 0; break;
      case 'lcd': this.lcdMem.fill(0x20); this.lcdCursor = 0; this.lcdCtrl = 0x01; this.lcdEntryInc = true; break;
      case 'oled': this.oledData.fill(0); break;
      case 'uart': this.uartTxLog = ''; this.uartRxQueue = []; this.uartOverrun = false; this.uartLoopback = false; break;
      case 'wdt': this.wdtTimeout = 0; this.wdtCounter = 0; this.wdtFired = false; break;
      case 'motors': this.servoAngle = 90; this.stepperCoils = 0; this.stepperAngle = 0; this.lastHalfStepIdx = -1; this.dcDir = 0; this.dcPwm = 0; break;
      case 'inputs': this.buttons = 0; this.switches = 0; this.keypadRowSel = 0x0f; this.keypadPressed = null; this.keypadQueue = []; break;
      case 'eeprom': this.eeprom.fill(0); this.busLog = []; break;
      default: return;
    }
    this.logEvent(id.toUpperCase(), 'Device reset', 'info');
    this.touch();
  }

  private touch(): void {
    this.version++;
  }

  private sampleLogic(): void {
    // Fix bug #12: Channel 7 now accurately reflects active IRQ line matching UI label "IRQ"
    const mask =
      (this.leds & 0x07) |
      (((this.buzzerCtrl & 1) || ((this.speaker.gate & 3) === 3)) ? 0x08 : 0) |
      ((this.buttons & 1) ? 0x10 : 0) |
      ((this.dcPwm > 127 || (this.pwm.getOutMask() & 1)) ? 0x20 : 0) |
      (this.uartTxPulse ? 0x40 : 0) |
      (((this.pic.irr & this.pic.imr) !== 0) ? 0x80 : 0);
    this.uartTxPulse = false;
    this.logicSamples.push({ step: this.currentStep, mask });
    if (this.logicSamples.length > 96) {
      this.logicSamples.shift();
    }
  }

  public tick(stepNum: number): { wdtFired: boolean; pitFired: boolean } {
    this.currentStep = stepNum;
    if (this.sensorWaveMode && stepNum % 8 === 0) {
      const phase = stepNum * 0.08;
      this.sensorTemp = Math.round(25 + Math.sin(phase) * 18);
      this.sensorLight = Math.round(128 + Math.cos(phase * 0.7) * 110);
      this.sensorDist = Math.max(2, Math.round(80 + Math.sin(phase * 1.3) * 60));
      this.sensorsExt.ultrasonicDistCm = this.sensorDist;
      this.sensorsExt.humidityX10 = Math.max(100, Math.min(950, Math.round(520 + Math.sin(phase * 0.5) * 180)));
      this.sensorsExt.pressureHpa = Math.round(1013 + Math.cos(phase * 0.4) * 18);
    }

    const pitFired = this.pit.tick();
    this.rtc.tick();
    this.pwm.tick(stepNum);
    if (stepNum % 4 === 0) this.fan.tick();
    this.sensorsExt.tick(stepNum);
    this.scope.tick(stepNum);

    let wdtFired = false;
    if (this.wdtTimeout > 0 && !this.wdtFired) {
      this.wdtCounter++;
      if (this.wdtCounter >= this.wdtTimeout) {
        this.wdtFired = true;
        // Fix bug #1: Respect PIC IMR masking
        if (this.pic.raiseIrq(IRQ_BITS.WDT, 'Watchdog')) {
          wdtFired = true;
        }
        this.logEvent('WDT', 'Watchdog expired!', 'warn');
        this.touch();
      }
    }
    if (stepNum % 32 === 0 || pitFired) {
      this.sampleLogic();
    }
    return { wdtFired, pitFired };
  }

  public setButton(idx: number, pressed: boolean): void {
    const bit = 1 << (idx & 7);
    const wasDown = (this.buttons & bit) !== 0;
    this.buttons = pressed ? (this.buttons | bit) : (this.buttons & ~bit);
    if (pressed && !wasDown) {
      this.pic.raiseIrq(IRQ_BITS.BTN_KEYPAD, `BTN${idx}`);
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
    this.pic.raiseIrq(IRQ_BITS.BTN_KEYPAD, `KEY '${ch}'`);
    this.sampleLogic();
    this.touch();
  }

  public releaseKeypad(): void {
    this.keypadPressed = null;
    this.touch();
  }

  public pushUartRx(text: string): void {
    // Fix bug #7: Bounded FIFO with overrun flag
    for (let i = 0; i < text.length; i++) {
      if (this.uartRxQueue.length >= UART_RX_MAX) {
        this.uartOverrun = true;
        break;
      }
      this.uartRxQueue.push(text.charCodeAt(i) & 0xff);
    }
    if (text.length > 0) this.pic.raiseIrq(IRQ_BITS.UART, 'UART RX');
    this.touch();
  }

  public clearUart(): void {
    this.uartTxLog = '';
    this.uartRxQueue = [];
    this.uartOverrun = false;
    this.touch();
  }

  public triggerIrq(bit: number): void {
    this.pic.raiseIrq(bit, 'Manual');
    this.sampleLogic();
    this.touch();
  }

  public clearIrqs(): void {
    this.pic.irr = 0;
    this.pic.isr = 0;
    this.wdtFired = false;
    this.wdtCounter = 0;
    this.touch();
  }

  public setOledTheme(theme: 'cyan' | 'amber' | 'green' | 'white'): void {
    this.oledTheme = theme;
    this.touch();
  }

  public setUltrasonicDist(cm: number): void {
    const d = Math.max(2, Math.min(255, Math.round(cm)));
    this.sensorDist = d;
    this.sensorsExt.ultrasonicDistCm = d;
    this.sensorsExt.triggerUltrasonic();
    this.touch();
  }

  private writeLcdChar(ch: number): void {
    const pos = this.lcdCursor & 31;
    this.lcdMem[pos] = ch >= 32 && ch <= 126 ? ch : 0x20;
    this.lcdCursor = this.lcdEntryInc ? (pos + 1) & 31 : (pos + 31) & 31;
    this.touch();
  }

  private writeLcdCmd(cmd: number): void {
    // Fix bug #5: Complete HD44780 command decoding
    if (cmd === 0x01) {
      this.lcdMem.fill(0x20);
      this.lcdCursor = 0;
    } else if (cmd === 0x02 || cmd === 0x03) {
      this.lcdCursor = 0;
    } else if (cmd >= 0x04 && cmd <= 0x07) {
      this.lcdEntryInc = (cmd & 0x02) !== 0;
    } else if (cmd >= 0x08 && cmd <= 0x0f) {
      const displayOn = (cmd & 0x04) !== 0;
      const cursorOn = (cmd & 0x02) !== 0;
      this.lcdCtrl = displayOn ? (this.lcdCtrl & ~0x08) : (this.lcdCtrl | 0x08);
      this.lcdCtrl = cursorOn ? (this.lcdCtrl | 0x02) : (this.lcdCtrl & ~0x02);
    } else if (cmd >= 0x10 && cmd <= 0x1f) {
      const isDisplayShift = (cmd & 0x08) !== 0;
      const right = (cmd & 0x04) !== 0;
      if (!isDisplayShift) {
        this.lcdCursor = right ? (this.lcdCursor + 1) & 31 : (this.lcdCursor + 31) & 31;
      } else {
        // Shift display RAM horizontally on each 16-char row
        for (const base of [0, 16]) {
          const row = Array.from(this.lcdMem.subarray(base, base + 16));
          if (right) row.unshift(row.pop() ?? 0x20);
          else row.push(row.shift() ?? 0x20);
          this.lcdMem.set(row, base);
        }
      }
    } else if ((cmd & 0x80) !== 0) {
      const ddram = cmd & 0x7f;
      this.lcdCursor = ddram >= 0x40 ? 16 + ((ddram - 0x40) & 0x0f) : ddram & 0x0f;
    }
    this.touch();
  }

  private execBusCmd(cmd: number): void {
    // Fix bug #8: Respect busDev for I2C & provide real SPI exchange response
    const dev = this.busDev & 0x7f;
    if (cmd === 1) {
      if (dev === 0x50) {
        this.eeprom[this.busAddr & 0xff] = this.busData & 0xff;
        this.pushBusLog('I2C', 'W', 'EEPROM(0x50)', this.busAddr, this.busData, 'WRITE');
      } else if (dev === 0x68) {
        const reg = this.busAddr & 0x0f;
        if (reg <= 2) this.rtc.writeByte(reg, this.busData);
        this.pushBusLog('I2C', 'W', 'RTC(0x68)', this.busAddr, this.busData, 'SET');
      } else {
        this.pushBusLog('I2C', 'W', `DEV(0x${dev.toString(16)})`, this.busAddr, this.busData, 'NACK');
      }
    } else if (cmd === 2) {
      if (dev === 0x50) {
        this.busData = this.eeprom[this.busAddr & 0xff];
        this.pushBusLog('I2C', 'R', 'EEPROM(0x50)', this.busAddr, this.busData, 'READ');
      } else if (dev === 0x68) {
        const reg = this.busAddr & 0x0f;
        this.busData = this.rtc.peekByte(reg);
        this.pushBusLog('I2C', 'R', 'RTC(0x68)', this.busAddr, this.busData, 'READ');
      } else if (dev === 0x76) {
        this.busData = this.sensorsExt.peekByte(this.busAddr & 0x05);
        this.pushBusLog('I2C', 'R', 'BME(0x76)', this.busAddr, this.busData, 'READ');
      } else {
        this.busData = 0xff;
        this.pushBusLog('I2C', 'R', `DEV(0x${dev.toString(16)})`, this.busAddr, 0xff, 'NACK');
      }
    } else if (cmd === 3) {
      // Full-duplex SPI exchange: write byte to SPI-mapped EEPROM shadow & return previous value
      const prev = this.eeprom[this.busAddr & 0xff];
      this.eeprom[this.busAddr & 0xff] = this.busData & 0xff;
      this.pushBusLog('SPI', 'W', `SPI(0x${dev.toString(16)})`, this.busAddr, this.busData, `RX=0x${prev.toString(16)}`);
      this.busData = prev;
    } else if (cmd === 4) {
      this.busData = this.rtc.getNow().getSeconds();
      this.pushBusLog('I2C', 'R', 'RTC(0x68)', this.busAddr, this.busData, 'SEC');
    }
    this.touch();
  }

  private pushBusLog(bus: 'I2C' | 'SPI' | 'MMIO' | 'PIO', dir: 'W' | 'R', dev: string, addr: number, data: number, note: string): void {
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
    // Fix bug #6: Support wave drive, 2-phase full-step, and 8-step half-step sequences!
    const coils = val & 0x0f;
    this.stepperCoils = coils;
    const halfStepSeq = [0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001];
    const idx = halfStepSeq.indexOf(coils);
    if (idx >= 0) {
      if (this.lastHalfStepIdx >= 0) {
        let diff = idx - this.lastHalfStepIdx;
        if (diff > 4) diff -= 8;
        if (diff < -4) diff += 8;
        this.stepperAngle = (this.stepperAngle + diff * 7.5 + 360) % 360;
      }
      this.lastHalfStepIdx = idx;
    }
    this.sampleLogic();
  }

  private findDevice(off: number): HardwareDevice | null {
    for (const dev of this.devices) {
      if (off >= dev.baseOffset && off < dev.baseOffset + dev.size) return dev;
    }
    return null;
  }

  /**
   * Non-destructive register read for UI/Register Inspector (Fix bug #2).
   * Never pops FIFO queues or alters hardware state.
   */
  public peekByte(addr: bigint): number {
    if (addr >= OLED_BASE && addr < OLED_BASE + BigInt(OLED_BYTES)) {
      return this.oledData[Number(addr - OLED_BASE)];
    }
    if (addr >= SD_WIN_BASE && addr < SD_WIN_BASE + BigInt(SD_WIN_SIZE)) {
      return this.sd.readWindow(Number(addr - SD_WIN_BASE));
    }
    if (addr >= ETH_TX_BASE && addr < ETH_TX_BASE + BigInt(ETH_TX_SIZE)) {
      return this.eth.readTxWindow(Number(addr - ETH_TX_BASE));
    }
    if (addr >= ETH_RX_BASE && addr < ETH_RX_BASE + BigInt(ETH_RX_SIZE)) {
      return this.eth.readRxWindow(Number(addr - ETH_RX_BASE));
    }
    if (addr >= SCOPE_WIN_BASE && addr < SCOPE_WIN_BASE + BigInt(SCOPE_WIN_SIZE)) {
      return this.scope.readWindow(Number(addr - SCOPE_WIN_BASE));
    }

    const off = Number(addr - HW_MMIO_BASE);
    if (off >= 0x50 && off < 0x70) return this.lcdMem[off - 0x50];

    const dev = this.findDevice(off);
    if (dev) return dev.peekByte(off - dev.baseOffset);

    switch (off) {
      case 0x00: return this.buttons & 0xff;
      case 0x01: return this.switches & 0xff;
      case 0x02: return this.keypadRowSel & 0x0f;
      case 0x03: {
        if (!this.keypadPressed) return 0;
        const rowBit = 1 << this.keypadPressed.row;
        return (this.keypadRowSel & rowBit) !== 0 ? (1 << this.keypadPressed.col) : 0;
      }
      case 0x04: return this.keypadQueue[0] ?? 0;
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
      case 0x40: return this.lcdCursor & 31;
      case 0x41: return this.lcdMem[this.lcdCursor & 31];
      case 0x42: return this.lcdCursor & 31;
      case 0x43: return this.lcdCtrl & 0xff;
      case 0x80: return this.buzzerFreq & 0xff;
      case 0x81: return (this.buzzerFreq >> 8) & 0xff;
      case 0x82: return this.buzzerCtrl & 0xff;
      case 0x90: return this.servoAngle & 0xff;
      case 0x91: return this.stepperCoils & 0x0f;
      case 0x92: return this.dcDir & 0x03;
      case 0x93: return this.dcPwm & 0xff;
      case 0xa0: return this.uartRxQueue[0] ?? 0;
      case 0xa1: return 0x60 | (this.uartRxQueue.length > 0 ? 0x01 : 0x00) | (this.uartOverrun ? 0x02 : 0x00);
      case 0xa2: return this.uartLoopback ? 0x10 : 0x00;
      case 0xb0: return this.busAddr & 0xff;
      case 0xb1: return this.busData & 0xff;
      case 0xb3: return this.busDev & 0xff;
      case 0xb8: return this.rtc.peekByte(0x02);
      case 0xb9: return this.rtc.peekByte(0x01);
      case 0xba: return this.rtc.peekByte(0x00);
      case 0xc0: return this.wdtTimeout & 0xff;
      case 0xc1: return (this.wdtTimeout >> 8) & 0xff;
      case 0xc3: return this.pic.irr & 0xff;
      case 0xc4: return this.pic.imr & 0xff;
      case 0xc5: return this.wdtFired ? 1 : 0;
      default: return 0;
    }
  }

  public readByte(addr: bigint): number {
    const off = Number(addr - HW_MMIO_BASE);
    if (off === 0x04) {
      const k = this.keypadQueue.shift() ?? 0;
      this.touch();
      return k;
    }
    if (off === 0xa0) {
      const b = this.uartRxQueue.shift() ?? 0;
      this.uartOverrun = false;
      this.touch();
      return b;
    }
    const dev = this.findDevice(off);
    if (dev) return dev.readByte(off - dev.baseOffset);
    return this.peekByte(addr);
  }

  public writeByte(addr: bigint, val: number): void {
    const b = val & 0xff;
    if (addr >= OLED_BASE && addr < OLED_BASE + BigInt(OLED_BYTES)) {
      this.oledData[Number(addr - OLED_BASE)] = b;
      this.touch();
      return;
    }
    if (addr >= SD_WIN_BASE && addr < SD_WIN_BASE + BigInt(SD_WIN_SIZE)) {
      this.sd.writeWindow(Number(addr - SD_WIN_BASE), b);
      this.touch();
      return;
    }
    if (addr >= ETH_TX_BASE && addr < ETH_TX_BASE + BigInt(ETH_TX_SIZE)) {
      this.eth.writeTxWindow(Number(addr - ETH_TX_BASE), b);
      this.touch();
      return;
    }
    if (addr >= SCOPE_WIN_BASE && addr < SCOPE_WIN_BASE + BigInt(SCOPE_WIN_SIZE)) {
      this.scope.writeWindow(Number(addr - SCOPE_WIN_BASE), b);
      this.touch();
      return;
    }

    const off = Number(addr - HW_MMIO_BASE);
    if (off >= 0x50 && off < 0x70) {
      this.lcdMem[off - 0x50] = b >= 32 && b <= 126 ? b : 0x20;
      this.touch();
      return;
    }

    const dev = this.findDevice(off);
    if (dev) {
      dev.writeByte(off - dev.baseOffset, b);
      if (dev.id === 'speaker' || dev.id === 'pwm') this.sampleLogic();
      this.touch();
      return;
    }

    switch (off) {
      case 0x02: this.keypadRowSel = b & 0x0f; this.touch(); break;
      case 0x20: this.leds = b; this.sampleLogic(); this.touch(); break;
      case 0x21: this.rgbR = b; this.touch(); break;
      case 0x22: this.rgbG = b; this.touch(); break;
      case 0x23: this.rgbB = b; this.touch(); break;
      // Fix bug #3: Writing raw segment bytes automatically clears auto-hex mode bit 0
      case 0x30: this.segRaw[0] = b; this.segMode &= ~1; this.touch(); break;
      case 0x31: this.segRaw[1] = b; this.segMode &= ~1; this.touch(); break;
      case 0x32: this.segRaw[2] = b; this.segMode &= ~1; this.touch(); break;
      case 0x33: this.segRaw[3] = b; this.segMode &= ~1; this.touch(); break;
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
      case 0x90: this.servoAngle = Math.min(180, b); this.sampleLogic(); this.touch(); break;
      case 0x91: this.updateStepper(b); this.touch(); break;
      case 0x92: this.dcDir = b & 0x03; this.touch(); break;
      case 0x93: this.dcPwm = b; this.sampleLogic(); this.touch(); break;
      case 0xa0: {
        this.uartTxLog = (this.uartTxLog + String.fromCharCode(b)).slice(-1024);
        this.uartTxPulse = true;
        if (this.uartLoopback) {
          if (this.uartRxQueue.length >= UART_RX_MAX) {
            this.uartOverrun = true;
          } else {
            this.uartRxQueue.push(b);
            this.pic.raiseIrq(IRQ_BITS.UART, 'UART Loopback');
          }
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
      // Legacy RTC write-through aliases (Fix bug #9)
      case 0xb8: this.rtc.writeByte(0x02, b); this.touch(); break;
      case 0xb9: this.rtc.writeByte(0x01, b); this.touch(); break;
      case 0xba: this.rtc.writeByte(0x00, b); this.touch(); break;
      // Fix bug #10: Updating WDT timeout clears stale wdtFired when disabled/reconfigured
      case 0xc0:
        this.wdtTimeout = (this.wdtTimeout & 0xff00) | b;
        this.wdtCounter = 0;
        if (this.wdtTimeout === 0) this.wdtFired = false;
        this.touch();
        break;
      case 0xc1:
        this.wdtTimeout = (this.wdtTimeout & 0x00ff) | (b << 8);
        this.wdtCounter = 0;
        if (this.wdtTimeout === 0) this.wdtFired = false;
        this.touch();
        break;
      case 0xc2:
        if (b !== 0) {
          this.wdtCounter = 0;
          this.wdtFired = false;
        }
        this.touch();
        break;
      case 0xc3: this.pic.irr &= ~b; this.touch(); break;
      case 0xc4: this.pic.imr = b; this.touch(); break;
      case 0xc5: if (b === 0) { this.wdtFired = false; this.wdtCounter = 0; } this.touch(); break;
      default: break;
    }
  }

  public readPort(port: number): number {
    switch (port & 0xffff) {
      case 0x20: return this.pic.peekByte(0x00);
      case 0x21: return this.pic.peekByte(0x01);
      case 0x40: return this.pit.peekByte(0x00);
      case 0x41: return this.pit.peekByte(0x02);
      case 0x42: return this.buzzerFreq & 0xff;
      case 0x43: return this.buzzerCtrl & 0xff;
      case 0x60: return this.buttons & 0xff;
      case 0x61: return this.switches & 0xff;
      case 0x62: return this.keypadRowSel & 0x0f;
      case 0x63: return this.readByte(HW_MMIO_BASE + 0x03n);
      case 0x64: return this.readByte(HW_MMIO_BASE + 0x04n);
      case 0x65: return this.readByte(HW_MMIO_BASE + 0x05n);
      case 0x80: return this.leds & 0xff;
      case 0x84: return this.segValue16 & 0xff;
      case 0x3f8: return this.readByte(HW_MMIO_BASE + 0xa0n);
      case 0x3fc: return this.readByte(HW_MMIO_BASE + 0xa2n);
      case 0x3fd: return this.readByte(HW_MMIO_BASE + 0xa1n);
      default: return 0;
    }
  }

  public writePort(port: number, val: number): void {
    switch (port & 0xffff) {
      case 0x20: this.pic.writeByte(0x03, val); this.touch(); break;
      case 0x21: this.pic.writeByte(0x01, val); this.touch(); break;
      case 0x40: this.pit.writeByte(0x00, val); this.touch(); break;
      case 0x41: this.pit.writeByte(0x02, val); this.touch(); break;
      case 0x42: this.writeByte(HW_MMIO_BASE + 0x80n, val); break;
      case 0x43:
        this.pit.writeByte(0x0c, val);
        this.writeByte(HW_MMIO_BASE + 0x82n, val);
        break;
      case 0x61: this.speaker.writeByte(0x01, val); this.sampleLogic(); this.touch(); break;
      case 0x62: this.writeByte(HW_MMIO_BASE + 0x02n, val); break;
      case 0x80: this.writeByte(HW_MMIO_BASE + 0x20n, val); break;
      case 0x84: this.writeByte(HW_MMIO_BASE + 0x34n, val); break;
      case 0x3f8: this.writeByte(HW_MMIO_BASE + 0xa0n, val); break;
      case 0x3fc: this.writeByte(HW_MMIO_BASE + 0xa2n, val); break;
      default: break;
    }
  }

  public getRegisterDocs(): DocumentedRegister[] {
    return buildFullRegisterDocs(this.devices);
  }

  public getDeviceStatuses(): DeviceStatusSummary[] {
    return [
      { id: 'inputs', name: 'Buttons, DIP & 4×4 Keypad', category: 'input', baseAddr: 0x520000, size: 0x06, status: `BTN=0x${this.buttons.toString(16)} SW=0x${this.switches.toString(16)} Q=${this.keypadQueue.length}`, irqBit: IRQ_BITS.BTN_KEYPAD, active: this.buttons !== 0 || this.keypadQueue.length > 0 },
      { id: 'adc', name: 'Potentiometer & Core Sensors', category: 'sensor', baseAddr: 0x520010, size: 0x07, status: `ADC=${this.potAdc12} T=${this.sensorTemp}°C L=${this.sensorLight}`, active: this.sensorWaveMode },
      { id: 'leds', name: '8-LED Bar & RGB', category: 'display', baseAddr: 0x520020, size: 0x04, status: `LED=0x${this.leds.toString(16).padStart(2, '0')} RGB(${this.rgbR},${this.rgbG},${this.rgbB})`, active: this.leds !== 0 || (this.rgbR | this.rgbG | this.rgbB) !== 0 },
      { id: 'seg7', name: '4-Digit 7-Segment', category: 'display', baseAddr: 0x520030, size: 0x07, status: this.segMode & 1 ? `HEX 0x${this.segValue16.toString(16).padStart(4, '0')}` : 'RAW', active: this.segValue16 !== 0 || this.segRaw.some((r) => r !== 0) },
      { id: 'lcd', name: 'HD44780 16×2 LCD', category: 'display', baseAddr: 0x520040, size: 0x30, status: `cur=${this.lcdCursor} ${(this.lcdCtrl & 8) ? 'OFF' : 'ON'}`, active: (this.lcdCtrl & 8) === 0 },
      { id: 'oled', name: 'SSD1306 128×64 OLED', category: 'display', baseAddr: 0x520400, size: 0x400, status: `theme=${this.oledTheme}`, active: this.oledData.some((v) => v !== 0) },
      { id: 'buzzer', name: 'Buzzer (Legacy)', category: 'audio-motion', baseAddr: 0x520080, size: 0x03, status: `${this.buzzerFreq}Hz ${(this.buzzerCtrl & 1) ? 'ON' : 'OFF'}`, active: (this.buzzerCtrl & 1) !== 0 },
      { id: 'motors', name: 'Servo, Stepper & DC Motor', category: 'audio-motion', baseAddr: 0x520090, size: 0x04, status: `SRV=${this.servoAngle}° STP=${this.stepperAngle}° DC=${this.dcPwm}`, active: this.dcPwm > 0 || this.stepperCoils !== 0 },
      { id: 'uart', name: 'UART COM1', category: 'serial-bus', baseAddr: 0x5200a0, size: 0x03, status: `TX=${this.uartTxLog.length}B RX=${this.uartRxQueue.length}B${this.uartOverrun ? ' OVR!' : ''}`, irqBit: IRQ_BITS.UART, active: this.uartTxLog.length > 0 || this.uartRxQueue.length > 0 },
      { id: 'eeprom', name: 'I²C / SPI & 256B EEPROM', category: 'serial-bus', baseAddr: 0x5200b0, size: 0x04, status: `dev=0x${this.busDev.toString(16)} log=${this.busLog.length}`, active: this.busLog.length > 0 },
      { id: 'wdt', name: 'Watchdog Timer (WDT)', category: 'timer-irq', baseAddr: 0x5200c0, size: 0x06, status: this.wdtFired ? 'EXPIRED!' : this.wdtTimeout > 0 ? `${this.wdtCounter}/${this.wdtTimeout}` : 'Disabled', irqBit: IRQ_BITS.WDT, active: this.wdtTimeout > 0 || this.wdtFired },
      ...this.devices.map((d) => d.getStatus()),
    ];
  }

  public getSnapshot(): HardwareSnapshot {
    let lcdChars = '';
    for (let i = 0; i < 32; i++) lcdChars += String.fromCharCode(this.lcdMem[i]);
    const now = this.rtc.getNow();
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
      uartOverrun: this.uartOverrun,
      uartLoopback: this.uartLoopback,
      busLog: this.busLog.slice(0, 20),
      eepromPreview: this.eeprom.slice(0, 32),
      wdtTimeout: this.wdtTimeout,
      wdtCounter: this.wdtCounter,
      wdtFired: this.wdtFired,
      irqPending: this.pic.irr,
      irqMask: this.pic.imr,
      logicSamples: this.logicSamples.slice(),
      pic: {
        irr: this.pic.irr,
        imr: this.pic.imr,
        isr: this.pic.isr,
        vectorBase: this.pic.vectorBase,
        activeVector: this.pic.getHighestPendingVector(),
        irqCount: this.pic.irqCount,
        lastIrq: this.pic.lastIrq,
      },
      pit: {
        reload: [...this.pit.reload] as [number, number, number],
        counter: [...this.pit.counter] as [number, number, number],
        ctrl: this.pit.ctrl,
        status: this.pit.status,
        ticks: this.pit.ticks,
      },
      rtc: {
        hour: now.getHours(),
        min: now.getMinutes(),
        sec: now.getSeconds(),
        alarmHour: this.rtc.alarmHour,
        alarmMin: this.rtc.alarmMin,
        alarmSec: this.rtc.alarmSec,
        ctrl: this.rtc.ctrl,
        status: this.rtc.status,
      },
      gpio: {
        ddrA: this.gpio.ddrA,
        outA: this.gpio.outA,
        inA: this.gpio.getEffectiveA(),
        ddrB: this.gpio.ddrB,
        outB: this.gpio.outB,
        inB: this.gpio.getEffectiveB(),
        intEn: this.gpio.intEn,
        intEdge: this.gpio.intEdge,
        intFlag: this.gpio.intFlag,
      },
      pwm: this.pwm.channels.map((c) => ({
        enabled: c.enabled,
        duty: c.duty,
        freq: c.freq,
        outputHigh: c.outputHigh,
      })),
      fan: {
        pwmTarget: this.fan.pwmTarget,
        rpm: this.fan.rpm,
        ctrl: this.fan.ctrl,
        status: this.fan.status,
      },
      speaker: {
        wave: this.speaker.wave,
        gate: this.speaker.gate,
        duration: this.speaker.duration,
        queue: this.speaker.queue.slice(),
      },
      sensorsExt: {
        humidityX10: this.sensorsExt.humidityX10,
        pressureHpa: this.sensorsExt.pressureHpa,
        ultrasonicDistCm: this.sensorsExt.ultrasonicDistCm,
        echoPulseUs: this.sensorsExt.echoPulseUs,
        usStatus: this.sensorsExt.usStatus,
        irAddr: this.sensorsExt.irAddr,
        irCmd: this.sensorsExt.irCmd,
        irStatus: this.sensorsExt.irStatus,
        irCarrierKhz: this.sensorsExt.irCarrierKhz,
        irProximity: this.sensorsExt.irProximity,
        ax: this.sensorsExt.ax,
        ay: this.sensorsExt.ay,
        az: this.sensorsExt.az,
        gx: this.sensorsExt.gx,
        gy: this.sensorsExt.gy,
        gz: this.sensorsExt.gz,
        imuWave: (this.sensorsExt.imuCtrl & 1) !== 0,
      },
      scope: {
        genWave: this.scope.genWave,
        genFreq: this.scope.genFreq,
        genAmp: this.scope.genAmp,
        genOffset: this.scope.genOffset,
        ctrl: this.scope.ctrl,
        timebase: this.scope.timebase,
        trigLevel: this.scope.trigLevel,
        trigMode: this.scope.trigMode,
        triggered: this.scope.triggered,
        samples: this.scope.samples.slice(),
      },
      sd: {
        lba: this.sd.lba,
        status: this.sd.status,
        sectorCount: this.sd.sectorCount,
        crc: this.sd.computeCrc(),
        readCount: this.sd.readCount,
        writeCount: this.sd.writeCount,
        bufferPreview: this.sd.buffer.slice(0, 64),
      },
      eth: {
        mac: this.eth.mac.map((m) => m.toString(16).padStart(2, '0')).join(':'),
        linkUp: (this.eth.ctrl & 1) !== 0,
        loopback: (this.eth.ctrl & 2) !== 0,
        rxReady: this.eth.rxReady,
        txLen: this.eth.txLen,
        rxLen: this.eth.rxLen,
        txCount: this.eth.txCount,
        rxCount: this.eth.rxCount,
        frameLog: this.eth.frameLog.slice(0, 10),
        rxPreview: this.eth.rxBuf.slice(0, 32),
      },
      eventLog: this.eventLog.slice(0, 40),
      deviceStatuses: this.getDeviceStatuses(),
    };
  }
}
