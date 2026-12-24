import React, { useMemo, useState } from 'react';
import { Trophy, CheckCircle2, XCircle, Play, Upload, Lightbulb } from 'lucide-react';
import {
  CHALLENGES,
  ChallengeCategory,
  ChallengeDef,
  ChallengeGradeResult,
  gradeChallenge,
  loadCompletedBadges,
  saveCompletedBadges,
} from '../engine/challenges';

interface ChallengesPanelProps {
  currentCode: string;
  onLoadChallengeCode: (title: string, code: string) => void;
}

const CATEGORIES: { id: 'all' | ChallengeCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'algorithms', label: 'Algo' },
  { id: 'stack', label: 'Stack' },
  { id: 'crackme', label: 'CTF' },
  { id: 'optimization', label: 'Golf' },
  { id: 'hardware', label: 'HW' },
];

export const ChallengesPanel: React.FC<ChallengesPanelProps> = ({
  currentCode,
  onLoadChallengeCode,
}) => {
  const [cat, setCat] = useState<'all' | ChallengeCategory>('all');
  const [selectedId, setSelectedId] = useState<string>(CHALLENGES[0].id);
  const [completed, setCompleted] = useState<string[]>(() => loadCompletedBadges());
  const [results, setResults] = useState<Record<string, ChallengeGradeResult>>({});
  const [showHint, setShowHint] = useState<Record<string, boolean>>({});

  const filtered = useMemo(
    () => (cat === 'all' ? CHALLENGES : CHALLENGES.filter((c) => c.category === cat)),
    [cat],
  );

  const selected: ChallengeDef =
    CHALLENGES.find((c) => c.id === selectedId) ?? CHALLENGES[0];

  const handleGrade = (ch: ChallengeDef) => {
    const res = gradeChallenge(ch, currentCode);
    setResults((prev) => ({ ...prev, [ch.id]: res }));
    if (res.passed && !completed.includes(ch.id)) {
      const next = [...completed, ch.id];
      setCompleted(next);
      saveCompletedBadges(next);
    }
  };

  const activeResult = results[selected.id];

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-surface)] text-xs">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-1">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCat(c.id)}
              className={`border px-2 py-0.5 ${
                cat === c.id
                  ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                  : 'border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-amber-400">
          <Trophy className="h-3.5 w-3.5" />
          {completed.length}/{CHALLENGES.length} Badges
        </div>
      </div>

      {/* Split body */}
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-auto md:grid-cols-[200px_1fr]">
        {/* Challenge list */}
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/30 md:border-b-0 md:border-r overflow-auto">
          {filtered.map((ch) => {
            const done = completed.includes(ch.id);
            const isSel = ch.id === selected.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setSelectedId(ch.id)}
                className={`flex w-full items-center justify-between border-b border-[var(--border-hairline)]/40 px-2.5 py-2 text-left transition-colors ${
                  isSel ? 'bg-[var(--accent)]/15 text-[var(--text-primary)]' : 'hover:bg-[var(--bg-hover)]/50 text-[var(--text-secondary)]'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[11px]">{ch.title}</div>
                  <div className="font-mono text-[9.5px] text-[var(--text-muted)]">
                    {ch.category} · {ch.difficulty}
                  </div>
                </div>
                {done && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
              </button>
            );
          })}
        </div>

        {/* Selected mission detail */}
        <div className="flex min-h-0 flex-col overflow-auto p-3 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">{selected.title}</h3>
                {completed.includes(selected.id) && (
                  <span className="border border-emerald-500/50 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9.5px] text-emerald-400">
                    ★ {selected.badge}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                {selected.description}
              </p>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onLoadChallengeCode(`${selected.id}.asm`, selected.starterCode)}
              className="inline-flex items-center gap-1.5 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)]"
            >
              <Upload className="h-3 w-3" />
              Load Starter into Tab
            </button>
            <button
              type="button"
              onClick={() => handleGrade(selected)}
              className="inline-flex items-center gap-1.5 border border-[var(--accent)] bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              <Play className="h-3 w-3" />
              Grade Current Editor
            </button>
            <button
              type="button"
              onClick={() => setShowHint((h) => ({ ...h, [selected.id]: !h[selected.id] }))}
              className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-amber-400"
            >
              <Lightbulb className="h-3 w-3" />
              Hint
            </button>
          </div>

          {showHint[selected.id] && (
            <div className="border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
              {selected.hint}
            </div>
          )}

          {/* Objectives */}
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/30 p-2.5 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Automated Grading Checks
            </div>
            {selected.checks.map((chk, idx) => {
              const resRow = activeResult?.details[idx];
              return (
                <div key={idx} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="flex items-center gap-1.5">
                    {resRow ? (
                      resRow.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5 text-rose-400" />
                      )
                    ) : (
                      <span className="h-2.5 w-2.5 rounded-full border border-[var(--border-hairline)]" />
                    )}
                    <span className={resRow ? (resRow.ok ? 'text-emerald-300' : 'text-rose-300') : 'text-[var(--text-primary)]'}>
                      {chk.label}
                    </span>
                  </span>
                  {resRow && <span className="text-[10px] text-[var(--text-muted)]">{resRow.actual}</span>}
                </div>
              );
            })}
          </div>

          {activeResult && (
            <div
              className={`border p-2 font-mono text-[11px] ${
                activeResult.passed
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-rose-500/50 bg-rose-500/15 text-rose-300'
              }`}
            >
              {activeResult.error ? (
                <div>Error: {activeResult.error}</div>
              ) : activeResult.passed ? (
                <div>PASSED! Earned badge "{selected.badge}" · {activeResult.steps} instr · {activeResult.codeBytes}B .text</div>
              ) : (
                <div>Not passed yet ({activeResult.steps} instr · {activeResult.codeBytes}B .text). Fix and re-grade!</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
