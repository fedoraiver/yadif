import assert from 'node:assert/strict';
import test from 'node:test';
import { formatLogEntry } from '../src/logging/formatLogEntry';
import type { LogEntry } from '../src/logging/logger';

const sha = 'a'.repeat(40);
const entry = (event: string, data?: unknown, level: LogEntry['level'] = 'info'): LogEntry => ({
  timestamp: '2026-11-12T00:00:00.000Z', level, event, data,
});

test('formats comparisons as a timed summary, complete endpoints and file rows', () => {
  assert.deepEqual(formatLogEntry(entry('comparison.completed', {
    root: 'C:\\repo', base: { kind: 'revision', label: 'main', ref: 'main', sha },
    target: { kind: 'workingTree', label: 'Working Tree' }, count: 6, durationMs: 42,
    changes: [
      { status: 'M', path: 'src/main.ts' }, { status: 'A', path: 'src/new.ts' },
      { status: 'D', path: 'src/deleted.ts' }, { status: 'R', oldPath: 'src/old.ts', path: 'src/renamed.ts', score: 100 },
      { status: 'C', oldPath: 'src/source.ts', path: 'src/copy.ts', score: 75 }, { status: 'U', path: 'src/loose.ts' },
    ],
  })), [
    '[Comparison] C:\\repo | main -> Working Tree | 6 changed files [42ms]',
    `  Base: main (${sha})`, '  Target: Working Tree',
    '  M src/main.ts', '  A src/new.ts', '  D src/deleted.ts',
    '  R src/old.ts -> src/renamed.ts (100%)', '  C src/source.ts -> src/copy.ts (75%)', '  U src/loose.ts',
  ]);
});

test('keeps zero duration, omits absent duration and formats empty comparisons', () => {
  const data = { root: '/repo', base: { label: sha, sha }, target: { label: 'Index', kind: 'index' }, count: 0, changes: [] };
  assert.deepEqual(formatLogEntry(entry('comparison.completed', { ...data, durationMs: 0 })), [
    `[Comparison] /repo | ${sha} -> Index | 0 changed files [0ms]`, `  Base: ${sha}`, '  Target: Index',
  ]);
  assert.equal(formatLogEntry(entry('comparison.completed', data))[0], `[Comparison] /repo | ${sha} -> Index | 0 changed files`);
});

test('formats Git commands with quoted arguments and duration at the end', () => {
  assert.deepEqual(formatLogEntry(entry('git.completed', {
    root: 'C:\\repo', queryId: 7, args: ['show', 'main:a b"c.txt', ''], exitCode: 0, bytes: 123, durationMs: 12,
  }, 'debug')), [
    '> git show "main:a b\\"c.txt" "" [12ms]', '  Repository: C:\\repo', '  Query: 7; exit code: 0; output: 123 bytes',
  ]);
});

test('escapes control characters and keeps Unicode, quotes and spaces in paths readable', () => {
  const name = '\u4e2d\u6587 space "name"\t\r\n\u001b[error]\u007f\u0085\u2028\u2029.txt';
  const lines = formatLogEntry(entry('comparison.completed', {
    root: '/repo', base: { label: 'HEAD' }, target: { label: 'Index' }, count: 1,
    changes: [{ status: 'M', path: name }],
  }));
  assert.equal(lines[3], '  M \u4e2d\u6587 space "name"\\t\\r\\n\\u001b[error]\\u007f\\u0085\\u2028\\u2029.txt');
  assert.ok(lines.every(line => !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(line)));
});

test('formats warnings and errors without duplicate time or level fields', () => {
  const lines = formatLogEntry(entry('comparison.failed', {
    root: '/repo', message: 'Commit was not found\nSelect again', stack: 'Error: Commit was not found\n    at resolve (/repo/file.ts:1)', durationMs: 8,
  }, 'error'));
  assert.deepEqual(lines, [
    '[Comparison] /repo | Comparison failed: Commit was not found\\nSelect again [8ms]',
    '  Error: Commit was not found', '      at resolve (/repo/file.ts:1)',
  ]);
  assert.deepEqual(formatLogEntry(entry('watch.error', { root: '/repo', message: 'Access denied' }, 'warn')), [
    '[Watch] /repo | Repository watch failed: Access denied',
  ]);
  assert.ok(lines.every(line => !line.includes('2026-11-12') && !line.includes('timestamp') && !line.includes('[error]') && !line.includes('durationMs')));
});

test('does not dump virtual URI JSON into native diff messages', () => {
  assert.deepEqual(formatLogEntry(entry('diff.open', {
    root: '/repo', change: { status: 'R', oldPath: 'old name.ts', path: 'new name.ts' },
    left: 'yadif:/old?{"timestamp":"secret","root":"/repo"}', right: 'yadif:/new?{"level":"info"}',
  })), ['[Diff] /repo | Opening new name.ts', '  R old name.ts -> new name.ts']);
});

test('fallback events render readable fields and omit metadata from the body', () => {
  assert.deepEqual(formatLogEntry(entry('test.event', {
    count: 1, nested: { path: 'src/file.ts' }, timestamp: 'duplicate', level: 'debug', durationMs: 3,
  })), ['[Test] Event [3ms]', '  count: 1', '  nested.path: src/file.ts']);
});

test('SCM and Graph logs retain readable repository, endpoint and file details', () => {
  assert.deepEqual(formatLogEntry(entry('scm.registered', { root: '/repo', label: 'Yadif' })), [
    '[SCM] /repo | Registered Yadif; commit input hidden',
  ]);
  assert.deepEqual(formatLogEntry(entry('scm.updated', {
    root: '/repo', base: { label: 'main', sha }, target: { label: 'Working Tree' },
    changes: [{ status: 'R', oldPath: 'old.ts', path: 'new.ts' }], filter: 'new',
  })), [
    '[SCM] /repo | 1 visible files; filter: "new"', `  Base: main (${sha})`,
    '  Target: Working Tree', '  R old.ts -> new.ts',
  ]);
  assert.deepEqual(formatLogEntry(entry('graph.endpoint.selected', {
    root: '/repo', side: 'base', endpoint: { label: 'feature', sha },
  })), [`[Graph] /repo | Set base: feature (${sha})`]);
});

test('Graph history diagnostics retain the original Git reference and returned item count', () => {
  assert.deepEqual(formatLogEntry(entry('graph.history.ready', {
    root: '/repo', parentRef: { id: 'refs/heads/main', name: 'main', revision: sha },
  })), ['[Graph] /repo | Connected to the original Git history', `  Current: main (${sha})`]);
  assert.deepEqual(formatLogEntry(entry('graph.history.loaded', {
    root: '/repo', count: 2, refs: [sha], durationMs: 0,
  }, 'debug')), ['[Graph] /repo | Read 2 history items [0ms]', `  Reference: ${sha}`]);
  assert.deepEqual(formatLogEntry(entry('graph.history.failed', { root: '/repo', message: 'Git query failed' }, 'error')),
    ['[Graph] /repo | History query failed: Git query failed']);
});

test('formats repository, state, command, content, activation and validation events', () => {
  assert.deepEqual(formatLogEntry(entry('repository.discovery.completed', { roots: ['/one', '/two'], errors: [] })), [
    '[Repository] Discovered 2 repositories', '  Repository: /one', '  Repository: /two',
  ]);
  assert.deepEqual(formatLogEntry(entry('content.read.completed', { root: '/repo', path: 'file.ts', endpoint: { label: 'Working Tree' }, bytes: 128 })), [
    '[Content] /repo | Read file.ts from Working Tree (128 bytes)',
  ]);
  assert.deepEqual(formatLogEntry(entry('state.saved', { roots: ['/repo'] })), ['[State] Saved comparisons', '  Repository: /repo']);
  assert.deepEqual(formatLogEntry(entry('command.completed', { command: 'yadif.refresh' })), ['[Command] Completed yadif.refresh']);
  assert.deepEqual(formatLogEntry(entry('extension.activated', { outputChannel: 'yadif', repositories: ['/repo'] })), [
    '[Extension] Activated yadif; Output channel: yadif', '  Repository: /repo',
  ]);
  assert.deepEqual(formatLogEntry(entry('validation.completed', { checks: 12, passed: true })), ['[Validation] Passed 12 checks']);
});
