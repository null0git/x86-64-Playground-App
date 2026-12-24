/**
 * Automated Hardware Integration & Regression Suite.
 * Executes REAL NASM x86-64 programs through assembleProgram + X64Emulator
 * against every existing (repaired) and new virtual hardware peripheral.
 */

import { assembleProgram } from '../src/engine/assembler';
import { X64Emulator } from '../src/engine/emulator';

function runAsm(src: string, setup?: (emu: X64Emulator) => void, maxSteps = 5000): X64Emulator {
  const prog = assembleProgram(src, 'nasm');
  const errs = prog.diagnostics.filter((d) => d.severity === 'error');
  if (errs.length > 0) {
    throw new Error(`Assembly failed: ${errs.map((e) => `L${e.line}: ${e.message}`).join('; ')}\n${src}`);
  }
  const emu = new X64Emulator();
  emu.loadProgram(prog);
  setup?.(emu);
  emu.run(new Set(), maxSteps);
  const snap = emu.getSnapshot();
  if (snap.status === 'error' && snap.lastError) {
    throw new Error(`Runtime fault: ${snap.lastError}`);
  }
  return emu;
}

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL  ${name}: ${(err as Error).message}`);
    failed++;
  }
}

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

function eq<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

// 1. LEDs & RGB + PIO 0x80
test('LED bar, RGB & PIO 0x80', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov al, 0xA5
      out 0x80, al
      mov byte [0x520021], 255
      mov byte [0x520022], 128
      mov byte [0x520023], 64
      mov eax, 60
      xor edi, edi
      syscall
  `);
  const s = emu.hardware.getSnapshot();
  eq(s.leds, 0xa5, 'leds');
  eq(s.rgbR, 255, 'rgbR');
  eq(s.rgbG, 128, 'rgbG');
  eq(s.rgbB, 64, 'rgbB');
});

// 2. 7-Segment raw vs auto-hex conflict fix
test('7-Segment auto-hex to raw override fix', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov word [0x520034], 0x1234
      mov byte [0x520030], 0x3F
      mov eax, 60
      xor edi, edi
      syscall
  `);
  const s = emu.hardware.getSnapshot();
  eq(s.segValue16, 0x1234, 'segValue16');
  eq(s.segRaw[0], 0x3f, 'segRaw[0]');
  eq(s.segMode & 1, 0, 'auto-hex cleared after raw write');
});

// 3. HD44780 LCD commands & readback
test('HD44780 LCD commands, direct RAM & readback', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520040], 0x01 ; clear
      mov byte [0x520041], 'H'
      mov byte [0x520041], 'I'
      mov byte [0x520040], 0x80 ; home
      movzx rax, byte [0x520041] ; read char at cursor 0 -> 'H'
      mov byte [0x520040], 0x08 ; display off
      mov byte [0x520040], 0x18 ; shift left
      mov rdi, rax
      mov eax, 60
      syscall
  `);
  eq(emu.getSnapshot().exitCode, 'H'.charCodeAt(0), 'LCD readback char');
  const s = emu.hardware.getSnapshot();
  eq(s.lcdChars.charAt(0), 'I', 'shifted row 0 char 0');
  eq((s.lcdCtrl & 8) !== 0, true, 'display off bit set');
});

// 4. Stepper full-step and half-step + Servo + DC Motor
test('Stepper half-step/full-step, Servo clamp & DC motor', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520090], 220 ; clamped to 180
      mov byte [0x520091], 0b0001
      mov byte [0x520091], 0b0011
      mov byte [0x520091], 0b0010
      mov byte [0x520092], 1
      mov byte [0x520093], 200
      mov eax, 60
      xor edi, edi
      syscall
  `);
  const s = emu.hardware.getSnapshot();
  eq(s.servoAngle, 180, 'servo clamped');
  eq(s.stepperAngle, 15, 'stepper 2 half-steps = 15 deg');
  eq(s.dcDir, 1, 'dcDir');
  eq(s.dcPwm, 200, 'dcPwm');
});

// 5. UART COM1 loopback, RX cap & non-destructive peek
test('UART COM1 loopback, overrun & peekByte non-destructive', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov al, 0x10
      out 0x3fc, al ; enable loopback
      mov al, 'Z'
      out 0x3f8, al
      mov eax, 60
      xor edi, edi
      syscall
  `);
  eq(emu.hardware.peekByte(0x5200a0n), 'Z'.charCodeAt(0), 'peek returns Z');
  eq(emu.hardware.peekByte(0x5200a0n), 'Z'.charCodeAt(0), 'peek does not pop');
  eq(emu.hardware.readByte(0x5200a0n), 'Z'.charCodeAt(0), 'read pops Z');
  eq(emu.hardware.readByte(0x5200a0n), 0, 'queue now empty');
  emu.hardware.pushUartRx('A'.repeat(140));
  eq(emu.hardware.uartOverrun, true, 'UART overrun flag set on >128 bytes');
});

// 6. I2C EEPROM + SPI full-duplex exchange
test('I2C EEPROM read/write & SPI full-duplex exchange', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x5200b3], 0x50 ; EEPROM
      mov byte [0x5200b0], 0x05 ; addr
      mov byte [0x5200b1], 0x7E ; data
      mov byte [0x5200b2], 1    ; I2C write
      mov byte [0x5200b1], 0x00 ; clear
      mov byte [0x5200b2], 2    ; I2C read
      movzx rbx, byte [0x5200b1]
      mov byte [0x5200b1], 0x42 ; SPI swap writes 0x42, returns 0x7E
      mov byte [0x5200b2], 3
      movzx rdi, byte [0x5200b1]
      mov eax, 60
      syscall
  `);
  eq(emu.getSnapshot().exitCode, 0x7e, 'SPI returned previous byte 0x7E');
  eq(emu.hardware.eeprom[5], 0x42, 'SPI updated byte to 0x42');
});

// 7. IRQ masking & PIC IRR/IMR/ISR/EOI
test('PIC masks IRQs properly and manages IRR/ISR/EOI', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520101], 0x01 ; enable only IRQ0 (1=enabled, 0=masked)
      mov byte [0x520105], 0x30 ; vector base 0x30
      mov eax, 60
      xor edi, edi
      syscall
  `);
  emu.hardware.pushUartRx('X'); // IRQ2 masked -> should NOT latch
  eq(emu.hardware.pic.irr & (1 << 2), 0, 'IRQ2 blocked by IMR');
  emu.hardware.setButton(0, true); // IRQ0 unmasked -> latches!
  eq(emu.hardware.pic.irr & 1, 1, 'IRQ0 latched');
  eq(emu.hardware.pic.getHighestPendingVector(), 0x30, 'vector = base + 0');
  emu.hardware.pic.ackHighest();
  eq(emu.hardware.pic.isr & 1, 1, 'IRQ0 moved to ISR');
  emu.hardware.pic.eoi(0x20);
  eq(emu.hardware.pic.isr, 0, 'EOI cleared ISR');
});

// 8. PIT programmable divisor & IRQ1
test('PIT programmable divisor fires IRQ1 on terminal count', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520110], 5  ; reload = 5
      mov byte [0x520111], 0
      mov byte [0x520116], 1  ; enable CH0
      mov rcx, 20
    .wait:
      dec rcx
      jnz .wait
      mov eax, 60
      xor edi, edi
      syscall
  `);
  assert(emu.hardware.pit.ticks >= 4, `Expected >=4 PIT ticks, got ${emu.hardware.pit.ticks}`);
  assert((emu.hardware.pic.irr & (1 << 1)) !== 0, 'IRQ1 latched by PIT');
});

// 9. WDT timeout disable clears stale wdtFired
test('WDT timeout=0 clears stale wdtFired', () => {
  const emu = new X64Emulator();
  emu.hardware.writeByte(0x5200c0n, 2);
  emu.hardware.tick(1);
  const r = emu.hardware.tick(2);
  eq(r.wdtFired, true, 'WDT fired');
  emu.hardware.writeByte(0x5200c0n, 0); // disable
  eq(emu.hardware.wdtFired, false, 'wdtFired cleared on disable');
});

// 10. Settable RTC & Alarm IRQ4
test('RTC settable frozen time triggers Alarm IRQ4', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520129], 0x05 ; enable alarm (bit0) + freeze (bit2)
      mov byte [0x520122], 12   ; hour 12
      mov byte [0x520121], 30   ; min 30
      mov byte [0x520120], 45   ; sec 45
      mov byte [0x520128], 12   ; alarm hour
      mov byte [0x520127], 30   ; alarm min
      mov byte [0x520126], 45   ; alarm sec
      mov eax, 60
      xor edi, edi
      syscall
  `);
  eq(emu.hardware.rtc.status & 1, 1, 'RTC alarm fired');
  assert((emu.hardware.pic.irr & (1 << 4)) !== 0, 'IRQ4 raised');
});

// 11. GPIO Expansion DDR/OUT/IN & Edge IRQ5
test('GPIO DDR/OUT/IN & edge interrupt IRQ5', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520140], 0x0F ; PA0..3 out, PA4..7 in
      mov byte [0x520141], 0x05
      mov byte [0x520146], 0x10 ; enable IRQ on PA4
      mov byte [0x520147], 0x10 ; rising edge
      mov eax, 60
      xor edi, edi
      syscall
  `);
  emu.hardware.gpio.setExternalPinA(4, true);
  eq(emu.hardware.peekByte(0x520142n), 0x15, 'PA = out(0x05) | extIn(0x10)');
  eq(emu.hardware.gpio.intFlag & 0x10, 0x10, 'GPIO edge flag latched');
  assert((emu.hardware.pic.irr & (1 << 5)) !== 0, 'IRQ5 raised');
});

// 12. PWM Controller Bank (CH0..CH3)
test('PWM Bank 4 channels duty & output', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520160], 1   ; CH0 enable
      mov byte [0x520161], 255 ; 100% duty
      mov byte [0x520164], 1   ; CH1 enable
      mov byte [0x520165], 0   ; 0% duty
      mov eax, 60
      xor edi, edi
      syscall
  `);
  eq(emu.hardware.pwm.channels[0].outputHigh, true, 'CH0 100% high');
  eq(emu.hardware.pwm.channels[1].outputHigh, false, 'CH1 0% low');
});

// 13. Cooling Fan RPM feedback & stall IRQ6
test('Cooling Fan RPM curve and stall alert IRQ6', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x5201c0], 255 ; full PWM
      mov byte [0x5201c3], 0x07 ; enable + stall IRQ + force stall
      mov eax, 60
      xor edi, edi
      syscall
  `);
  eq(emu.hardware.fan.status & 2, 2, 'stall alarm bit set');
  assert((emu.hardware.pic.irr & (1 << 6)) !== 0, 'IRQ6 raised on fan stall');
});

// 14. Programmable Speaker & tone queue
test('Speaker tone queue & PC speaker port 0x61', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov word [0x520080], 880
      mov byte [0x5201d0], 2 ; sine
      mov byte [0x5201d2], 15 ; 150ms
      mov byte [0x5201d3], 1 ; push tone
      mov al, 3
      out 0x61, al
      mov eax, 60
      xor edi, edi
      syscall
  `);
  eq(emu.hardware.speaker.queue.length, 1, '1 tone queued');
  eq(emu.hardware.speaker.queue[0].freq, 880, 'tone freq');
  eq(emu.hardware.speaker.gate, 3, 'PC speaker gate ON');
});

// 15. BME280, Ultrasonic HC-SR04, IR NEC & IMU Accel/Gyro
test('Sensors: BME280, Ultrasonic echo, IR NEC & IMU', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x5201a8], 1 ; trig ultrasonic
      movzx rax, word [0x5201a9] ; echo pulse us
      mov rdi, rax
      mov eax, 60
      syscall
  `, (e) => {
    e.hardware.setUltrasonicDist(50);
    e.hardware.sensorsExt.injectIrCommand(0x12, 0x34);
  });
  eq(Number(emu.getSnapshot().regs.rdi), 50 * 58, 'ultrasonic echo us = dist * 58');
  eq(emu.hardware.peekByte(0x5201b0n), 0x12, 'IR NEC addr');
  eq(emu.hardware.peekByte(0x5201b1n), 0x34, 'IR NEC cmd');
  eq(emu.hardware.peekByte(0x5201a2n) | (emu.hardware.peekByte(0x5201a3n) << 8), 1013, 'BME280 hPa');
  eq(emu.hardware.peekByte(0x5201bcn) | (emu.hardware.peekByte(0x5201bdn) << 8), 1000, 'IMU AZ ~1g');
});

// 16. Oscilloscope & Waveform Generator
test('Oscilloscope & Waveform Generator sample window', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520180], 1   ; square wave
      mov byte [0x520183], 100 ; amp
      mov byte [0x520185], 0x07 ; gen on + scope run + capture
      mov eax, 60
      xor edi, edi
      syscall
  `);
  const s = emu.hardware.getSnapshot();
  eq(s.scope.genWave, 1, 'square wave selected');
  eq(emu.hardware.peekByte(0x52018cn), 200, 'Vpp = 200');
});

// 17. Virtual SD Card sector write & readback
test('Virtual SD Card sector write & readback', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520200], 3    ; LBA 3
      mov byte [0x520800], 'S'
      mov byte [0x520801], 'D'
      mov byte [0x520201], 2    ; WRITE sector 3
      mov byte [0x520800], 0
      mov byte [0x520801], 0
      mov byte [0x520201], 1    ; READ sector 3
      movzx rdi, byte [0x520800]
      mov eax, 60
      syscall
  `);
  eq(emu.getSnapshot().exitCode, 'S'.charCodeAt(0), 'SD sector readback S');
  eq(emu.hardware.sd.writeCount, 1, 'SD write count');
  eq(emu.hardware.sd.readCount, 1, 'SD read count');
});

// 18. Ethernet Controller loopback TX/RX & IRQ7
test('Ethernet loopback TX/RX & IRQ7', () => {
  const emu = runAsm(`
    section .text
    global _start
    _start:
      mov byte [0x520a00], 0xDE
      mov byte [0x520a01], 0xAD
      mov byte [0x520a02], 0xBE
      mov byte [0x520a03], 0xEF
      mov byte [0x520228], 4 ; tx len = 4
      mov byte [0x52022a], 1 ; send
      movzx rdi, byte [0x520b02] ; read RX[2] = 0xBE
      mov eax, 60
      syscall
  `);
  eq(emu.getSnapshot().exitCode, 0xbe, 'ETH loopback RX[2] = 0xBE');
  eq(emu.hardware.eth.rxReady, true, 'ETH rxReady');
  assert((emu.hardware.pic.irr & (1 << 7)) !== 0, 'IRQ7 raised');
});

// 19. Reset completeness check
test('Global reset clears all core & extended hardware state', () => {
  const emu = new X64Emulator();
  emu.hardware.writeByte(0x520020n, 0xff);
  emu.hardware.writeByte(0x520034n, 0xab);
  emu.hardware.writeByte(0x5200a2n, 0x10);
  emu.hardware.writeByte(0x520140n, 0xff);
  emu.hardware.writeByte(0x520200n, 7);
  emu.hardware.buttons = 0x55;
  emu.hardware.reset();
  eq(emu.hardware.leds, 0, 'leds reset');
  eq(emu.hardware.segMode, 0, 'segMode reset');
  eq(emu.hardware.buttons, 0, 'buttons reset');
  eq(emu.hardware.uartLoopback, false, 'uartLoopback reset');
  eq(emu.hardware.gpio.ddrA, 0, 'gpio reset');
  eq(emu.hardware.sd.lba, 0, 'sd lba reset');
});

console.log(`\nHardware test summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
