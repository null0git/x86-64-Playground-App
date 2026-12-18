import React, { useState } from 'react';
import { Plus, Trash2, Play, CheckCircle2, XCircle, FileText } from 'lucide-react';
import { OpenFdInfo, TestCase, TestResult, VfsFile } from '../engine/types';
import { formatHex64 } from '../engine/emulator';

interface VfsPanelProps {
  files: VfsFile[];
  onChangeFiles: (files: VfsFile[]) => void;
  openFds: OpenFdInfo[];
  heapBreak: bigint;
  onSyncFromRuntime: () => void;
}

export const VfsPanel: React.FC<VfsPanelProps> = ({
  files,
  onChangeFiles,
  openFds,
  heapBreak,
  onSyncFromRuntime,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(files[0]?.path ?? '');
  const [newPath, setNewPath] = useState('');

  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0] ?? null;

  const handleAddFile = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newPath.trim();
    if (!raw) return;
    const norm = raw.startsWith('/') ? raw : '/' + raw;
    if (!files.some((f) => f.path === norm)) {
      onChangeFiles([...files, { path: norm, content: '' }]);
    }
    setSelectedPath(norm);
    setNewPath('');
  };

  const handleDelete = (path: string) => {
    const next = files.filter((f) => f.path !== path);
    onChangeFiles(next);
    if (selectedPath === path) setSelectedPath(next[0]?.path ?? '');
  };

  const handleEditContent = (content: string) => {
    if (!activeFile) return;
    onChangeFiles(files.map((f) => (f.path === activeFile.path ? { ...f, content } : f)));
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden text-xs">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5 text-[10.5px]">
        <div className="font-mono text-[var(--text-muted)]">
          brk: <span className="text-[var(--text-primary)]">{formatHex64(heapBreak, 6)}</span>
          <span className="mx-2 opacity-40">|</span>
          open fds: <span className="text-[var(--text-primary)]">{openFds.length}</span>
        </div>
        <button
          type="button"
          onClick={onSyncFromRuntime}
          title="Pull writes made via sys_write into editor"
          className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          Refresh
        </button>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* File list */}
        <div className="flex w-44 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40">
          <form onSubmit={handleAddFile} className="flex items-center gap-1 border-b border-[var(--border-hairline)] p-1.5">
            <input
              type="text"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              placeholder="/data.txt"
              className="min-w-0 flex-1 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              title="Add virtual file"
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Plus className="h-3 w-3" />
            </button>
          </form>

          <div className="flex-1 overflow-auto">
            {files.length === 0 ? (
              <div className="p-2 text-[10.5px] text-[var(--text-muted)]">No virtual files.</div>
            ) : (
              files.map((f) => {
                const active = activeFile?.path === f.path;
                return (
                  <div
                    key={f.path}
                    onClick={() => setSelectedPath(f.path)}
                    className={`flex cursor-pointer items-center justify-between gap-1 px-2 py-1 font-mono text-[11px] ${
                      active
                        ? 'bg-[var(--accent)]/18 text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1 truncate">
                      <FileText className="h-3 w-3 shrink-0 opacity-70" />
                      <span className="truncate">{f.path}</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(f.path);
                      }}
                      className="text-[var(--text-muted)] hover:text-[var(--state-err)]"
                      title="Delete virtual file"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {openFds.length > 0 && (
            <div className="border-t border-[var(--border-hairline)] p-1.5 font-mono text-[10px] text-[var(--text-muted)]">
              {openFds.map((fd) => (
                <div key={fd.fd} className="truncate">
                  fd {fd.fd}: {fd.path} @{fd.offset}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* File editor */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {activeFile ? (
            <>
              <div className="shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 px-2.5 py-1 font-mono text-[10.5px] text-[var(--syn-label)]">
                {activeFile.path} ({activeFile.content.length} bytes)
              </div>
              <textarea
                value={activeFile.content}
                onChange={(e) => handleEditContent(e.target.value)}
                spellCheck={false}
                placeholder="File contents visible to sys_open / sys_openat / sys_read..."
                className="flex-1 resize-none bg-[var(--bg-terminal)] p-2.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
              />
            </>
          ) : (
            <div className="p-4 text-[11px] text-[var(--text-muted)]">
              Create a virtual file (e.g. <code className="font-mono">/notes.txt</code>) to test{' '}
              <code className="font-mono">sys_open</code>, <code className="font-mono">sys_read</code>,{' '}
              <code className="font-mono">sys_write</code>, <code className="font-mono">sys_lseek</code>, and{' '}
              <code className="font-mono">sys_close</code> completely offline.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface TestsPanelProps {
  tests: TestCase[];
  results: TestResult[];
  onChangeTests: (tests: TestCase[]) => void;
  onRunTests: () => void;
}

export const TestsPanel: React.FC<TestsPanelProps> = ({
  tests,
  results,
  onChangeTests,
  onRunTests,
}) => {
  const [name, setName] = useState('');
  const [expOut, setExpOut] = useState('');
  const [expExit, setExpExit] = useState('0');
  const [expReg, setExpReg] = useState('');
  const [expRegVal, setExpRegVal] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const tName = name.trim() || `Test #${tests.length + 1}`;
    const exitNum = expExit.trim() === '' ? null : parseInt(expExit.trim(), 10);
    const tc: TestCase = {
      id: `tc-${Date.now()}`,
      name: tName,
      expectedStdout: expOut !== '' ? expOut.replace(/\\n/g, '\n') : undefined,
      expectedExitCode: exitNum !== null && !Number.isNaN(exitNum) ? exitNum : null,
      expectedReg:
        expReg.trim() && expRegVal.trim()
          ? { reg: expReg.trim().toLowerCase(), value: expRegVal.trim() }
          : undefined,
    };
    onChangeTests([...tests, tc]);
    setName('');
    setExpOut('');
    setExpReg('');
    setExpRegVal('');
  };

  const resultById = new Map(results.map((r) => [r.id, r]));
  const passedCount = results.filter((r) => r.passed).length;

  return (
    <div className="flex flex-1 flex-col overflow-hidden text-xs">
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5">
        <span className="text-[10.5px] font-medium text-[var(--text-secondary)]">
          Inline Assertions ({tests.length})
          {results.length > 0 && (
            <span
              className={`ml-2 font-mono ${
                passedCount === results.length ? 'text-[var(--state-ok)]' : 'text-[var(--state-err)]'
              }`}
            >
              {passedCount}/{results.length} passing
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={onRunTests}
          disabled={tests.length === 0}
          title="Run all test assertions for this tab (Ctrl+Shift+T)"
          className="inline-flex items-center gap-1 border border-emerald-700/60 bg-emerald-700 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-emerald-600 disabled:opacity-40"
        >
          <Play className="h-2.5 w-2.5" />
          Run Tests
        </button>
      </div>

      <div className="flex-1 overflow-auto p-2.5 space-y-2.5">
        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-6 gap-1.5 border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 p-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name (e.g. exit ok)"
            className="col-span-2 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          <input
            type="text"
            value={expOut}
            onChange={(e) => setExpOut(e.target.value)}
            placeholder="stdout (\n ok)"
            className="col-span-2 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          <input
            type="text"
            value={expExit}
            onChange={(e) => setExpExit(e.target.value)}
            placeholder="exit"
            className="border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Plus className="h-3 w-3" />
            Add
          </button>
          <input
            type="text"
            value={expReg}
            onChange={(e) => setExpReg(e.target.value)}
            placeholder="reg (opt, e.g. rdi)"
            className="col-span-3 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
          <input
            type="text"
            value={expRegVal}
            onChange={(e) => setExpRegVal(e.target.value)}
            placeholder="expected value (e.g. 8 or 0x8)"
            className="col-span-3 border border-[var(--border-hairline)] bg-[var(--bg-terminal)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
          />
        </form>

        {tests.length === 0 ? (
          <div className="px-1 text-[11px] text-[var(--text-muted)]">
            Add assertions for expected stdout, exit code, or final register value, then run them deterministically with <code className="font-mono">Ctrl+Shift+T</code>.
          </div>
        ) : (
          <div className="space-y-1.5">
            {tests.map((tc) => {
              const res = resultById.get(tc.id);
              return (
                <div
                  key={tc.id}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {res ? (
                        res.passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--state-ok)]" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--state-err)]" />
                        )
                      ) : null}
                      <span className="truncate font-semibold text-[var(--text-primary)]">{tc.name}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeTests(tests.filter((t) => t.id !== tc.id))}
                      className="text-[var(--text-muted)] hover:text-[var(--state-err)]"
                      title="Delete test"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-[var(--text-muted)]">
                    {tc.expectedExitCode !== null && tc.expectedExitCode !== undefined && (
                      <span>exit=={tc.expectedExitCode}</span>
                    )}
                    {tc.expectedStdout !== undefined && (
                      <span>stdout=={JSON.stringify(tc.expectedStdout)}</span>
                    )}
                    {tc.expectedReg && (
                      <span>
                        {tc.expectedReg.reg}=={tc.expectedReg.value}
                      </span>
                    )}
                  </div>
                  {res && !res.passed && (
                    <div className="mt-1 space-y-0.5 text-[10px] text-[var(--state-err)]">
                      {res.details.map((d, i) => (
                        <div key={i}>{d}</div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
