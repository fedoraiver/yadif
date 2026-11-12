import assert from 'node:assert/strict';
import { formatLogEntry } from '../src/logging/formatLogEntry';
import type { LogEntry, LogLevel } from '../src/logging/logger';

export interface NativeLogLine {
  level: LogLevel;
  body: string;
}

export interface LogValidationResult {
  events: number;
  lines: number;
  comparisons: number;
}

export function parseNativeLog(contents: string): NativeLogLine[] {
  const lines = contents.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.at(-1) === '') { lines.pop(); }
  return lines.map((line, index) => {
    const match = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} \[(trace|debug|info|warning|warn|error)\] (.*)$/.exec(line);
    assert.ok(match, `Native log line ${index + 1} has no valid VS Code timestamp and level prefix.`);
    return { level: match[1] === 'warning' ? 'warn' : match[1] as LogLevel, body: match[2] };
  });
}

export function validateNativeLog(contents: string, expected: readonly LogEntry[]): LogValidationResult {
  const actualLines = parseNativeLog(contents);
  const expectedLines = expected.flatMap(entry => formatLogEntry(entry).map(body => ({ level: entry.level, body })));
  assert.equal(actualLines.length, expectedLines.length, 'The native log has missing or extra lines.');
  for (const [index, expectedLine] of expectedLines.entries()) {
    assert.equal(actualLines[index].level, expectedLine.level, `Native log line ${index + 1} has the wrong level.`);
    assert.equal(actualLines[index].body, expectedLine.body, `Native log line ${index + 1} has different content or is out of order.`);
  }
  return { events: expected.length, lines: actualLines.length,
    comparisons: expected.filter(entry => entry.event === 'comparison.completed').length };
}
