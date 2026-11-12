import assert from 'node:assert/strict';
import test from 'node:test';
import * as path from 'node:path';
import { FileChange, head, RepositoryComparison, workingTree } from '../src/comparison/types';
import { scmProviderLabels, scmResourceModels } from '../src/scm/scmModel';

function repository(changes: FileChange[] = []): RepositoryComparison {
  return {
    root: path.resolve('repo'), name: 'repo', loading: false,
    selection: { base: head(), target: workingTree() },
    result: { base: { kind: 'revision', ref: 'HEAD', label: 'HEAD', sha: 'a'.repeat(40) }, target: { kind: 'workingTree', label: 'Working Tree' }, changes },
  };
}

test('SCM maps every file status without changing the comparison', () => {
  const changes: FileChange[] = [
    { status: 'M', path: 'src/modified.ts' }, { status: 'A', path: 'added.ts' },
    { status: 'D', path: 'deleted.ts' }, { status: 'R', path: 'new.ts', oldPath: 'old.ts', score: 100 },
    { status: 'C', path: 'copy.ts', oldPath: 'source.ts', score: 80 }, { status: 'U', path: 'untracked.ts' },
    { status: 'T', path: 'type.ts' }, { status: 'X', path: 'conflict.ts' },
  ];
  const repo = repository(changes);
  const resources = scmResourceModels(repo, '');
  assert.deepEqual(resources.map(resource => resource.badge), ['M', 'A', 'D', 'R', 'C', 'U', 'T', '!']);
  assert.deepEqual(resources.map(resource => resource.statusIcon), [
    'status-modified.svg', 'status-added.svg', 'status-deleted.svg', 'status-renamed.svg', 'status-copied.svg',
    'status-untracked.svg', 'status-type-changed.svg', 'status-conflict.svg',
  ]);
  assert.equal(resources[4].color, 'gitDecoration.renamedResourceForeground');
  assert.deepEqual(resources.map(resource => resource.strikeThrough), [false, false, true, false, false, false, false, false]);
  assert.equal(resources[0].absolutePath, path.join(repo.root, 'src', 'modified.ts'));
  assert.equal(resources[3].tooltip, 'Renamed (R)\nnew.ts\nFrom: old.ts\nSimilarity: 100%');
  assert.equal(resources[4].tooltip, 'Copied (C)\ncopy.ts\nFrom: source.ts\nSimilarity: 80%');
  assert.equal(resources[7].color, 'gitDecoration.conflictingResourceForeground');
  assert.ok(resources.every((resource, index) => resource.change === changes[index]));
  assert.equal(repo.result!.changes.length, 8);
});

test('SCM filtering preserves renamed paths and special path identity', () => {
  const change: FileChange = { status: 'R', path: 'nested/中文 new\tfile.ts', oldPath: 'old\nfile.ts' };
  const repo = repository([change, { status: 'M', path: 'unchanged.ts' }]);
  const resources = scmResourceModels(repo, 'old r');
  assert.equal(resources.length, 1);
  assert.equal(resources[0].change, change);
  assert.equal(resources[0].absolutePath, path.join(repo.root, 'nested', '中文 new\tfile.ts'));
  assert.equal(resources[0].tooltip, 'Renamed (R)\nnested/中文 new\\tfile.ts\nFrom: old\\nfile.ts');
  assert.deepEqual(scmResourceModels(repo, 'missing'), []);
});

test('SCM labels distinguish multiple repositories and duplicate names', () => {
  const first = repository();
  const second = { ...first, root: path.resolve('other'), name: 'other' };
  assert.deepEqual([...scmProviderLabels([first])], [[first.root, 'Yadif Tool']]);
  assert.deepEqual([...scmProviderLabels([first, second]).values()], ['Yadif Tool · repo', 'Yadif Tool · other']);
  second.name = first.name;
  assert.deepEqual([...scmProviderLabels([first, second]).values()], [
    `Yadif Tool · repo (${first.root})`, `Yadif Tool · repo (${second.root})`,
  ]);
  assert.equal(scmProviderLabels([]).size, 0);
});

test('SCM has no resources before a result or after a comparison is cleared', () => {
  const repo = repository([{ status: 'M', path: 'file.ts' }]);
  repo.result = undefined;
  repo.loading = true;
  assert.deepEqual(scmResourceModels(repo, ''), []);
  repo.loading = false;
  repo.selection = undefined;
  assert.deepEqual(scmResourceModels(repo, ''), []);
});
