import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Monitor, RotateCcw, Download, Keyboard } from 'lucide-react';
import { FB_HEIGHT, FB_WIDTH, VGA_COLS, VGA_ROWS } from '../engine/emulator';

interface DisplayPanelProps {
  getFramebuffer: () => Uint8Array;
  getVgaText: () => Uint8Array;
  fbVersion: number;
  pitTicks?: number;
  keyQueueLen?: number;
  onSendKey?: (code: number) => void;
  onClearDisplay: () => void;
}

export const DisplayPanel: React.FC<DisplayPanelProps> = ({
  getFramebuffer,
  getVgaText,
  fbVersion,
  pitTicks = 0,
  keyQueueLen = 0,
  onSendKey,
  onClearDisplay,
}) => {
  const [mode, setMode] = useState<'fb' | 'vga'>('fb');
  const [focused, setFocused] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (mode !== 'fb') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const fb = getFramebuffer();
    const img = ctx.createImageData(FB_WIDTH, FB_HEIGHT);
    img.data.set(fb);
    ctx.putImageData(img, 0, 0);
  }, [mode, fbVersion, getFramebuffer]);

  const vgaLines = useMemo(() => {
    const buf = getVgaText();
    const rows: string[] = [];
    for (let r = 0; r < VGA_ROWS; r++) {
      let line = '';
      for (let c = 0; c < VGA_COLS; c++) {
        const ch = buf[(r * VGA_COLS + c) * 2];
        line += ch >= 32 && ch <= 126 ? String.fromCharCode(ch) : ' ';
      }
      rows.push(line.replace(/\s+$/, ''));
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fbVersion, getVgaText]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!onSendKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      onSendKey(10);
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      onSendKey(8);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onSendKey(27);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      onSendKey(0x48);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onSendKey(0x50);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSendKey(0x4b);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSendKey(0x4d);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      onSendKey(e.key.charCodeAt(0));
    }
  };

  const exportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = 'x64-framebuffer.png';
    a.click();
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2">
        <div className="flex items-center gap-1">
          <Monitor className="h-3.5 w-3.5 text-[var(--accent)] mr-1" />
          <button
            type="button"
            onClick={() => setMode('fb')}
            className={`border px-2 py-0.5 text-[10.5px] ${
              mode === 'fb'
                ? 'border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--text-primary)]'
                : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
            }`}
          >
            GUI Framebuffer (0x500000)
          </button>
          <button
            type="button"
            onClick={() => setMode('vga')}
            className={`border px-2 py-0.5 text-[10.5px] ${
              mode === 'vga'
                ? 'border-[var(--accent)] bg-[var(--accent)]/20 text-[var(--text-primary)]'
                : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
            }`}
          >
            VGA Text (0xB8000)
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="hidden sm:inline font-mono text-[10px] text-[var(--text-muted)]">
            PIT:{pitTicks} · KBD:{keyQueueLen}
          </span>
          {mode === 'fb' && (
            <button
              type="button"
              onClick={exportPng}
              title="Save framebuffer PNG"
              className="inline-flex items-center gap-1 border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--bg-hover)]"
            >
              <Download className="h-3 w-3" /> PNG
            </button>
          )}
          <button
            type="button"
            onClick={onClearDisplay}
            title="Clear virtual screen"
            className="inline-flex items-center gap-1 border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--bg-hover)]"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div
        tabIndex={0}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={handleKeyDown}
        className={`flex flex-1 flex-col items-center justify-center overflow-auto bg-black p-3 outline-none ${
          focused ? 'ring-1 ring-inset ring-[var(--accent)]' : ''
        }`}
      >
        {mode === 'fb' ? (
          <div className="space-y-2 text-center">
            <canvas
              ref={canvasRef}
              width={FB_WIDTH}
              height={FB_HEIGHT}
              className="border border-zinc-700 bg-black"
              style={{ width: 480, height: 300, maxWidth: '100%', imageRendering: 'pixelated' }}
            />
            <div className="font-mono text-[10px] text-zinc-400">
              160×100 RGBA @ 0x500000 · PIT Timer @ 0x510000/0x510010 · KBD @ 0x510008/0x510009
            </div>
            <div className="flex items-center justify-center gap-1.5 text-[10px] text-zinc-500">
              <Keyboard className="h-3 w-3" />
              {focused
                ? 'Keyboard capture active (type or press arrow keys)'
                : 'Click screen to capture live keyboard events'}
            </div>
          </div>
        ) : (
          <pre className="h-full w-full overflow-auto border border-zinc-800 bg-black p-2 font-mono text-[11px] leading-[15px] text-emerald-300">
            {vgaLines.join('\n')}
          </pre>
        )}
      </div>
    </div>
  );
};
