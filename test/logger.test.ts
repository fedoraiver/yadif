import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import type { LogLevel } from '../src/logging/logger';
import type { OutputLogger } from '../src/logging/outputLogger';

function harness() {
  const creation: { name: string; log: boolean }[] = [];
  const messages: { level: LogLevel; text: string }[] = [];
  const shows: boolean[] = [];
  let disposed = 0;
  const channel = {
    name: 'yadif',
    show: (preserveFocus: boolean) => { shows.push(preserveFocus); },
    dispose: () => { ++disposed; },
    ...Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error'].map(level => [
      level, (message: string) => { messages.push({ level: level as LogLevel, text: message }); },
    ])),
  };
  const exports = {} as { OutputLogger: typeof OutputLogger };
  const file = path.join(__dirname, '../src/logging/outputLogger.js');
  runInNewContext(readFileSync(file, 'utf8'), {
    exports,
    require(id: string): unknown {
      if (id === 'vscode') {
        return { window: { createOutputChannel(name: string, options: { log: boolean }) {
          creation.push({ name, log: options.log });
          return channel;
        } } };
      }
      if (id === './formatLogEntry') { return require('../src/logging/formatLogEntry'); }
      throw new Error(`Unexpected logger dependency: ${id}`);
    },
  }, { filename: file });
  const logger = new exports.OutputLogger();
  return { logger, creation, messages, shows, get disposed() { return disposed; } };
}

test('creates the native yadif log channel and preserves focus when shown', () => {
  const h = harness();
  assert.deepEqual(h.creation, [{ name: 'yadif', log: true }]);
  assert.equal(h.logger.channel.name, 'yadif');
  h.logger.show();
  assert.deepEqual(h.shows, [true]);
});

test('writes readable lines at the original level and retains structured event data internally', () => {
  const h = harness();
  const details = {
    root: '/repository', count: 1, changes: [{ status: 'M', path: 'src/file.ts' }], durationMs: 42,
    base: { kind: 'revision', label: 'main', ref: 'main', sha: 'a'.repeat(40) },
    target: { kind: 'workingTree', label: 'Working Tree' },
  };
  h.logger.info('comparison.completed', details);
  h.logger.error('comparison.failed', { message: 'Commit was not found', stack: 'test stack' });
  assert.equal(h.messages[0].level, 'info');
  assert.match(h.messages[0].text, /\[42ms\]$/);
  assert.ok(h.messages.some(message => message.level === 'info' && message.text.includes('M src/file.ts')));
  assert.ok(h.messages.some(message => message.level === 'error' && message.text.includes('Commit was not found')));
  assert.ok(h.messages.every(message => !message.text.startsWith('{') && !message.text.includes('"timestamp"') && !message.text.includes('"level"')));
  assert.equal(h.logger.entries[0].event, 'comparison.completed');
  assert.deepEqual(h.logger.entries[0].data, details);
  assert.ok(Number.isFinite(Date.parse(h.logger.entries[0].timestamp)));
  assert.equal(h.logger.entries[1].level, 'error');
  assert.deepEqual(h.logger.entries[1].data, { message: 'Commit was not found', stack: 'test stack' });
});

test('retains only the latest one thousand entries without truncating native output', () => {
  const h = harness();
  let linesPerEvent = 0;
  for (let index = 0; index < 1005; ++index) {
    const before = h.messages.length;
    h.logger.debug('test.event', { index });
    const written = h.messages.length - before;
    if (index === 0) { linesPerEvent = written; }
    assert.equal(written, linesPerEvent);
  }
  const entries = h.logger.entries;
  assert.equal(entries.length, 1000);
  assert.equal((entries[0].data as { index: number }).index, 5);
  assert.equal((entries[999].data as { index: number }).index, 1004);
  assert.ok(linesPerEvent > 0);
  assert.equal(h.messages.length, 1005 * linesPerEvent);
  h.logger.info('test.next');
  assert.equal((entries[0].data as { index: number }).index, 5);
  assert.equal((h.logger.entries[0].data as { index: number }).index, 6);
});

test('disposes the output channel and ignores late log writes', () => {
  const h = harness();
  h.logger.dispose();
  h.logger.error('late.error', { message: 'Late completion' });
  assert.equal(h.disposed, 1);
  assert.equal(h.messages.length, 0);
  assert.equal(h.logger.entries.length, 0);
});
