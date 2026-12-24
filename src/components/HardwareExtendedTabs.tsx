import React, { useMemo, useState } from 'react';
import { RotateCcw, Search, Zap, Radio, HardDrive, Network, Activity, Cpu } from 'lucide-react';
import {
  HardwareSnapshot,
  PIO_PORTS,
  VirtualHardwareBus,
  WINDOW_RANGES,
} from '../engine/peripherals';
import { LogicAnalyzerPanel } from './LogicAnalyzerPanel';

interface ExtProps {
  hardware: VirtualHardwareBus;
  snap: HardwareSnapshot;
  onSync: () => void;
}

const WAVE_NAMES = ['Sine', 'Square', 'Triangle', 'Sawtooth', 'Noise'];
const SPK_WAVES = ['Square', 'Triangle', 'Sine', 'Noise'];

export const ExtendedIoCards: React.FC<ExtProps> = ({ hardware, snap, onSync }) => {
  const [irAddrIn, setIrAddrIn] = useState('0x00');
  const [irCmdIn, setIrCmdIn] = useState('0x45');

  return (
    <div className="space-y-2.5">
      {/* GPIO Expansion + 4-ch PWM Bank */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <span>GPIO Expansion A/B (0x520140..48)</span>
            <button
              type="button"
              onClick={() => { hardware.resetDevice('gpio'); onSync(); }}
              className="border border-[var(--border-hairline)] px-1 text-[9px] font-normal normal-case text-[var(--text-muted)]"
            >
              Reset
            </button>
          </div>
          <div className="grid grid-cols-8 gap-1 font-mono text-[9px]">
            {[7, 6, 5, 4, 3, 2, 1, 0].map((pin) => {
              const isOut = (snap.gpio.ddrA & (1 << pin)) !== 0;
              const hi = (snap.gpio.inA & (1 << pin)) !== 0;
              return (
                <button
                  key={pin}
                  type="button"
                  onClick={() => {
                    if (!isOut) {
                      hardware.gpio.setExternalPinA(pin, !hi);
                      onSync();
                    }
                  }}
                  className={`border py-1 text-center ${
                    hi
                      ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                  }`}
                  title={`PA${pin} (${isOut ? 'OUT' : 'IN — click to toggle'})`}
                >
                  A{pin}
                  <div className="text-[7.5px] opacity-70">{isOut ? 'O' : 'I'}</div>
                </button>
              );
            })}
          </div>
          <div className="flex justify-between font-mono text-[9.5px] text-[var(--text-muted)]">
            <span>DDR: 0x{snap.gpio.ddrA.toString(16).padStart(2, '0')} · IN: 0x{snap.gpio.inA.toString(16).padStart(2, '0')}</span>
            <span>INT_FLAG: 0x{snap.gpio.intFlag.toString(16).padStart(2, '0')}</span>
          </div>
        </div>

        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <span>PWM Controller Bank CH0–3 (0x520160..74)</span>
            <button
              type="button"
              onClick={() => { hardware.resetDevice('pwm'); onSync(); }}
              className="border border-[var(--border-hairline)] px-1 text-[9px] font-normal normal-case text-[var(--text-muted)]"
            >
              Reset
            </button>
          </div>
          <div className="space-y-1 font-mono text-[9.5px]">
            {snap.pwm.map((ch, idx) => (
              <div key={idx} className="grid grid-cols-[44px_1fr_54px_24px] items-center gap-1.5">
                <span className={ch.enabled ? 'text-sky-400' : 'text-[var(--text-muted)]'}>
                  CH{idx} {ch.enabled ? 'ON' : 'OFF'}
                </span>
                <div className="h-2.5 border border-[var(--border-hairline)] bg-[#0b0d11]">
                  <div
                    className="h-full bg-sky-500/80 transition-all"
                    style={{ width: `${Math.round((ch.duty / 255) * 100)}%`, opacity: ch.enabled ? 1 : 0.25 }}
                  />
                </div>
                <span className="text-right text-[var(--text-muted)] tabular-nums">{ch.freq}Hz</span>
                <span className={`text-center ${ch.outputHigh ? 'text-emerald-400' : 'text-[var(--text-muted)]'}`}>
                  {ch.outputHigh ? 'HI' : 'LO'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Cooling Fan + Programmable Speaker */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <span>Cooling Fan &amp; Tach (0x5201C0..C4)</span>
            <span className={`font-mono ${(snap.fan.status & 2) ? 'text-rose-400' : 'text-emerald-400'}`}>
              {snap.fan.rpm} RPM {(snap.fan.status & 2) ? 'STALL!' : ''}
            </span>
          </div>
          <div className="grid grid-cols-[56px_1fr_44px] items-center gap-1.5 font-mono text-[10px]">
            <span className="text-[var(--text-muted)]">PWM</span>
            <input
              type="range"
              min={0}
              max={255}
              value={snap.fan.pwmTarget}
              onChange={(e) => {
                hardware.fan.writeByte(0, Number(e.target.value));
                onSync();
              }}
              className="accent-sky-400"
            />
            <span className="text-right tabular-nums">{Math.round((snap.fan.pwmTarget / 255) * 100)}%</span>
          </div>
          <div className="flex items-center justify-between text-[9.5px] font-mono text-[var(--text-muted)]">
            <label className="inline-flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={(snap.fan.ctrl & 4) !== 0}
                onChange={(e) => {
                  const next = e.target.checked ? (snap.fan.ctrl | 4) : (snap.fan.ctrl & ~4);
                  hardware.fan.writeByte(3, next | 2);
                  onSync();
                }}
                className="accent-rose-400"
              />
              Simulate Stall Fault (IRQ6)
            </label>
            <button
              type="button"
              onClick={() => { hardware.resetDevice('fan'); onSync(); }}
              className="border border-[var(--border-hairline)] px-1 text-[9px]"
            >
              Reset
            </button>
          </div>
        </div>

        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <span>Programmable Speaker (0x5201D0..D5 / 0x61)</span>
            <span className="font-mono text-[var(--text-muted)]">
              {SPK_WAVES[snap.speaker.wave]} · Q:{snap.speaker.queue.length}/16
            </span>
          </div>
          <div className="flex items-center justify-between font-mono text-[10px] text-[var(--text-muted)]">
            <span>Gate: <strong className={(snap.speaker.gate & 3) === 3 ? 'text-emerald-400' : ''}>{(snap.speaker.gate & 3) === 3 ? 'ON' : 'OFF'}</strong></span>
            <span>Dur: {snap.speaker.duration * 10}ms</span>
            <button
              type="button"
              onClick={() => { hardware.speaker.writeByte(5, 1); onSync(); }}
              className="border border-[var(--border-hairline)] px-1 text-[9px]"
            >
              Clear Q
            </button>
          </div>
          {snap.speaker.queue.length > 0 && (
            <div className="flex flex-wrap gap-1 font-mono text-[9px]">
              {snap.speaker.queue.slice(0, 8).map((t, i) => (
                <span key={i} className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1 py-0.5 text-amber-300">
                  {t.freq}Hz/{t.duration}ms
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* BME280 + Ultrasonic + IR + IMU */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-2">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          <span>BME280 · Ultrasonic HC-SR04 · IR NEC · 6-Axis IMU (0x5201A0..EF)</span>
          <label className="inline-flex cursor-pointer items-center gap-1 font-normal normal-case text-[var(--text-muted)]">
            <input
              type="checkbox"
              checked={snap.sensorsExt.imuWave}
              onChange={(e) => {
                hardware.sensorsExt.imuCtrl = e.target.checked ? 3 : 2;
                onSync();
              }}
              className="accent-[var(--accent)]"
            />
            Motion Wave
          </label>
        </div>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 font-mono text-[9.5px]">
          <div className="space-y-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1.5">
            <div className="text-[var(--text-muted)]">BME280</div>
            <div>RH: <strong className="text-sky-400">{(snap.sensorsExt.humidityX10 / 10).toFixed(1)}%</strong></div>
            <div>P: <strong className="text-emerald-400">{snap.sensorsExt.pressureHpa} hPa</strong></div>
            <input
              type="range" min={100} max={990} value={snap.sensorsExt.humidityX10}
              onChange={(e) => { hardware.sensorsExt.humidityX10 = Number(e.target.value); onSync(); }}
              className="w-full accent-sky-400"
            />
          </div>
          <div className="space-y-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1.5">
            <div className="text-[var(--text-muted)]">HC-SR04 Ultrasonic</div>
            <div>Dist: <strong className="text-amber-400">{snap.sensorsExt.ultrasonicDistCm} cm</strong></div>
            <div>Echo: <strong>{snap.sensorsExt.echoPulseUs} µs</strong></div>
            <input
              type="range" min={2} max={255} value={snap.sensorsExt.ultrasonicDistCm}
              onChange={(e) => { hardware.setUltrasonicDist(Number(e.target.value)); onSync(); }}
              className="w-full accent-amber-400"
            />
          </div>
          <div className="space-y-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1.5">
            <div className="text-[var(--text-muted)]">IR NEC (0x5201B0)</div>
            <div>A:{snap.sensorsExt.irAddr.toString(16).padStart(2, '0')} C:{snap.sensorsExt.irCmd.toString(16).padStart(2, '0')}</div>
            <div className="flex gap-1">
              <input value={irAddrIn} onChange={(e) => setIrAddrIn(e.target.value)} className="w-9 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 text-[9px]" />
              <input value={irCmdIn} onChange={(e) => setIrCmdIn(e.target.value)} className="w-9 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 text-[9px]" />
              <button
                type="button"
                onClick={() => {
                  hardware.sensorsExt.injectIrCommand(parseInt(irAddrIn, 16) || 0, parseInt(irCmdIn, 16) || 0);
                  onSync();
                }}
                className="border border-[var(--border-hairline)] px-1 text-[9px] text-amber-300"
              >
                <Radio className="inline h-2.5 w-2.5" />
              </button>
            </div>
          </div>
          <div className="space-y-0.5 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1.5">
            <div className="text-[var(--text-muted)]">6-Axis IMU (mg / dps)</div>
            <div>A: {snap.sensorsExt.ax},{snap.sensorsExt.ay},{snap.sensorsExt.az}</div>
            <div>G: {snap.sensorsExt.gx},{snap.sensorsExt.gy},{snap.sensorsExt.gz}</div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const ScopeSignalTab: React.FC<ExtProps> = ({ hardware, snap, onSync }) => {
  const w = 520;
  const h = 140;
  const pathD = useMemo(() => {
    const arr = snap.scope.samples;
    if (!arr.length) return '';
    return Array.from(arr)
      .map((v, i) => {
        const x = (i / (arr.length - 1)) * w;
        const y = h - 8 - (v / 255) * (h - 16);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [snap.scope.samples]);

  return (
    <div className="space-y-2.5">
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            Oscilloscope &amp; Waveform Generator (0x520180 / 0x520C00)
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[9.5px]">
            <select
              value={snap.scope.genWave}
              onChange={(e) => { hardware.scope.writeByte(0, Number(e.target.value)); onSync(); }}
              className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 py-0.5 outline-none"
            >
              {WAVE_NAMES.map((name, idx) => <option key={idx} value={idx}>{name}</option>)}
            </select>
            <button
              type="button"
              onClick={() => { hardware.scope.capture(); onSync(); }}
              className="border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300"
            >
              Capture
            </button>
          </div>
        </div>
        <div className="overflow-x-auto border border-[var(--border-hairline)] bg-[#080b0e] p-1">
          <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="w-full max-w-[580px] mx-auto block">
            {[0.25, 0.5, 0.75].map((f) => (
              <line key={f} x1={0} y1={h * f} x2={w} y2={h * f} stroke="#1a242c" strokeWidth={1} strokeDasharray="3 3" />
            ))}
            {[0.2, 0.4, 0.6, 0.8].map((f) => (
              <line key={f} x1={w * f} y1={0} x2={w * f} y2={h} stroke="#1a242c" strokeWidth={1} strokeDasharray="3 3" />
            ))}
            <line
              x1={0}
              y1={h - 8 - (snap.scope.trigLevel / 255) * (h - 16)}
              x2={w}
              y2={h - 8 - (snap.scope.trigLevel / 255) * (h - 16)}
              stroke="#f59e0b"
              strokeWidth={1}
              strokeDasharray="4 3"
              opacity={0.6}
            />
            {pathD && <path d={pathD} fill="none" stroke="#34d399" strokeWidth={1.8} />}
          </svg>
        </div>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 font-mono text-[9.5px] text-[var(--text-muted)]">
          <label className="flex items-center gap-1.5">
            Freq:
            <input type="range" min={50} max={2000} value={snap.scope.genFreq}
              onChange={(e) => { hardware.scope.genFreq = Number(e.target.value); hardware.scope.capture(); onSync(); }}
              className="min-w-0 flex-1 accent-emerald-400" />
            <span>{snap.scope.genFreq}Hz</span>
          </label>
          <label className="flex items-center gap-1.5">
            Amp:
            <input type="range" min={10} max={127} value={snap.scope.genAmp}
              onChange={(e) => { hardware.scope.writeByte(3, Number(e.target.value)); onSync(); }}
              className="min-w-0 flex-1 accent-emerald-400" />
            <span>{snap.scope.genAmp}</span>
          </label>
          <label className="flex items-center gap-1.5">
            TB:
            <input type="range" min={1} max={16} value={snap.scope.timebase}
              onChange={(e) => { hardware.scope.writeByte(6, Number(e.target.value)); onSync(); }}
              className="min-w-0 flex-1 accent-sky-400" />
            <span>{snap.scope.timebase}×</span>
          </label>
          <div className="text-right">
            Trig: <strong className={snap.scope.triggered ? 'text-emerald-400' : 'text-amber-400'}>
              {snap.scope.triggered ? 'LOCKED' : 'WAIT'}
            </strong>
          </div>
        </div>
      </div>

      <LogicAnalyzerPanel samples={snap.logicSamples} leds={snap.leds} irqPending={snap.irqPending} />
    </div>
  );
};

export const TimersIrqTab: React.FC<ExtProps> = ({ hardware, snap, onSync }) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const irqNames = ['BTN/KP', 'PIT', 'UART', 'WDT', 'RTC', 'GPIO', 'FAN', 'ETH'];

  return (
    <div className="space-y-2.5">
      {/* PIC */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-2">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          <span>PIC 8259 Interrupt Controller (0x520100..09 / Ports 0x20–21)</span>
          <div className="flex gap-1 font-mono text-[9.5px] font-normal normal-case">
            <button type="button" onClick={() => { hardware.pic.ackHighest(); onSync(); }} className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-sky-400">ACK</button>
            <button type="button" onClick={() => { hardware.pic.eoi(0x20); onSync(); }} className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-emerald-400">EOI</button>
            <button type="button" onClick={() => { hardware.clearIrqs(); onSync(); }} className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-[var(--text-muted)]">Clear</button>
          </div>
        </div>
        <div className="grid grid-cols-4 xl:grid-cols-8 gap-1 font-mono text-[9.5px]">
          {irqNames.map((name, bit) => {
            const pend = (snap.pic.irr & (1 << bit)) !== 0;
            const enabled = (snap.pic.imr & (1 << bit)) !== 0;
            const serv = (snap.pic.isr & (1 << bit)) !== 0;
            return (
              <div key={bit} className={`border p-1 space-y-1 ${pend ? 'border-rose-500/60 bg-rose-500/15' : serv ? 'border-amber-500/60 bg-amber-500/15' : 'border-[var(--border-hairline)] bg-[var(--bg-terminal)]'}`}>
                <div className="flex items-center justify-between">
                  <span className={pend ? 'text-rose-300 font-semibold' : 'text-[var(--text-secondary)]'}>Q{bit}</span>
                  <button
                    type="button"
                    onClick={() => { hardware.triggerIrq(bit); onSync(); }}
                    className="text-[var(--text-muted)] hover:text-amber-300"
                    title={`Assert IRQ${bit}`}
                  >
                    <Zap className="h-2.5 w-2.5" />
                  </button>
                </div>
                <div className="truncate text-[8.5px] text-[var(--text-muted)]">{name}</div>
                <label className="flex cursor-pointer items-center gap-1 text-[8px] text-[var(--text-muted)]">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => {
                      const next = e.target.checked ? (snap.pic.imr | (1 << bit)) : (snap.pic.imr & ~(1 << bit));
                      hardware.pic.writeByte(1, next);
                      onSync();
                    }}
                    className="accent-[var(--accent)]"
                  />
                  {enabled ? 'EN' : 'MSK'}
                </label>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-3 font-mono text-[9.5px] text-[var(--text-muted)]">
          <span>IRR: 0x{snap.pic.irr.toString(16).padStart(2, '0')}</span>
          <span>IMR: 0x{snap.pic.imr.toString(16).padStart(2, '0')}</span>
          <span>ISR: 0x{snap.pic.isr.toString(16).padStart(2, '0')}</span>
          <span>Vec: {snap.pic.activeVector === 0xff ? 'none' : `0x${snap.pic.activeVector.toString(16)}`}</span>
          <span>Count: {snap.pic.irqCount}</span>
        </div>
      </div>

      {/* PIT + RTC */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5 font-mono text-[10px]">
          <div className="flex items-center justify-between text-[10px] font-sans font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <span>PIT 8253 Timer (0x520110..1C / 0x40–43)</span>
            <span className="font-mono text-sky-400">ticks={snap.pit.ticks}</span>
          </div>
          {[0, 1, 2].map((ch) => (
            <div key={ch} className="flex items-center justify-between border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1">
              <span className={(snap.pit.ctrl & (1 << ch)) ? 'text-emerald-400' : 'text-[var(--text-muted)]'}>
                CH{ch} {(snap.pit.ctrl & (1 << ch)) ? 'RUN' : 'OFF'}
              </span>
              <span>Reload: {snap.pit.reload[ch]}</span>
              <span>Cnt: {snap.pit.counter[ch]}</span>
            </div>
          ))}
        </div>

        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5 font-mono text-[10px]">
          <div className="flex items-center justify-between text-[10px] font-sans font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <span>RTC &amp; Alarm (0x520120..2A)</span>
            <span className="font-mono text-emerald-300">
              {pad(snap.rtc.hour)}:{pad(snap.rtc.min)}:{pad(snap.rtc.sec)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[var(--text-muted)]">
            <span>Alarm: {pad(snap.rtc.alarmHour)}:{pad(snap.rtc.alarmMin)}:{pad(snap.rtc.alarmSec)}</span>
            <span className={snap.rtc.status & 1 ? 'text-rose-400 font-semibold' : ''}>
              {snap.rtc.status & 1 ? 'ALARM FIRED!' : (snap.rtc.ctrl & 1) ? 'ARMED' : 'OFF'}
            </span>
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => { hardware.rtc.writeByte(0x0a, 1); onSync(); }}
              className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-[9.5px]"
            >
              Ack Alarm
            </button>
            <button
              type="button"
              onClick={() => { hardware.resetDevice('rtc'); onSync(); }}
              className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-[9.5px]"
            >
              Reset RTC
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const StorageNetTab: React.FC<ExtProps> = ({ hardware, snap, onSync }) => {
  return (
    <div className="space-y-2.5">
      {/* SD Card */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <HardDrive className="h-3.5 w-3.5 text-amber-400" />
            Virtual SD Card (0x520200 / Window 0x520800..9FF)
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[9.5px]">
            <span>LBA: {snap.sd.lba}/{snap.sd.sectorCount - 1}</span>
            <button
              type="button"
              onClick={() => { hardware.sd.execCmd(1); onSync(); }}
              className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-emerald-400"
            >
              Read
            </button>
            <button
              type="button"
              onClick={() => { hardware.sd.execCmd(2); onSync(); }}
              className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-amber-400"
            >
              Write
            </button>
            <button
              type="button"
              onClick={() => { hardware.resetDevice('sd'); onSync(); }}
              className="border border-[var(--border-hairline)] px-1.5 py-0.5 text-[var(--text-muted)]"
            >
              Reset
            </button>
          </div>
        </div>
        <div className="max-h-24 overflow-auto border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1.5 font-mono text-[9.5px] text-[var(--text-secondary)]">
          {Array.from(snap.sd.bufferPreview)
            .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
            .join('')}
        </div>
        <div className="font-mono text-[9.5px] text-[var(--text-muted)]">
          R={snap.sd.readCount} · W={snap.sd.writeCount} · CRC=0x{snap.sd.crc.toString(16).padStart(2, '0')}
        </div>
      </div>

      {/* Ethernet */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <Network className="h-3.5 w-3.5 text-sky-400" />
            Ethernet MAC (0x520220 / TX 0x520A00 / RX 0x520B00)
          </div>
          <div className="flex items-center gap-2 font-mono text-[9.5px]">
            <span className={snap.eth.linkUp ? 'text-emerald-400' : 'text-rose-400'}>
              {snap.eth.linkUp ? 'LINK UP' : 'DOWN'}
            </span>
            <span className="text-[var(--text-muted)]">{snap.eth.mac}</span>
          </div>
        </div>
        <div className="flex items-center gap-3 font-mono text-[9.5px] text-[var(--text-muted)]">
          <span>TX: {snap.eth.txCount}</span>
          <span>RX: {snap.eth.rxCount}</span>
          <span>Loopback: {snap.eth.loopback ? 'ON' : 'OFF'}</span>
          <span className={snap.eth.rxReady ? 'text-amber-300' : ''}>RX Ready: {snap.eth.rxReady ? `${snap.eth.rxLen}B` : 'No'}</span>
        </div>
        {snap.eth.frameLog.length > 0 && (
          <div className="max-h-24 overflow-auto border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1 font-mono text-[9.5px] space-y-0.5">
            {snap.eth.frameLog.map((f) => (
              <div key={f.id} className="flex gap-2">
                <span className={f.dir === 'TX' ? 'text-amber-400' : 'text-emerald-400'}>{f.dir}</span>
                <span className="text-[var(--text-muted)]">{f.len}B</span>
                <span className="truncate text-[var(--text-secondary)]">{f.preview}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* I2C / SPI Bus Log */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          <span>I²C / SPI Bus Log &amp; EEPROM (0x5200B0..B3)</span>
          <button
            type="button"
            onClick={() => { hardware.resetDevice('eeprom'); onSync(); }}
            className="border border-[var(--border-hairline)] px-1 text-[9px] font-normal normal-case text-[var(--text-muted)]"
          >
            Clear
          </button>
        </div>
        {snap.busLog.length === 0 ? (
          <div className="font-mono text-[9.5px] text-[var(--text-muted)]">
            Write addr→0x5200B0, data→0x5200B1, dev→0x5200B3, cmd→0x5200B2 (1=I2C W, 2=I2C R, 3=SPI XFER, 4=RTC sec).
          </div>
        ) : (
          <div className="max-h-28 overflow-auto font-mono text-[9.5px]">
            {snap.busLog.map((t) => (
              <div key={t.id} className="flex gap-2 border-b border-[var(--border-hairline)]/30 py-0.5">
                <span className="text-sky-400">{t.bus}</span>
                <span className={t.dir === 'W' ? 'text-amber-400' : 'text-emerald-400'}>{t.dir}</span>
                <span className="text-[var(--text-secondary)]">{t.dev}</span>
                <span className="text-[var(--text-muted)]">@{t.addr.toString(16).padStart(2, '0')}={t.data.toString(16).padStart(2, '0')}</span>
                <span className="text-emerald-300/80">{t.note}</span>
                <span className="ml-auto text-[var(--text-muted)]">#{t.step}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const RegistersDocsTab: React.FC<ExtProps> = ({ hardware, snap, onSync }) => {
  const [query, setQuery] = useState('');
  const allDocs = useMemo(() => hardware.getRegisterDocs(), [hardware]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allDocs;
    return allDocs.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.deviceName.toLowerCase().includes(q) ||
        r.desc.toLowerCase().includes(q) ||
        `0x${r.absAddr.toString(16)}`.includes(q),
    );
  }, [allDocs, query]);

  return (
    <div className="space-y-2.5">
      {/* Device Status Matrix */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
          Active Peripherals ({snap.deviceStatuses.length})
        </div>
        <div className="max-h-40 overflow-auto space-y-1">
          {snap.deviceStatuses.map((dev) => (
            <div
              key={dev.id}
              className="flex items-center justify-between gap-2 border border-[var(--border-hairline)]/50 bg-[var(--bg-terminal)] px-2 py-1 font-mono text-[9.5px]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dev.active ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                <span className="truncate text-[var(--text-primary)]">{dev.name}</span>
                <span className="text-[var(--syn-label)]">0x{dev.baseAddr.toString(16)}</span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="hidden sm:inline text-[var(--text-muted)]">{dev.status}</span>
                <button
                  type="button"
                  onClick={() => { hardware.resetDevice(dev.id); onSync(); }}
                  className="text-[var(--text-muted)] hover:text-amber-300"
                  title={`Reset ${dev.name}`}
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Live Non-Destructive Register Inspector & Searchable Docs */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Live Register Map ({filtered.length} regs · non-destructive peek)
          </span>
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-1.5 h-3 w-3 text-[var(--text-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search reg / addr..."
              className="w-40 border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-0.5 pl-6 pr-1.5 font-mono text-[9.5px] outline-none"
            />
          </div>
        </div>
        <div className="max-h-56 overflow-auto border border-[var(--border-hairline)] bg-[var(--bg-terminal)]">
          <table className="w-full text-left font-mono text-[9.5px]">
            <thead className="sticky top-0 bg-[var(--bg-elevated)] text-[var(--text-muted)]">
              <tr>
                <th className="px-2 py-1">Addr</th>
                <th className="px-2 py-1">Register</th>
                <th className="px-1 py-1">Acc</th>
                <th className="px-2 py-1">Val</th>
                <th className="px-2 py-1">Description</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const v = hardware.peekByte(BigInt(r.absAddr));
                return (
                  <tr key={r.absAddr} className="border-t border-[var(--border-hairline)]/30 hover:bg-[var(--bg-hover)]/30">
                    <td className="px-2 py-0.5 text-[var(--syn-label)]">0x{r.absAddr.toString(16).toUpperCase()}</td>
                    <td className="px-2 py-0.5 text-[var(--text-primary)]">{r.name}</td>
                    <td className="px-1 py-0.5 text-amber-400">{r.access}</td>
                    <td className="px-2 py-0.5 text-sky-400 tabular-nums">0x{v.toString(16).padStart(2, '0')}</td>
                    <td className="px-2 py-0.5 text-[var(--text-muted)]">{r.desc}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Memory Windows & PIO Ports */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">MMIO Buffer Windows</div>
          {WINDOW_RANGES.map((w) => (
            <div key={w.name} className="flex justify-between gap-2 font-mono text-[9px] border-b border-[var(--border-hairline)]/25 py-0.5">
              <span className="text-[var(--text-primary)]">{w.name}</span>
              <span className="text-[var(--syn-label)]">0x{w.start.toString(16)}..0x{w.end.toString(16)}</span>
            </div>
          ))}
        </div>
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">x86 PIO Ports (IN/OUT)</div>
          <div className="max-h-32 overflow-auto">
            {PIO_PORTS.map((p) => (
              <div key={p.port} className="flex gap-2 font-mono text-[9px] border-b border-[var(--border-hairline)]/25 py-0.5">
                <span className="w-11 text-[var(--syn-num)]">0x{p.port.toString(16)}</span>
                <span className="w-6 text-amber-400">{p.access}</span>
                <span className="truncate text-[var(--text-muted)]">{p.device}: {p.desc}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Hardware Event Log */}
      <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          Hardware Event Log ({snap.eventLog.length})
        </div>
        {snap.eventLog.length === 0 ? (
          <div className="font-mono text-[9.5px] text-[var(--text-muted)]">No hardware events recorded yet.</div>
        ) : (
          <div className="max-h-28 overflow-auto font-mono text-[9.5px] space-y-0.5">
            {snap.eventLog.map((e) => (
              <div key={e.id} className="flex gap-2">
                <span className="w-10 text-[var(--text-muted)]">#{e.step}</span>
                <span className={`w-10 ${e.level === 'irq' ? 'text-rose-400' : e.level === 'warn' ? 'text-amber-400' : 'text-sky-400'}`}>
                  {e.device}
                </span>
                <span className="text-[var(--text-secondary)]">{e.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
