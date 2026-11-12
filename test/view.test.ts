import assert from 'node:assert/strict';
import test from 'node:test';
import { FileChange } from '../src/comparison/types';
import { filterChanges } from '../src/scm/changeFilter';

const changes: FileChange[] = [
  { status: 'R', oldPath: 'old name.ts', path: 'src/new name.ts', score: 100 },
  { status: 'M', path: 'README.md' },
  { status: 'U', path: 'src/components/\u4e2d\u6587.ts' },
  { status: 'D', path: 'src/deleted.ts' },
];

test('filter finds renamed source paths, Unicode, statuses and multiple terms', () => {
  assert.deepEqual(filterChanges(changes, 'OLD NAME'), [changes[0]]);
  assert.deepEqual(filterChanges(changes, '\u4e2d\u6587'), [changes[2]]);
  assert.deepEqual(filterChanges(changes, 'untracked'), [changes[2]]);
  assert.deepEqual(filterChanges(changes, 'M'), [changes[1]]);
  assert.deepEqual(filterChanges(changes, 'deleted src'), [changes[3]]);
  assert.deepEqual(filterChanges(changes, 'no-such-file'), []);
  assert.deepEqual(filterChanges(changes, '  '), changes);
  assert.equal(changes.length, 4);
});
