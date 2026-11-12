import assert from 'node:assert/strict';
import test from 'node:test';
import type { LogEntry } from '../src/logging/logger';
import { parseNativeLog, validateNativeLog } from './logValidation';

const comparison: LogEntry = {
  timestamp: '2026-11-12T03:00:00.000Z', level: 'info', event: 'comparison.completed',
  data: {
    root: 'C:\\repo',
    base: { kind: 'revision', ref: 'main', label: 'main', sha: 'a'.repeat(40) },
    target: { kind: 'workingTree', label: 'Working Tree' },
    count: 3,
    changes: [
      { status: 'M', path: 'src/main.ts' },
      { status: 'A', path: 'src/new.ts' },
      { status: 'R', oldPath: 'src/old.ts', path: 'src/renamed.ts', score: 100 },
    ],
    durationMs: 42,
  },
};

const comparisonBody = [
  '[Comparison] C:\\repo | main -> Working Tree | 3 changed files [42ms]',
  '  Base: main (aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)',
  '  Target: Working Tree',
  '  M src/main.ts',
  '  A src/new.ts',
  '  R src/old.ts -> src/renamed.ts (100%)',
];

function nativeLog(body: readonly string[], level = 'info'): string {
  return body.map(line => `2026-11-12 11:00:00.000 [${level}] ${line}`).join('\n') + '\n';
}

test('validates fixed readable comparison lines against the complete structured event', () => {
  assert.deepEqual(validateNativeLog(nativeLog(comparisonBody), [comparison]), { events: 1, lines: 6, comparisons: 1 });
});

test('strips only native prefixes and preserves message brackets and indentation', () => {
  assert.deepEqual(parseNativeLog('\uFEFF2026-11-12 11:00:00.000 [warning] [Watch] Missing folder [0ms]\r\n' +
    '2026-11-12 11:00:00.000 [warn]   [detail] C:\\repo\r\n'), [
    { level: 'warn', body: '[Watch] Missing folder [0ms]' },
    { level: 'warn', body: '  [detail] C:\\repo' },
  ]);
});

test('rejects missing lines and extra repeated lines', () => {
  assert.throws(() => validateNativeLog(nativeLog(comparisonBody.slice(0, -1)), [comparison]), /missing or extra lines/);
  assert.throws(() => validateNativeLog(nativeLog([...comparisonBody, comparisonBody[5]]), [comparison]), /missing or extra lines/);
});

test('rejects reordered file details even when their set is unchanged', () => {
  const reordered = [...comparisonBody];
  [reordered[3], reordered[4]] = [reordered[4], reordered[3]];
  assert.throws(() => validateNativeLog(nativeLog(reordered), [comparison]), /different content or is out of order/);
});

test('requires the exact number and order of repeated comparison blocks', () => {
  assert.deepEqual(validateNativeLog(nativeLog([...comparisonBody, ...comparisonBody]), [comparison, comparison]),
    { events: 2, lines: 12, comparisons: 2 });
  assert.throws(() => validateNativeLog(nativeLog(comparisonBody), [comparison, comparison]), /missing or extra lines/);
});

test('rejects altered endpoints, counts, statuses, paths, rename sources, scores and duration', () => {
  for (const [before, after] of [
    ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],
    ['3 changed files', '2 changed files'],
    ['  M src/main.ts', '  D src/main.ts'],
    ['src/new.ts', 'src/wrong.ts'],
    ['src/old.ts', 'src/wrong-old.ts'],
    ['(100%)', '(75%)'],
    ['[42ms]', '[43ms]'],
  ]) {
    const altered = comparisonBody.map(line => line.replace(before, after));
    assert.throws(() => validateNativeLog(nativeLog(altered), [comparison]), /different content or is out of order/);
  }
});

test('rejects incorrect levels and unprefixed or malformed native log lines', () => {
  assert.throws(() => validateNativeLog(nativeLog(comparisonBody, 'debug'), [comparison]), /wrong level/);
  assert.throws(() => parseNativeLog('[Comparison] C:\\repo [42ms]\n'), /no valid VS Code timestamp and level prefix/);
  assert.throws(() => parseNativeLog('2026-11-12 11:00:00.000 [info] first\n\n'), /no valid VS Code timestamp and level prefix/);
});
