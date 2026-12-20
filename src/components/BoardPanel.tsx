import React, { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, RotateCcw, Send, Zap } from 'lucide-react';
import { HardwareSnapshot, KEYPAD_LAYOUT, VirtualHardwareBus } from '../engine/peripherals';

interface BoardPanelProps {
  hardware: VirtualHardwareBus;
  hwVersion: number;
  onSync: () => void;
}

const HEX_7SEG = [
  0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07,
  0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71,
];

const SevenSegDigit: React.FC<{ mask: number; green: boolean }> = ({ mask, green }) => {
  const on = green ? '#4ade80' : '#f43f5e';
  const off = '#262930';
  const seg = (bit: number) => ((mask & (1 << bit)) !== 0 ? on : off);
  return (
    <svg width={26} height={42} viewBox="0 0 26 42" className="shrink-0">
      <rect x={5} y={2} width={14} height={3.2} rx={1} fill={seg(0)} />
      <rect x={19.5} y={5} width={3.2} height={14} rx={1} fill={seg(1)} />
      <rect x={19.5} y={22} width={3.2} height={14} rx={1} fill={seg(2)} />
      <rect x={5} y={36.2} width={14} height={3.2} rx={1} fill={seg(3)} />
      <rect x={1.5} y={22} width={3.2} height={14} rx={1} fill={seg(4)} />
      <rect x={1.5} y={5} width={3.2} height={14} rx={1} fill={seg(5)} />
      <rect x={5} y={19.2} width={14} height={3.2} rx={1} fill={seg(6)} />
      <circle cx={24.2} cy={38} r={1.8} fill={seg(7)} />
    </svg>
  );
};

export const BoardPanel: React.FC<BoardPanelProps> = ({ hardware, hwVersion, onSync }) => {
  const snap: HardwareSnapshot = hardware.getSnapshot();
  const [audioMuted, setAudioMuted] = useState(true);
  const [uartInput, setUartInput] = useState('');
  const [uartHex, setUartHex] = useState(false);
  const [dcWheelAngle, setDcWheelAngle] = useState(0);
  const oledCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const logicCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const oscRef = useRef<OscillatorNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);

  // Render 128x64 monochrome OLED (SSD1306 vertical page buffer)
  useEffect(() => {
    const canvas = oledCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const colorMap: Record<string, string> = {
      cyan: '#38bdf8',
      amber: '#fbbf24',
      green: '#4ade80',
      white: '#f8fafc',
    };
    ctx.fillStyle = '#090b0f';
    ctx.fillRect(0, 0, 128, 64);
    ctx.fillStyle = colorMap[snap.oledTheme] ?? '#38bdf8';
    for (let page = 0; page < 8; page++) {
      for (let x = 0; x < 128; x++) {
        const b = snap.oledData[page * 128 + x];
        if (!b) continue;
        for (let bit = 0; bit < 8; bit++) {
          if (b & (1 << bit)) {
            ctx.fillRect(x, page * 8 + bit, 1, 1);
          }
        }
      }
    }
  }, [snap.oledData, snap.oledTheme, hwVersion]);

  // Render 8-channel Logic Analyzer scrolling timing diagram
  useEffect(() => {
    const canvas = logicCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#0c0e12';
    ctx.fillRect(0, 0, W, H);
    const channels = [
      { label: 'LED0', color: '#4ade80' },
      { label: 'LED1', color: '#38bdf8' },
      { label: 'LED2', color: '#fbbf24' },
      { label: 'BUZZ', color: '#f472b6' },
      { label: 'BTN0', color: '#a78bfa' },
      { label: 'PWM', color: '#fb923c' },
      { label: 'UART', color: '#22d3ee' },
      { label: 'STEP', color: '#e2e8f0' },
    ];
    const rowH = H / channels.length;
    const samples = snap.logicSamples;
    const dx = samples.length > 1 ? (W - 38) / Math.max(1, samples.length - 1) : 6;

    ctx.font = '9px monospace';
    channels.forEach((ch, c) => {
      const baseY = c * rowH + rowH - 3;
      const hiY = c * rowH + 3;
      ctx.strokeStyle = '#1b1f27';
      ctx.beginPath();
      ctx.moveTo(0, (c + 1) * rowH);
      ctx.lineTo(W, (c + 1) * rowH);
      ctx.stroke();

      ctx.fillStyle = ch.color;
      ctx.fillText(ch.label, 3, baseY - 1);

      if (samples.length === 0) return;
      ctx.strokeStyle = ch.color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      samples.forEach((s, i) => {
        const x = 36 + i * dx;
        const hi = (s.mask & (1 << c)) !== 0;
        const y = hi ? hiY : baseY;
        if (i === 0) ctx.moveTo(x, y);
        else {
          const prevHi = (samples[i - 1].mask & (1 << c)) !== 0;
          if (prevHi !== hi) ctx.lineTo(x, prevHi ? hiY : baseY);
          ctx.lineTo(x, y);
        }
      });
      ctx.stroke();
    });
  }, [snap.logicSamples, hwVersion]);

  // Web Audio square-wave piezo buzzer
  useEffect(() => {
    const enabled = (snap.buzzerCtrl & 1) !== 0 && !audioMuted && snap.buzzerFreq >= 40;
    if (!enabled) {
      if (gainRef.current && audioCtxRef.current) {
        gainRef.current.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.01);
      }
      return;
    }
    try {
      if (!audioCtxRef.current) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AC();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        gain.gain.value = 0;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        audioCtxRef.current = ctx;
        oscRef.current = osc;
        gainRef.current = gain;
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') ctx.resume();
      const vol = Math.max(0.01, ((snap.buzzerCtrl >> 4) & 0x0f) / 15) * 0.08;
      oscRef.current!.frequency.setTargetAtTime(Math.min(8000, snap.buzzerFreq), ctx.currentTime, 0.01);
      gainRef.current!.gain.setTargetAtTime(vol, ctx.currentTime, 0.01);
    } catch {
      // Web Audio blocked
    }
  }, [snap.buzzerCtrl, snap.buzzerFreq, audioMuted]);

  useEffect(() => {
    return () => {
      try {
        oscRef.current?.stop();
        audioCtxRef.current?.close();
      } catch {
        // ignore
      }
    };
  }, []);

  // Animate DC motor wheel when PWM > 0 and direction is fwd/rev
  useEffect(() => {
    if ((snap.dcDir !== 1 && snap.dcDir !== 2) || snap.dcPwm === 0) return;
    const dir = snap.dcDir === 1 ? 1 : -1;
    const stepDeg = (snap.dcPwm / 255) * 18 * dir;
    const id = window.setInterval(() => {
      setDcWheelAngle((a) => (a + stepDeg + 360) % 360);
    }, 50);
    return () => window.clearInterval(id);
  }, [snap.dcDir, snap.dcPwm]);

  // Compute 4 displayed 7-segment bitmasks
  const isAuto7Seg = (snap.segMode & 1) !== 0;
  const isGreen7Seg = (snap.segMode & 2) !== 0;
  const segDigits: [number, number, number, number] = isAuto7Seg
    ? [
        HEX_7SEG[(snap.segValue16 >> 12) & 0xf],
        HEX_7SEG[(snap.segValue16 >> 8) & 0xf],
        HEX_7SEG[(snap.segValue16 >> 4) & 0xf],
        HEX_7SEG[snap.segValue16 & 0xf],
      ]
    : snap.segRaw;

  const lcdLine1 = snap.lcdChars.slice(0, 16);
  const lcdLine2 = snap.lcdChars.slice(16, 32);
  const lcdBlue = (snap.lcdCtrl & 0x04) !== 0;
  const lcdBacklight = (snap.lcdCtrl & 0x01) !== 0;
  const dcRpm = snap.dcDir === 1 || snap.dcDir === 2 ? Math.round((snap.dcPwm / 255) * 3000) : 0;

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Header toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5 text-[10.5px]">
        <div className="font-mono text-[var(--text-muted)]">
          MMIO <span className="text-[var(--syn-label)]">0x520000..0x5207FF</span> · Ports{' '}
          <span className="text-[var(--syn-label)]">0x42/0x60/0x80/0x3F8</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAudioMuted((m) => !m)}
            className={`inline-flex items-center gap-1 border px-1.5 py-0.5 ${
              audioMuted
                ? 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
            }`}
            title="Enable/mute Web Audio piezo buzzer"
          >
            {audioMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
            {audioMuted ? 'Muted' : `${snap.buzzerFreq}Hz`}
          </button>
          <button
            type="button"
            onClick={() => {
              hardware.reset();
              onSync();
            }}
            className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Scrollable embedded lab grid */}
      <div className="flex-1 overflow-auto p-2.5 space-y-2.5">
        {/* 1. LEDs + RGB + 7-Segment */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-2">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>8-LED Bar &amp; RGB (0x520020 / 0x80)</span>
              <span className="font-mono text-[var(--text-muted)]">
                0x{snap.leds.toString(16).padStart(2, '0')}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {[7, 6, 5, 4, 3, 2, 1, 0].map((bit) => {
                  const lit = (snap.leds & (1 << bit)) !== 0;
                  return (
                    <div key={bit} className="flex flex-col items-center gap-0.5">
                      <div
                        className="h-4 w-4 rounded-full border border-black/40 transition-all"
                        style={{
                          backgroundColor: lit ? '#22c55e' : '#1f242c',
                          boxShadow: lit ? '0 0 8px #22c55e' : 'none',
                        }}
                      />
                      <span className="font-mono text-[9px] text-[var(--text-muted)]">L{bit}</span>
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-col items-center gap-0.5 pl-2 border-l border-[var(--border-hairline)]">
                <div
                  className="h-5 w-5 rounded-full border border-[var(--border-hairline)]"
                  style={{
                    backgroundColor: `rgb(${snap.rgbR},${snap.rgbG},${snap.rgbB})`,
                    boxShadow:
                      snap.rgbR + snap.rgbG + snap.rgbB > 10
                        ? `0 0 10px rgb(${snap.rgbR},${snap.rgbG},${snap.rgbB})`
                        : 'none',
                  }}
                />
                <span className="font-mono text-[8.5px] text-[var(--text-muted)]">RGB</span>
              </div>
            </div>
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>4-Digit 7-Segment (0x520030..36)</span>
              <span className="font-mono text-[var(--text-muted)]">
                {isAuto7Seg ? `HEX:${snap.segValue16.toString(16).padStart(4, '0').toUpperCase()}` : 'RAW'}
              </span>
            </div>
            <div className="flex items-center justify-center gap-1.5 bg-[#0a0c10] py-1.5 px-2 border border-[var(--border-hairline)]">
              {segDigits.map((m, i) => (
                <SevenSegDigit key={i} mask={m} green={isGreen7Seg} />
              ))}
            </div>
          </div>
        </div>

        {/* 2. 16x2 HD44780 LCD + 128x64 SSD1306 OLED */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>16×2 LCD HD44780 (0x520040..6F)</span>
              <span className="font-mono text-[var(--text-muted)]">CUR:{snap.lcdCursor}</span>
            </div>
            <div
              className="border-2 border-[#3b4252] px-2.5 py-2 font-mono text-[13px] leading-[18px] tracking-[0.14em] select-text"
              style={{
                backgroundColor: lcdBacklight ? (lcdBlue ? '#1d4ed8' : '#7ea83e') : '#1c2419',
                color: lcdBacklight ? (lcdBlue ? '#e0f2fe' : '#101d07') : '#38472f',
              }}
            >
              <div className="whitespace-pre">{lcdLine1}</div>
              <div className="whitespace-pre">{lcdLine2}</div>
            </div>
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>128×64 OLED SSD1306 (0x520400)</span>
              <div className="flex gap-1">
                {(['cyan', 'amber', 'green', 'white'] as const).map((th) => (
                  <button
                    key={th}
                    type="button"
                    onClick={() => {
                      hardware.setOledTheme(th);
                      onSync();
                    }}
                    className={`h-2.5 w-2.5 border ${snap.oledTheme === th ? 'border-white' : 'border-transparent'}`}
                    style={{
                      backgroundColor:
                        th === 'cyan' ? '#38bdf8' : th === 'amber' ? '#fbbf24' : th === 'green' ? '#4ade80' : '#f8fafc',
                    }}
                    title={`OLED ${th} theme`}
                  />
                ))}
              </div>
            </div>
            <canvas
              ref={oledCanvasRef}
              width={128}
              height={64}
              className="w-full max-w-[256px] border border-[var(--border-hairline)] bg-[#090b0f] [image-rendering:pixelated] mx-auto block"
            />
          </div>
        </div>

        {/* 3. Push Buttons, DIP Switches & 4x4 Calculator Keypad */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-2">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>Buttons &amp; DIP Switches (0x520000/01)</span>
              <span className="font-mono text-[var(--text-muted)]">
                B:{snap.buttons.toString(16).padStart(2, '0')} S:{snap.switches.toString(16).padStart(2, '0')}
              </span>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {[7, 6, 5, 4, 3, 2, 1, 0].map((bit) => (
                <button
                  key={`btn-${bit}`}
                  type="button"
                  onMouseDown={() => {
                    hardware.setButton(bit, true);
                    onSync();
                  }}
                  onMouseUp={() => {
                    hardware.setButton(bit, false);
                    onSync();
                  }}
                  onMouseLeave={() => {
                    if (snap.buttons & (1 << bit)) {
                      hardware.setButton(bit, false);
                      onSync();
                    }
                  }}
                  className={`border py-1 font-mono text-[9.5px] ${
                    snap.buttons & (1 << bit)
                      ? 'border-amber-400 bg-amber-500/30 text-amber-200'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  B{bit}
                </button>
              ))}
              {[7, 6, 5, 4, 3, 2, 1, 0].map((bit) => {
                const on = (snap.switches & (1 << bit)) !== 0;
                return (
                  <button
                    key={`sw-${bit}`}
                    type="button"
                    onClick={() => {
                      hardware.toggleSwitch(bit);
                      onSync();
                    }}
                    className={`border py-1 font-mono text-[9.5px] ${
                      on
                        ? 'border-emerald-500/60 bg-emerald-500/25 text-emerald-300'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                    }`}
                  >
                    {on ? '1' : '0'}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>4×4 Hex Keypad (0x520002..05)</span>
              <span className="font-mono text-[var(--text-muted)]">Q:{snap.keypadQueueLen}</span>
            </div>
            <div className="grid grid-cols-4 gap-1 max-w-[200px] mx-auto">
              {KEYPAD_LAYOUT.map((row, r) =>
                row.map((label, c) => (
                  <button
                    key={label}
                    type="button"
                    onMouseDown={() => {
                      hardware.pressKeypad(r, c);
                      onSync();
                    }}
                    onMouseUp={() => {
                      hardware.releaseKeypad();
                      onSync();
                    }}
                    onMouseLeave={() => hardware.releaseKeypad()}
                    className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1 font-mono text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] active:bg-[var(--accent)] active:text-white"
                  >
                    {label}
                  </button>
                )),
              )}
            </div>
          </div>
        </div>

        {/* 4. Potentiometer, Sensors & Motors */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5 text-[10.5px]">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>ADC &amp; Sensors (0x520010..16)</span>
              <label className="inline-flex items-center gap-1 font-normal normal-case text-[var(--text-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={snap.sensorWaveMode}
                  onChange={(e) => {
                    hardware.sensorWaveMode = e.target.checked;
                    onSync();
                  }}
                  className="accent-[var(--accent)]"
                />
                Wave
              </label>
            </div>
            <div className="grid grid-cols-[64px_1fr_44px] items-center gap-1.5 font-mono">
              <span className="text-[var(--text-muted)]">POT12</span>
              <input
                type="range"
                min={0}
                max={4095}
                value={snap.potAdc12}
                onChange={(e) => {
                  hardware.potAdc12 = Number(e.target.value);
                  onSync();
                }}
                className="accent-[var(--accent)]"
              />
              <span className="text-right tabular-nums">{snap.potAdc12}</span>

              <span className="text-[var(--text-muted)]">TEMP</span>
              <input
                type="range"
                min={0}
                max={100}
                value={snap.sensorTemp}
                onChange={(e) => {
                  hardware.sensorTemp = Number(e.target.value);
                  onSync();
                }}
                className="accent-rose-400"
              />
              <span className="text-right tabular-nums">{snap.sensorTemp}°C</span>

              <span className="text-[var(--text-muted)]">LIGHT</span>
              <input
                type="range"
                min={0}
                max={255}
                value={snap.sensorLight}
                onChange={(e) => {
                  hardware.sensorLight = Number(e.target.value);
                  onSync();
                }}
                className="accent-amber-400"
              />
              <span className="text-right tabular-nums">{snap.sensorLight}</span>

              <span className="text-[var(--text-muted)]">DIST</span>
              <input
                type="range"
                min={2}
                max={255}
                value={snap.sensorDist}
                onChange={(e) => {
                  hardware.sensorDist = Number(e.target.value);
                  onSync();
                }}
                className="accent-sky-400"
              />
              <span className="text-right tabular-nums">{snap.sensorDist}cm</span>
            </div>
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Servo · Stepper · DC Motor (0x520090..93)
            </div>
            <div className="grid grid-cols-3 gap-2 text-center font-mono text-[10px]">
              {/* Servo */}
              <div className="flex flex-col items-center">
                <svg width={56} height={36} viewBox="0 0 56 36">
                  <path d="M 8 32 A 20 20 0 0 1 48 32" fill="none" stroke="#334155" strokeWidth={2} />
                  <line
                    x1={28}
                    y1={32}
                    x2={28 + Math.cos(((180 - snap.servoAngle) * Math.PI) / 180) * 18}
                    y2={32 - Math.sin(((180 - snap.servoAngle) * Math.PI) / 180) * 18}
                    stroke="#38bdf8"
                    strokeWidth={2}
                  />
                  <circle cx={28} cy={32} r={2.5} fill="#e2e8f0" />
                </svg>
                <span className="text-[var(--text-muted)]">SRV {snap.servoAngle}°</span>
              </div>
              {/* Stepper */}
              <div className="flex flex-col items-center">
                <svg width={36} height={36} viewBox="0 0 36 36">
                  <circle cx={18} cy={18} r={14} fill="none" stroke="#334155" strokeWidth={2} />
                  <line
                    x1={18}
                    y1={18}
                    x2={18 + Math.sin((snap.stepperAngle * Math.PI) / 180) * 12}
                    y2={18 - Math.cos((snap.stepperAngle * Math.PI) / 180) * 12}
                    stroke="#fbbf24"
                    strokeWidth={2}
                  />
                </svg>
                <span className="text-[var(--text-muted)]">STP {snap.stepperAngle}°</span>
              </div>
              {/* DC Wheel */}
              <div className="flex flex-col items-center">
                <svg width={36} height={36} viewBox="0 0 36 36">
                  <g transform={`rotate(${dcWheelAngle} 18 18)`}>
                    <circle cx={18} cy={18} r={14} fill="none" stroke="#4ade80" strokeWidth={2} />
                    <line x1={18} y1={4} x2={18} y2={32} stroke="#4ade80" strokeWidth={1.2} />
                    <line x1={4} y1={18} x2={32} y2={18} stroke="#4ade80" strokeWidth={1.2} />
                  </g>
                </svg>
                <span className="text-[var(--text-muted)]">{dcRpm} RPM</span>
              </div>
            </div>
          </div>
        </div>

        {/* 5. UART COM1 + Watchdog & IRQs */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>UART COM1 (0x3F8 / 0x5200A0)</span>
              <div className="flex items-center gap-1.5 font-normal normal-case">
                <label className="inline-flex items-center gap-1 text-[var(--text-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={snap.uartLoopback}
                    onChange={(e) => {
                      hardware.uartLoopback = e.target.checked;
                      onSync();
                    }}
                    className="accent-[var(--accent)]"
                  />
                  Loop
                </label>
                <button
                  type="button"
                  onClick={() => setUartHex((h) => !h)}
                  className="border border-[var(--border-hairline)] px-1 text-[9.5px] text-[var(--text-muted)]"
                >
                  {uartHex ? 'HEX' : 'ASC'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    hardware.clearUart();
                    onSync();
                  }}
                  className="border border-[var(--border-hairline)] px-1 text-[9.5px] text-[var(--text-muted)]"
                >
                  Clr
                </button>
              </div>
            </div>
            <div className="h-14 overflow-auto border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-1.5 font-mono text-[10.5px] text-emerald-300 whitespace-pre-wrap break-all">
              {snap.uartTxLog
                ? uartHex
                  ? Array.from(snap.uartTxLog)
                      .map((c) => c.charCodeAt(0).toString(16).padStart(2, '0'))
                      .join(' ')
                  : snap.uartTxLog
                : '(no COM1 TX bytes)'}
            </div>
            <div className="flex gap-1">
              <input
                type="text"
                value={uartInput}
                onChange={(e) => setUartInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && uartInput) {
                    hardware.pushUartRx(uartInput + '\n');
                    setUartInput('');
                    onSync();
                  }
                }}
                placeholder={`RX queue (${snap.uartRxLen}B)...`}
                className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!uartInput) return;
                  hardware.pushUartRx(uartInput + '\n');
                  setUartInput('');
                  onSync();
                }}
                className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px]"
              >
                <Send className="h-2.5 w-2.5" />
                RX
              </button>
            </div>
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-2">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              <span>Watchdog &amp; IRQ Lines (0x5200C0..C5)</span>
              <button
                type="button"
                onClick={() => {
                  hardware.clearIrqs();
                  onSync();
                }}
                className="border border-[var(--border-hairline)] px-1.5 py-0.5 font-normal normal-case text-[9.5px] text-[var(--text-muted)]"
              >
                Clear
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1 font-mono text-[10px]">
              {[
                { bit: 0, name: 'IRQ0 BTN' },
                { bit: 1, name: 'IRQ1 TMR' },
                { bit: 2, name: 'IRQ2 UART' },
                { bit: 3, name: 'IRQ3 WDT' },
              ].map((irq) => {
                const active = (snap.irqPending & (1 << irq.bit)) !== 0;
                return (
                  <button
                    key={irq.bit}
                    type="button"
                    onClick={() => {
                      hardware.triggerIrq(irq.bit);
                      onSync();
                    }}
                    className={`inline-flex items-center justify-center gap-1 border py-1 ${
                      active
                        ? 'border-rose-500/60 bg-rose-500/20 text-rose-300'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    }`}
                    title="Click to assert hardware IRQ line"
                  >
                    <Zap className="h-2.5 w-2.5" />
                    {irq.name}
                  </button>
                );
              })}
            </div>
            <div className="font-mono text-[10px] text-[var(--text-muted)]">
              WDT: {snap.wdtTimeout > 0 ? `${snap.wdtCounter}/${snap.wdtTimeout} steps` : 'Disabled'}
              {snap.wdtFired && <span className="ml-2 font-semibold text-rose-400">FIRED!</span>}
            </div>
          </div>
        </div>

        {/* 6. Logic Analyzer */}
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            <span>8-Channel Logic Analyzer</span>
            <span className="font-mono text-[var(--text-muted)]">{snap.logicSamples.length} samples</span>
          </div>
          <canvas
            ref={logicCanvasRef}
            width={480}
            height={112}
            className="w-full border border-[var(--border-hairline)] bg-[#0c0e12]"
          />
        </div>

        {/* 7. I2C / SPI Virtual Bus Log */}
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 p-2 space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            I²C / SPI Bus Log &amp; EEPROM (0x5200B0..BA)
          </div>
          {snap.busLog.length === 0 ? (
            <div className="font-mono text-[10px] text-[var(--text-muted)]">
              Write addr→0x5200B0, data→0x5200B1, cmd→0x5200B2 (1=EEPROM W, 2=EEPROM R, 3=SPI, 4=RTC).
            </div>
          ) : (
            <div className="max-h-24 overflow-auto font-mono text-[10px]">
              {snap.busLog.map((t) => (
                <div key={t.id} className="flex gap-2 border-b border-[var(--border-hairline)]/30 py-0.5">
                  <span className="text-sky-400">{t.bus}</span>
                  <span className={t.dir === 'W' ? 'text-amber-400' : 'text-emerald-400'}>{t.dir}</span>
                  <span className="text-[var(--text-secondary)]">{t.dev}</span>
                  <span className="text-[var(--text-muted)]">
                    @{t.addr.toString(16).padStart(2, '0')}={t.data.toString(16).padStart(2, '0')}
                  </span>
                  <span className="ml-auto text-[var(--text-muted)]">#{t.step}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
