import assert from 'node:assert/strict';
import test from 'node:test';
import { diffSides } from '../src/comparison/diffSides';
import type { ChangeStatus } from '../src/comparison/types';

test('added and untracked files use an empty base', () => {
  for (const status of ['A', 'U'] as const) {
    assert.deepEqual(diffSides({ status, path: 'src/new.ts' }), {
      base: { path: 'src/new.ts', empty: true },
      target: { path: 'src/new.ts', empty: false },
    });
  }
});

test('deleted files use the original path and an empty target', () => {
  assert.deepEqual(diffSides({ status: 'D', path: 'src/removed.ts' }), {
    base: { path: 'src/removed.ts', empty: false },
    target: { path: 'src/removed.ts', empty: true },
  });
});

test('renames and copies read the old base path and new target path', () => {
  for (const status of ['R', 'C'] as const) {
    assert.deepEqual(diffSides({ status, oldPath: 'old name.ts', path: 'src/new name.ts', score: 97 }), {
      base: { path: 'old name.ts', empty: false },
      target: { path: 'src/new name.ts', empty: false },
    });
  }
});

test('modified, type-changed and unmerged files use the same nonempty path on both sides', () => {
  for (const status of ['M', 'T', 'X'] as const) {
    assert.deepEqual(diffSides({ status, path: 'src/file.ts' }), {
      base: { path: 'src/file.ts', empty: false },
      target: { path: 'src/file.ts', empty: false },
    });
  }
});

test('all statuses preserve Unicode and special paths without normalization', () => {
  const specialPath = '\u76ee\u5f55/a b[1]#?%\t\n$().txt';
  const previousPath = '\u65e7\u76ee\u5f55/\u65e7 \u6587\u4ef6[2]#?%.txt';
  const statuses: ChangeStatus[] = ['M', 'A', 'D', 'R', 'C', 'U', 'T', 'X'];
  for (const status of statuses) {
    const change = { status, path: specialPath, oldPath: previousPath };
    const snapshot = { ...change };
    const sides = diffSides(change);
    assert.equal(sides.base.path, status === 'R' || status === 'C' ? previousPath : specialPath);
    assert.equal(sides.target.path, specialPath);
    assert.deepEqual(change, snapshot);
  }
});

test('a rename or copy without an old path falls back to its current path', () => {
  for (const status of ['R', 'C'] as const) {
    assert.deepEqual(diffSides({ status, path: 'file.txt' }), {
      base: { path: 'file.txt', empty: false },
      target: { path: 'file.txt', empty: false },
    });
  }
});
