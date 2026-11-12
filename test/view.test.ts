import assert from 'node:assert/strict';
import test from 'node:test';
import { FileChange } from '../src/comparison/types';
import { buildFileNodes, filterChanges } from '../src/views/comparisonTreeModel';

const changes: FileChange[] = [
  { status: 'R', oldPath: 'old name.ts', path: 'src/new name.ts', score: 100 },
  { status: 'M', path: 'README.md' },
  { status: 'U', path: 'src/components/\u4e2d\u6587.ts' },
  { status: 'D', path: 'src/deleted.ts' },
];

test('tree groups only immediate descendants and puts folders before files', () => {
  assert.deepEqual(buildFileNodes('/repo', changes, 'tree'), [
    { kind: 'folder', root: '/repo', path: 'src' },
    { kind: 'file', root: '/repo', change: changes[1] },
  ]);
  const children = buildFileNodes('/repo', changes, 'tree', 'src');
  assert.equal(children[0]?.kind, 'folder');
  assert.deepEqual(children[0], { kind: 'folder', root: '/repo', path: 'src/components' });
  assert.deepEqual(children.slice(1).map(node => node.kind === 'file' && node.change.path), ['src/deleted.ts', 'src/new name.ts']);
  assert.deepEqual(buildFileNodes('/repo', changes, 'tree', 'missing'), []);
});

test('list contains every change with repository identity intact', () => {
  const result = buildFileNodes('/other-repo', changes, 'list');
  assert.equal(result.length, changes.length);
  assert.ok(result.every(node => node.kind === 'file' && node.root === '/other-repo'));
  assert.equal(result[0]?.kind === 'file' && result[0].change.path, 'README.md');
});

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
