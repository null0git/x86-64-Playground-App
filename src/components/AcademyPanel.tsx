import React, { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Lock,
  Play,
  RotateCcw,
  Lightbulb,
  ArrowUpRight,
  ChevronRight,
  Award,
} from 'lucide-react';
import {
  ACADEMY_CHAPTERS,
  AcademyGradeResult,
  loadAcademyCompleted,
  runAndGradeAcademy,
  saveAcademyCompleted,
} from '../engine/academy';

interface AcademyPanelProps {
  onOpenInEditor: (code: string) => void;
}

export const AcademyPanel: React.FC<AcademyPanelProps> = ({ onOpenInEditor }) => {
  const [completed, setCompleted] = useState<string[]>(() => loadAcademyCompleted());
  const [selectedIdx, setSelectedIdx] = useState<number>(() => {
    const done = loadAcademyCompleted();
    const firstOpen = ACADEMY_CHAPTERS.findIndex((c) => !done.includes(c.id));
    return firstOpen >= 0 ? firstOpen : 0;
  });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [showHint, setShowHint] = useState(false);
  const [result, setResult] = useState<AcademyGradeResult | null>(null);

  const chapter = ACADEMY_CHAPTERS[selectedIdx];
  const code = drafts[chapter.id] ?? chapter.starterCode;

  const isUnlocked = (idx: number) => idx === 0 || completed.includes(ACADEMY_CHAPTERS[idx - 1].id);
  const pct = Math.round((completed.length / ACADEMY_CHAPTERS.length) * 100);

  const handleSelectChapter = (idx: number) => {
    if (!isUnlocked(idx)) return;
    setSelectedIdx(idx);
    setShowHint(false);
    setResult(null);
  };

  const handleRunCheck = () => {
    const res = runAndGradeAcademy(chapter, code);
    setResult(res);
    if (res.passed && !completed.includes(chapter.id)) {
      const next = [...completed, chapter.id];
      setCompleted(next);
      saveAcademyCompleted(next);
    }
  };

  const nextIdx = selectedIdx + 1;
  const canAdvance = nextIdx < ACADEMY_CHAPTERS.length && completed.includes(chapter.id);

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Top Progress Strip */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[10.5px]">
        <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
          <BookOpen className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>NASM Academy: Start to Professional</span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[10px]">
          <Award className="h-3.5 w-3.5 text-amber-400" />
          <span>{completed.length}/{ACADEMY_CHAPTERS.length} chapters</span>
          <div className="h-2 w-24 border border-[var(--border-hairline)] bg-[var(--bg-terminal)]">
            <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-emerald-400">{pct}%</span>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row overflow-hidden">
        {/* Chapter List */}
        <div className="w-full md:w-52 shrink-0 overflow-y-auto border-b md:border-b-0 md:border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60">
          {ACADEMY_CHAPTERS.map((ch, idx) => {
            const unlocked = isUnlocked(idx);
            const done = completed.includes(ch.id);
            const active = idx === selectedIdx;
            return (
              <button
                key={ch.id}
                type="button"
                disabled={!unlocked}
                onClick={() => handleSelectChapter(idx)}
                className={`flex w-full items-start gap-2 border-b border-[var(--border-hairline)]/40 px-2.5 py-2 text-left transition-colors ${
                  active
                    ? 'bg-[var(--accent)]/15 text-[var(--text-primary)]'
                    : unlocked
                      ? 'hover:bg-[var(--bg-hover)]/50 text-[var(--text-secondary)]'
                      : 'opacity-45 cursor-not-allowed text-[var(--text-muted)]'
                }`}
              >
                <span className="mt-0.5 shrink-0">
                  {done ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : unlocked ? (
                    <span className="inline-flex h-3.5 w-3.5 items-center justify-center border border-[var(--border-hairline)] font-mono text-[8.5px]">
                      {ch.number}
                    </span>
                  ) : (
                    <Lock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="truncate font-medium text-[10.5px]">{ch.title}</div>
                  <div className="font-mono text-[8.5px] text-[var(--text-muted)]">{ch.level}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Lesson + Interactive Runner */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 space-y-3">
          {/* Header */}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Chapter {chapter.number}: {chapter.title}
              </h3>
              <span className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--accent)]">
                {chapter.level}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">{chapter.summary}</p>
          </div>

          {/* Why / How / When */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2 text-[10.5px]">
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2">
              <div className="mb-0.5 font-semibold uppercase tracking-wide text-[9.5px] text-sky-400">Why</div>
              <p className="text-[var(--text-secondary)] leading-relaxed">{chapter.why}</p>
            </div>
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2">
              <div className="mb-0.5 font-semibold uppercase tracking-wide text-[9.5px] text-emerald-400">How</div>
              <p className="text-[var(--text-secondary)] leading-relaxed">{chapter.how}</p>
            </div>
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2">
              <div className="mb-0.5 font-semibold uppercase tracking-wide text-[9.5px] text-amber-400">When to use</div>
              <p className="text-[var(--text-secondary)] leading-relaxed">{chapter.whenToUse}</p>
            </div>
          </div>

          {/* Key Instructions */}
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-2">
            <div className="mb-1 text-[9.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">Key Instructions</div>
            <div className="space-y-0.5 font-mono text-[10px]">
              {chapter.keyInstructions.map((ki) => (
                <div key={ki.mnem} className="flex gap-2">
                  <span className="w-36 shrink-0 text-[var(--syn-instr)]">{ki.mnem}</span>
                  <span className="text-[var(--text-secondary)] font-sans">{ki.desc}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Deep-dive sections */}
          {chapter.sections.map((sec) => (
            <div key={sec.heading} className="space-y-1">
              <div className="font-semibold text-[11px] text-[var(--text-primary)]">{sec.heading}</div>
              <p className="text-[10.5px] leading-relaxed text-[var(--text-secondary)]">{sec.body}</p>
              {sec.code && (
                <pre className="overflow-x-auto border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-2 font-mono text-[10px] text-[var(--syn-label)]">
                  {sec.code}
                </pre>
              )}
            </div>
          ))}

          {/* Gated Hands-On Challenge + Built-In Editor */}
          <div className="border border-[var(--accent)]/50 bg-[var(--bg-elevated)]/30 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[11px] text-[var(--text-primary)]">{chapter.challengeTitle}</div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowHint((h) => !h)}
                  className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] text-amber-400"
                >
                  <Lightbulb className="h-3 w-3" />
                  Hint
                </button>
                <button
                  type="button"
                  onClick={() => setDrafts((d) => ({ ...d, [chapter.id]: chapter.starterCode }))}
                  className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-muted)]"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInEditor(code)}
                  className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] text-[var(--text-secondary)]"
                  title="Send this code to the main IDE editor"
                >
                  <ArrowUpRight className="h-3 w-3" />
                  Main IDE
                </button>
              </div>
            </div>
            <p className="text-[10.5px] text-[var(--text-secondary)]">{chapter.challengePrompt}</p>
            {showHint && (
              <div className="border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-[10px] text-amber-300">
                Hint: {chapter.hint}
              </div>
            )}

            <textarea
              value={code}
              onChange={(e) => setDrafts((d) => ({ ...d, [chapter.id]: e.target.value }))}
              spellCheck={false}
              className="h-36 w-full resize-y border border-[var(--border-hairline)] bg-[var(--bg-terminal)] p-2 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleRunCheck}
                  className="inline-flex items-center gap-1.5 bg-[var(--accent)] px-3 py-1 font-medium text-[10.5px] text-white hover:bg-[var(--accent-hover)]"
                >
                  <Play className="h-3 w-3" />
                  Run &amp; Check Challenge
                </button>
                <button
                  type="button"
                  onClick={() => setDrafts((d) => ({ ...d, [chapter.id]: chapter.solutionCode }))}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Show Solution
                </button>
              </div>
              {canAdvance && (
                <button
                  type="button"
                  onClick={() => handleSelectChapter(nextIdx)}
                  className="inline-flex items-center gap-1 border border-emerald-500/60 bg-emerald-500/15 px-2.5 py-1 font-medium text-[10.5px] text-emerald-400"
                >
                  Next Chapter
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {result && (
              <div className={`border p-2 font-mono text-[10px] space-y-1.5 ${
                result.passed
                  ? 'border-emerald-500/50 bg-emerald-500/10'
                  : 'border-rose-500/50 bg-rose-500/10'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className={result.passed ? 'text-emerald-400' : 'text-rose-400'}>
                    {result.passed ? 'PASSED — Chapter Unlocked!' : result.error ? `Error: ${result.error}` : 'Not quite yet — check details below'}
                  </strong>
                  <span className="text-[var(--text-muted)]">
                    exit={result.exitCode ?? '—'} · steps={result.steps} · LED=0x{result.leds.toString(16).padStart(2, '0')}
                    {result.lcd ? ` · LCD="${result.lcd}"` : ''}
                  </span>
                </div>
                {result.stdout && (
                  <div className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-2 py-1 text-emerald-300 whitespace-pre-wrap">
                    {result.stdout}
                  </div>
                )}
                {result.details.map((d, i) => (
                  <div key={i} className="flex items-center justify-between gap-2">
                    <span className={d.ok ? 'text-emerald-300' : 'text-rose-300'}>
                      {d.ok ? '✓' : '✗'} {d.label}
                    </span>
                    <span className="text-[var(--text-muted)]">{d.actual}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
