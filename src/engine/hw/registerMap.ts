/**
 * Centralized, non-overlapping MMIO & PIO register map documentation
 * for every core and extended peripheral in the Virtual Hardware Bus.
 */

import { HardwareDevice, PioPortDef, RegisterDef } from './types';

export interface DocumentedRegister extends RegisterDef {
  deviceId: string;
  deviceName: string;
  category: string;
  absAddr: number;
}

export const CORE_REGISTERS: Omit<DocumentedRegister, 'deviceName'>[] = [
  // Inputs
  { deviceId: 'inputs', category: 'input', offset: 0x00, absAddr: 0x520000, name: 'BTN_STATE', width: 8, access: 'R', desc: 'Push buttons bitmask (bit0..7)' },
  { deviceId: 'inputs', category: 'input', offset: 0x01, absAddr: 0x520001, name: 'DIP_SWITCHES', width: 8, access: 'R', desc: '8-bit DIP switch bank' },
  { deviceId: 'inputs', category: 'input', offset: 0x02, absAddr: 0x520002, name: 'KEYPAD_ROW_SEL', width: 8, access: 'RW', desc: '4×4 keypad active row scan mask (bits 0..3)' },
  { deviceId: 'inputs', category: 'input', offset: 0x03, absAddr: 0x520003, name: 'KEYPAD_COL_READ', width: 8, access: 'R', desc: '4×4 keypad active column bitmask for selected row' },
  { deviceId: 'inputs', category: 'input', offset: 0x04, absAddr: 0x520004, name: 'KEYPAD_FIFO', width: 8, access: 'R', desc: 'Pop next ASCII key from keypad queue (0 if empty)' },
  { deviceId: 'inputs', category: 'input', offset: 0x05, absAddr: 0x520005, name: 'KEYPAD_READY', width: 8, access: 'R', desc: '1 if keypad queue has unread key' },
  // ADC & Core Sensors
  { deviceId: 'adc', category: 'sensor', offset: 0x10, absAddr: 0x520010, name: 'POT_ADC_LO', width: 8, access: 'R', desc: '12-bit potentiometer ADC low byte' },
  { deviceId: 'adc', category: 'sensor', offset: 0x11, absAddr: 0x520011, name: 'POT_ADC_HI', width: 8, access: 'R', desc: '12-bit potentiometer ADC high nibble' },
  { deviceId: 'adc', category: 'sensor', offset: 0x12, absAddr: 0x520012, name: 'POT_ADC_8', width: 8, access: 'R', desc: 'Potentiometer scaled to 8-bit (0..255)' },
  { deviceId: 'adc', category: 'sensor', offset: 0x14, absAddr: 0x520014, name: 'SENSOR_TEMP', width: 8, access: 'R', desc: 'Temperature sensor (°C, signed/unsigned byte)' },
  { deviceId: 'adc', category: 'sensor', offset: 0x15, absAddr: 0x520015, name: 'SENSOR_LIGHT', width: 8, access: 'R', desc: 'Ambient light sensor (0..255 lux scaled)' },
  { deviceId: 'adc', category: 'sensor', offset: 0x16, absAddr: 0x520016, name: 'SENSOR_DIST', width: 8, access: 'R', desc: 'Distance sensor (cm, synced with ultrasonic)' },
  // LEDs & RGB
  { deviceId: 'leds', category: 'display', offset: 0x20, absAddr: 0x520020, name: 'LED_BAR', width: 8, access: 'RW', desc: '8-LED bar bitmask (bit0=LED0 .. bit7=LED7)' },
  { deviceId: 'leds', category: 'display', offset: 0x21, absAddr: 0x520021, name: 'RGB_R', width: 8, access: 'RW', desc: 'RGB LED red intensity (0..255)' },
  { deviceId: 'leds', category: 'display', offset: 0x22, absAddr: 0x520022, name: 'RGB_G', width: 8, access: 'RW', desc: 'RGB LED green intensity (0..255)' },
  { deviceId: 'leds', category: 'display', offset: 0x23, absAddr: 0x520023, name: 'RGB_B', width: 8, access: 'RW', desc: 'RGB LED blue intensity (0..255)' },
  // 7-Segment Display
  { deviceId: 'seg7', category: 'display', offset: 0x30, absAddr: 0x520030, name: 'SEG_RAW0', width: 8, access: 'RW', desc: 'Digit 0 raw segments (clears auto-hex bit0)' },
  { deviceId: 'seg7', category: 'display', offset: 0x31, absAddr: 0x520031, name: 'SEG_RAW1', width: 8, access: 'RW', desc: 'Digit 1 raw segments (clears auto-hex bit0)' },
  { deviceId: 'seg7', category: 'display', offset: 0x32, absAddr: 0x520032, name: 'SEG_RAW2', width: 8, access: 'RW', desc: 'Digit 2 raw segments (clears auto-hex bit0)' },
  { deviceId: 'seg7', category: 'display', offset: 0x33, absAddr: 0x520033, name: 'SEG_RAW3', width: 8, access: 'RW', desc: 'Digit 3 raw segments (clears auto-hex bit0)' },
  { deviceId: 'seg7', category: 'display', offset: 0x34, absAddr: 0x520034, name: 'SEG_HEX_LO', width: 8, access: 'RW', desc: '16-bit auto-hex value low byte (sets bit0)' },
  { deviceId: 'seg7', category: 'display', offset: 0x35, absAddr: 0x520035, name: 'SEG_HEX_HI', width: 8, access: 'RW', desc: '16-bit auto-hex value high byte (sets bit0)' },
  { deviceId: 'seg7', category: 'display', offset: 0x36, absAddr: 0x520036, name: 'SEG_MODE', width: 8, access: 'RW', desc: 'bit0=auto-hex mode, bit1=green tint' },
  // HD44780 LCD
  { deviceId: 'lcd', category: 'display', offset: 0x40, absAddr: 0x520040, name: 'LCD_CMD', width: 8, access: 'RW', desc: 'W: HD44780 command (0x01 clr, 0x02 home, 0x04-07 entry, 0x08-0F disp, 0x10-1F shift, 0x80|ddram). R: busy/cursor' },
  { deviceId: 'lcd', category: 'display', offset: 0x41, absAddr: 0x520041, name: 'LCD_DATA', width: 8, access: 'RW', desc: 'W: write char & advance cursor. R: char at cursor' },
  { deviceId: 'lcd', category: 'display', offset: 0x42, absAddr: 0x520042, name: 'LCD_CURSOR', width: 8, access: 'RW', desc: 'LCD cursor position (0..31)' },
  { deviceId: 'lcd', category: 'display', offset: 0x43, absAddr: 0x520043, name: 'LCD_CTRL', width: 8, access: 'RW', desc: 'bit0=backlight, bit1=cursor, bit2=blue theme, bit3=display off' },
  // Legacy Buzzer
  { deviceId: 'buzzer', category: 'audio-motion', offset: 0x80, absAddr: 0x520080, name: 'BUZZ_FREQ_LO', width: 8, access: 'RW', desc: 'Buzzer frequency low byte (Hz)' },
  { deviceId: 'buzzer', category: 'audio-motion', offset: 0x81, absAddr: 0x520081, name: 'BUZZ_FREQ_HI', width: 8, access: 'RW', desc: 'Buzzer frequency high byte (Hz)' },
  { deviceId: 'buzzer', category: 'audio-motion', offset: 0x82, absAddr: 0x520082, name: 'BUZZ_CTRL', width: 8, access: 'RW', desc: 'bit0=on/off, bits4..7=volume (0..15)' },
  // Motors
  { deviceId: 'motors', category: 'audio-motion', offset: 0x90, absAddr: 0x520090, name: 'SERVO_ANGLE', width: 8, access: 'RW', desc: 'Servo target angle (0..180°)' },
  { deviceId: 'motors', category: 'audio-motion', offset: 0x91, absAddr: 0x520091, name: 'STEPPER_COILS', width: 8, access: 'RW', desc: 'Stepper 4-coil drive (supports wave, 2-phase full, and half-step)' },
  { deviceId: 'motors', category: 'audio-motion', offset: 0x92, absAddr: 0x520092, name: 'DC_DIR', width: 8, access: 'RW', desc: 'DC motor dir (0=stop, 1=fwd, 2=rev, 3=brake)' },
  { deviceId: 'motors', category: 'audio-motion', offset: 0x93, absAddr: 0x520093, name: 'DC_PWM', width: 8, access: 'RW', desc: 'DC motor PWM speed (0..255)' },
  // UART COM1
  { deviceId: 'uart', category: 'serial-bus', offset: 0xa0, absAddr: 0x5200a0, name: 'UART_DATA', width: 8, access: 'RW', desc: 'COM1 TX (W) / RX FIFO pop (R, capped 128B)' },
  { deviceId: 'uart', category: 'serial-bus', offset: 0xa1, absAddr: 0x5200a1, name: 'UART_LSR', width: 8, access: 'R', desc: 'bit0=RX ready, bit1=RX overrun, bit5/6=TX empty' },
  { deviceId: 'uart', category: 'serial-bus', offset: 0xa2, absAddr: 0x5200a2, name: 'UART_MCR', width: 8, access: 'RW', desc: 'bit4=internal loopback mode' },
  // I2C / SPI Bus
  { deviceId: 'i2c-spi', category: 'serial-bus', offset: 0xb0, absAddr: 0x5200b0, name: 'BUS_ADDR', width: 8, access: 'RW', desc: 'Target register/EEPROM byte address' },
  { deviceId: 'i2c-spi', category: 'serial-bus', offset: 0xb1, absAddr: 0xb1 + 0x520000, name: 'BUS_DATA', width: 8, access: 'RW', desc: 'Data byte for TX or last RX response' },
  { deviceId: 'i2c-spi', category: 'serial-bus', offset: 0xb2, absAddr: 0x5200b2, name: 'BUS_CMD', width: 8, access: 'W', desc: '1=I2C W, 2=I2C R, 3=SPI full-duplex XFER, 4=RTC sec' },
  { deviceId: 'i2c-spi', category: 'serial-bus', offset: 0xb3, absAddr: 0x5200b3, name: 'BUS_DEV', width: 8, access: 'RW', desc: '7-bit I2C addr (0x50=EEPROM, 0x68=RTC, 0x76=BME)' },
  // Legacy RTC mirror
  { deviceId: 'rtc', category: 'timer-irq', offset: 0xb8, absAddr: 0x5200b8, name: 'RTC_HOUR_LEGACY', width: 8, access: 'RW', desc: 'RTC hours alias (mirrors 0x520122)' },
  { deviceId: 'rtc', category: 'timer-irq', offset: 0xb9, absAddr: 0x5200b9, name: 'RTC_MIN_LEGACY', width: 8, access: 'RW', desc: 'RTC minutes alias (mirrors 0x520121)' },
  { deviceId: 'rtc', category: 'timer-irq', offset: 0xba, absAddr: 0x5200ba, name: 'RTC_SEC_LEGACY', width: 8, access: 'RW', desc: 'RTC seconds alias (mirrors 0x520120)' },
  // Watchdog & Legacy IRQ
  { deviceId: 'wdt', category: 'timer-irq', offset: 0xc0, absAddr: 0x5200c0, name: 'WDT_TIMEOUT_LO', width: 8, access: 'RW', desc: 'Watchdog timeout steps low byte (0=disable & clear)' },
  { deviceId: 'wdt', category: 'timer-irq', offset: 0xc1, absAddr: 0x5200c1, name: 'WDT_TIMEOUT_HI', width: 8, access: 'RW', desc: 'Watchdog timeout steps high byte' },
  { deviceId: 'wdt', category: 'timer-irq', offset: 0xc2, absAddr: 0x5200c2, name: 'WDT_KICK', width: 8, access: 'W', desc: 'Write non-zero (e.g. 0xA5) to pet/reset WDT' },
  { deviceId: 'pic', category: 'timer-irq', offset: 0xc3, absAddr: 0x5200c3, name: 'IRQ_PENDING', width: 8, access: 'RW', desc: 'IRQ IRR alias (write 1 to clear; mirrors PIC_IRR)' },
  { deviceId: 'pic', category: 'timer-irq', offset: 0xc4, absAddr: 0x5200c4, name: 'IRQ_MASK', width: 8, access: 'RW', desc: 'IRQ IMR alias (1=enabled; mirrors PIC_IMR)' },
  { deviceId: 'wdt', category: 'timer-irq', offset: 0xc5, absAddr: 0x5200c5, name: 'WDT_FIRED', width: 8, access: 'RW', desc: '1 if watchdog expired (write 0 to clear)' },
];

export const PIO_PORTS: PioPortDef[] = [
  { port: 0x20, access: 'RW', device: 'PIC', desc: 'PIC command / EOI (W) or IRR (R)' },
  { port: 0x21, access: 'RW', device: 'PIC', desc: 'PIC Interrupt Mask Register (IMR)' },
  { port: 0x40, access: 'RW', device: 'PIT', desc: 'PIT Channel 0 divisor low byte' },
  { port: 0x41, access: 'RW', device: 'PIT', desc: 'PIT Channel 1 divisor low byte' },
  { port: 0x42, access: 'RW', device: 'Buzzer/PIT', desc: 'Speaker / Buzzer frequency low byte' },
  { port: 0x43, access: 'RW', device: 'PIT/Buzzer', desc: 'PIT mode cmd (W) / Buzzer ctrl' },
  { port: 0x60, access: 'R', device: 'Inputs', desc: 'Push buttons bitmask' },
  { port: 0x61, access: 'RW', device: 'Speaker/SW', desc: 'Switches (R) / PC speaker gate bits 0..1 (W)' },
  { port: 0x62, access: 'RW', device: 'Keypad', desc: 'Keypad row selector' },
  { port: 0x63, access: 'R', device: 'Keypad', desc: 'Keypad column readback' },
  { port: 0x64, access: 'R', device: 'Keypad', desc: 'Keypad FIFO pop' },
  { port: 0x65, access: 'R', device: 'Keypad', desc: 'Keypad queue ready flag' },
  { port: 0x80, access: 'RW', device: 'LEDs', desc: '8-LED bar bitmask (POST display)' },
  { port: 0x84, access: 'RW', device: '7-Seg', desc: '7-Segment hex low byte' },
  { port: 0x3f8, access: 'RW', device: 'UART COM1', desc: 'COM1 TX / RX data byte' },
  { port: 0x3fc, access: 'RW', device: 'UART COM1', desc: 'COM1 Modem Control (bit4=loopback)' },
  { port: 0x3fd, access: 'R', device: 'UART COM1', desc: 'COM1 Line Status Register' },
];

export const WINDOW_RANGES = [
  { name: 'LCD Direct RAM (16×2)', start: 0x520050, end: 0x52006f, access: 'RW', desc: '32 ASCII bytes directly mapped to HD44780 display' },
  { name: 'SSD1306 OLED Framebuffer', start: 0x520400, end: 0x5207ff, access: 'RW', desc: '1024 bytes (128×64, 8 vertical pages)' },
  { name: 'SD Card Sector Window', start: 0x520800, end: 0x5209ff, access: 'RW', desc: '512-byte active sector transfer buffer' },
  { name: 'Ethernet TX Frame Buffer', start: 0x520a00, end: 0x520aff, access: 'RW', desc: '256-byte outgoing Ethernet frame' },
  { name: 'Ethernet RX Frame Buffer', start: 0x520b00, end: 0x520bff, access: 'R', desc: '256-byte incoming Ethernet frame' },
  { name: 'Oscilloscope Sample Buffer', start: 0x520c00, end: 0x520cff, access: 'RW', desc: '256 8-bit waveform samples' },
];

export function buildFullRegisterDocs(devices: HardwareDevice[]): DocumentedRegister[] {
  const coreNames: Record<string, string> = {
    inputs: 'Inputs & Keypad',
    adc: 'ADC & Core Sensors',
    leds: 'LED Bar & RGB',
    seg7: '4-Digit 7-Segment',
    lcd: 'HD44780 16×2 LCD',
    buzzer: 'Legacy Buzzer',
    motors: 'Servo, Stepper & DC',
    uart: 'UART COM1',
    'i2c-spi': 'I²C / SPI Bus & EEPROM',
    rtc: 'RTC (Real-Time Clock)',
    wdt: 'Watchdog Timer',
    pic: 'PIC (Interrupt Controller)',
  };

  const out: DocumentedRegister[] = CORE_REGISTERS.map((r) => ({
    ...r,
    deviceName: coreNames[r.deviceId] ?? r.deviceId,
  }));

  for (const dev of devices) {
    for (const reg of dev.registers) {
      out.push({
        ...reg,
        deviceId: dev.id,
        deviceName: dev.name,
        category: dev.category,
        absAddr: 0x520000 + dev.baseOffset + reg.offset,
      });
    }
  }
  out.sort((a, b) => a.absAddr - b.absAddr);
  return out;
}
