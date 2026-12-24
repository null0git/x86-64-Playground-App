/**
 * Shared types and constants for the modular Virtual Hardware Bus.
 * All devices communicate exclusively via MMIO (0x520000..0x520FFF) and x86 PIO ports.
 */

export const HW_MMIO_BASE = 0x520000n;
export const HW_MMIO_END = 0x521000n;
export const OLED_BASE = 0x520400n;
export const OLED_BYTES = 1024; // 128x64 / 8 pages

export const SD_WIN_BASE = 0x520800n;
export const SD_WIN_SIZE = 512;
export const ETH_TX_BASE = 0x520a00n;
export const ETH_TX_SIZE = 256;
export const ETH_RX_BASE = 0x520b00n;
export const ETH_RX_SIZE = 256;
export const SCOPE_WIN_BASE = 0x520c00n;
export const SCOPE_WIN_SIZE = 256;

export const KEYPAD_LAYOUT: string[][] = [
  ['1', '2', '3', 'A'],
  ['4', '5', '6', 'B'],
  ['7', '8', '9', 'C'],
  ['*', '0', '#', 'D'],
];

export type HwCategory =
  | 'input'
  | 'display'
  | 'audio-motion'
  | 'serial-bus'
  | 'timer-irq'
  | 'io-pwm'
  | 'sensor'
  | 'storage-net'
  | 'scope';

export interface RegisterDef {
  offset: number;
  name: string;
  width: 8 | 16;
  access: 'R' | 'W' | 'RW' | 'W1C';
  desc: string;
}

export interface PioPortDef {
  port: number;
  access: 'R' | 'W' | 'RW';
  device: string;
  desc: string;
}

export interface BusTransaction {
  id: number;
  bus: 'I2C' | 'SPI' | 'MMIO' | 'PIO';
  dir: 'W' | 'R';
  dev: string;
  addr: number;
  data: number;
  note: string;
  step: number;
}

export interface HwEventLogEntry {
  id: number;
  step: number;
  device: string;
  level: 'info' | 'irq' | 'warn' | 'err';
  message: string;
}

export interface LogicSample {
  step: number;
  // Bitmask: 0=LED0, 1=LED1, 2=LED2, 3=BUZZER, 4=BTN0, 5=PWM_HI, 6=UART_TX, 7=IRQ_ANY
  mask: number;
}

export interface DeviceStatusSummary {
  id: string;
  name: string;
  category: HwCategory;
  baseAddr: number;
  size: number;
  status: string;
  irqBit?: number;
  active: boolean;
}

export interface HardwareDevice {
  readonly id: string;
  readonly name: string;
  readonly category: HwCategory;
  readonly baseOffset: number; // relative to HW_MMIO_BASE
  readonly size: number;
  readonly registers: RegisterDef[];
  readByte(localOffset: number): number;
  peekByte(localOffset: number): number;
  writeByte(localOffset: number, val: number): void;
  tick?(stepNum: number): void;
  reset(): void;
  getStatus(): DeviceStatusSummary;
}

export const IRQ_BITS = {
  BTN_KEYPAD: 0, // IRQ0 - Buttons / Keypad
  PIT: 1,        // IRQ1 - Programmable Interval Timer
  UART: 2,       // IRQ2 - COM1 UART RX
  WDT: 3,        // IRQ3 - Watchdog Timer
  RTC: 4,        // IRQ4 - Real-Time Clock Alarm
  GPIO: 5,       // IRQ5 - GPIO Expansion Edge
  FAN: 6,        // IRQ6 - Cooling Fan Stall
  ETH: 7,        // IRQ7 - Ethernet RX Frame
} as const;
