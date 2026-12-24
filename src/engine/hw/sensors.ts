/**
 * Modular Advanced Sensor Suite:
 * - BME280 Humidity & Pressure (0x5201A0..0x5201A7)
 * - Ultrasonic HC-SR04 (0x5201A8..0x5201AF)
 * - Infrared NEC Receiver & Proximity (0x5201B0..0x5201B7)
 * - 6-Axis IMU Accelerometer & Gyroscope (0x5201B8..0x5201BF + 0x5201E0..0x5201EF)
 */

import { DeviceStatusSummary, HardwareDevice, RegisterDef } from './types';

function readI16Le(v: number, byteIdx: 0 | 1): number {
  const n = (Math.round(v) & 0xffff);
  return byteIdx === 0 ? n & 0xff : (n >> 8) & 0xff;
}

export class EnvSensorsDevice implements HardwareDevice {
  readonly id = 'sensors-ext';
  readonly name = 'Environmental, Ultrasonic, IR & IMU Sensors';
  readonly category = 'sensor' as const;
  readonly baseOffset = 0x1a0;
  readonly size = 0x20;
  readonly registers: RegisterDef[] = [
    // BME280 Humidity & Pressure
    { offset: 0x00, name: 'BME_RH_LO', width: 8, access: 'R', desc: 'Relative Humidity low byte (0.1% units, e.g. 520 = 52.0%)' },
    { offset: 0x01, name: 'BME_RH_HI', width: 8, access: 'R', desc: 'Relative Humidity high byte' },
    { offset: 0x02, name: 'BME_PRESS_LO', width: 8, access: 'R', desc: 'Barometric Pressure low byte (hPa, e.g. 1013)' },
    { offset: 0x03, name: 'BME_PRESS_HI', width: 8, access: 'R', desc: 'Barometric Pressure high byte' },
    { offset: 0x04, name: 'BME_CTRL', width: 8, access: 'RW', desc: 'bit0=forced measure, bit1=heater on' },
    { offset: 0x05, name: 'BME_STATUS', width: 8, access: 'R', desc: 'bit0=data ready (1)' },
    // Ultrasonic HC-SR04
    { offset: 0x08, name: 'US_TRIG', width: 8, access: 'W', desc: 'Write 1 to fire 10µs ultrasonic trigger pulse' },
    { offset: 0x09, name: 'US_ECHO_LO', width: 8, access: 'R', desc: 'Echo pulse duration µs low byte (dist_cm × 58)' },
    { offset: 0x0a, name: 'US_ECHO_HI', width: 8, access: 'R', desc: 'Echo pulse duration µs high byte' },
    { offset: 0x0b, name: 'US_DIST_CM', width: 8, access: 'R', desc: 'Computed distance in cm (2..255)' },
    { offset: 0x0c, name: 'US_STATUS', width: 8, access: 'RW', desc: 'bit0=echo ready, bit1=out of range (write 0 to clear)' },
    // Infrared NEC Receiver & Proximity
    { offset: 0x10, name: 'IR_ADDR', width: 8, access: 'R', desc: 'Last received NEC address byte' },
    { offset: 0x11, name: 'IR_CMD', width: 8, access: 'R', desc: 'Last received NEC command byte' },
    { offset: 0x12, name: 'IR_STATUS', width: 8, access: 'W1C', desc: 'bit0=frame ready, bit1=repeat frame (W1C)' },
    { offset: 0x13, name: 'IR_CARRIER', width: 8, access: 'RW', desc: 'Carrier frequency kHz (default 38)' },
    { offset: 0x14, name: 'IR_PROX', width: 8, access: 'R', desc: 'IR proximity reflectance (0..255)' },
    // IMU quick aliases (full 12-byte int16 table at 0x5201E0)
    { offset: 0x18, name: 'IMU_AX_LO', width: 8, access: 'R', desc: 'Accel X low byte (int16 LE, mg)' },
    { offset: 0x19, name: 'IMU_AX_HI', width: 8, access: 'R', desc: 'Accel X high byte' },
    { offset: 0x1a, name: 'IMU_AY_LO', width: 8, access: 'R', desc: 'Accel Y low byte (int16 LE, mg)' },
    { offset: 0x1b, name: 'IMU_AY_HI', width: 8, access: 'R', desc: 'Accel Y high byte' },
    { offset: 0x1c, name: 'IMU_AZ_LO', width: 8, access: 'R', desc: 'Accel Z low byte (int16 LE, mg; ~1000 at rest)' },
    { offset: 0x1d, name: 'IMU_AZ_HI', width: 8, access: 'R', desc: 'Accel Z high byte' },
    { offset: 0x1e, name: 'IMU_CTRL', width: 8, access: 'RW', desc: 'bit0=motion wave mode, bit1=enable' },
    { offset: 0x1f, name: 'IMU_STATUS', width: 8, access: 'R', desc: 'bit0=sample ready' },
  ];

  // BME280
  public humidityX10 = 524; // 52.4% RH
  public pressureHpa = 1013; // 1013 hPa
  public bmeCtrl = 0;

  // Ultrasonic
  public ultrasonicDistCm = 65;
  public echoPulseUs = 65 * 58;
  public usStatus = 0x01; // echo ready

  // IR
  public irAddr = 0;
  public irCmd = 0;
  public irStatus = 0;
  public irCarrierKhz = 38;
  public irProximity = 40;

  // IMU
  public ax = 0;
  public ay = 0;
  public az = 1000;
  public gx = 0;
  public gy = 0;
  public gz = 0;
  public imuCtrl = 0x02; // enabled

  public triggerUltrasonic(): void {
    const d = Math.max(2, Math.min(255, Math.round(this.ultrasonicDistCm)));
    this.ultrasonicDistCm = d;
    this.echoPulseUs = Math.min(65535, d * 58);
    this.usStatus = d > 250 ? 0x03 : 0x01;
  }

  public injectIrCommand(addr: number, cmd: number, repeat = false): void {
    this.irAddr = addr & 0xff;
    this.irCmd = cmd & 0xff;
    this.irStatus = repeat ? 0x03 : 0x01;
  }

  public tick(stepNum: number): void {
    if ((this.imuCtrl & 0x01) && stepNum % 8 === 0) {
      const p = stepNum * 0.08;
      this.ax = Math.round(Math.sin(p) * 600);
      this.ay = Math.round(Math.cos(p * 0.7) * 450);
      this.az = Math.round(1000 + Math.sin(p * 1.4) * 120);
      this.gx = Math.round(Math.sin(p * 1.1) * 250);
      this.gy = Math.round(Math.cos(p * 0.9) * 180);
      this.gz = Math.round(Math.sin(p * 0.4) * 90);
    }
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return this.humidityX10 & 0xff;
      case 0x01: return (this.humidityX10 >> 8) & 0xff;
      case 0x02: return this.pressureHpa & 0xff;
      case 0x03: return (this.pressureHpa >> 8) & 0xff;
      case 0x04: return this.bmeCtrl;
      case 0x05: return 0x01;
      case 0x09: return this.echoPulseUs & 0xff;
      case 0x0a: return (this.echoPulseUs >> 8) & 0xff;
      case 0x0b: return this.ultrasonicDistCm & 0xff;
      case 0x0c: return this.usStatus;
      case 0x10: return this.irAddr;
      case 0x11: return this.irCmd;
      case 0x12: return this.irStatus;
      case 0x13: return this.irCarrierKhz;
      case 0x14: return this.irProximity;
      case 0x18: return readI16Le(this.ax, 0);
      case 0x19: return readI16Le(this.ax, 1);
      case 0x1a: return readI16Le(this.ay, 0);
      case 0x1b: return readI16Le(this.ay, 1);
      case 0x1c: return readI16Le(this.az, 0);
      case 0x1d: return readI16Le(this.az, 1);
      case 0x1e: return this.imuCtrl;
      case 0x1f: return (this.imuCtrl & 0x02) ? 0x01 : 0x00;
      default: return 0;
    }
  }

  public writeByte(off: number, val: number): void {
    const b = val & 0xff;
    switch (off) {
      case 0x04: this.bmeCtrl = b; break;
      case 0x08: if (b !== 0) this.triggerUltrasonic(); break;
      case 0x0c: this.usStatus &= ~b; break;
      case 0x12: this.irStatus &= ~b; break;
      case 0x13: this.irCarrierKhz = b; break;
      case 0x1e: this.imuCtrl = b; break;
      default: break;
    }
  }

  public reset(): void {
    this.humidityX10 = 524;
    this.pressureHpa = 1013;
    this.bmeCtrl = 0;
    this.ultrasonicDistCm = 65;
    this.echoPulseUs = 65 * 58;
    this.usStatus = 0x01;
    this.irAddr = 0;
    this.irCmd = 0;
    this.irStatus = 0;
    this.irCarrierKhz = 38;
    this.irProximity = 40;
    this.ax = 0;
    this.ay = 0;
    this.az = 1000;
    this.gx = 0;
    this.gy = 0;
    this.gz = 0;
    this.imuCtrl = 0x02;
  }

  public getStatus(): DeviceStatusSummary {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `${(this.humidityX10 / 10).toFixed(1)}%RH ${this.pressureHpa}hPa · US=${this.ultrasonicDistCm}cm`,
      active: (this.irStatus & 1) !== 0 || (this.imuCtrl & 1) !== 0,
    };
  }
}

export class ImuGyroDevice implements HardwareDevice {
  readonly id = 'imu-gyro';
  readonly name = 'IMU Gyroscope & Full Axis Table';
  readonly category = 'sensor' as const;
  readonly baseOffset = 0x1e0;
  readonly size = 0x10;
  readonly registers: RegisterDef[] = [
    { offset: 0x00, name: 'GYRO_X_LO', width: 8, access: 'R', desc: 'Gyroscope X low byte (int16 LE, 0.1 dps)' },
    { offset: 0x01, name: 'GYRO_X_HI', width: 8, access: 'R', desc: 'Gyroscope X high byte' },
    { offset: 0x02, name: 'GYRO_Y_LO', width: 8, access: 'R', desc: 'Gyroscope Y low byte (int16 LE, 0.1 dps)' },
    { offset: 0x03, name: 'GYRO_Y_HI', width: 8, access: 'R', desc: 'Gyroscope Y high byte' },
    { offset: 0x04, name: 'GYRO_Z_LO', width: 8, access: 'R', desc: 'Gyroscope Z low byte (int16 LE, 0.1 dps)' },
    { offset: 0x05, name: 'GYRO_Z_HI', width: 8, access: 'R', desc: 'Gyroscope Z high byte' },
  ];

  private env: EnvSensorsDevice;

  constructor(env: EnvSensorsDevice) {
    this.env = env;
  }

  public readByte(off: number): number {
    return this.peekByte(off);
  }

  public peekByte(off: number): number {
    switch (off) {
      case 0x00: return readI16Le(this.env.gx, 0);
      case 0x01: return readI16Le(this.env.gx, 1);
      case 0x02: return readI16Le(this.env.gy, 0);
      case 0x03: return readI16Le(this.env.gy, 1);
      case 0x04: return readI16Le(this.env.gz, 0);
      case 0x05: return readI16Le(this.env.gz, 1);
      default: return 0;
    }
  }

  public writeByte(): void {
    // Read-only sensor registers
  }

  public reset(): void {
    // Managed by EnvSensorsDevice
  }

  public getStatus(): DeviceStatusSummary {
    return {
      id: this.id,
      name: this.name,
      category: this.category,
      baseAddr: 0x520000 + this.baseOffset,
      size: this.size,
      status: `A(${this.env.ax},${this.env.ay},${this.env.az}) G(${this.env.gx},${this.env.gy},${this.env.gz})`,
      active: (this.env.imuCtrl & 0x02) !== 0,
    };
  }
}
