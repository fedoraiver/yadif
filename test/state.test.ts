import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultTarget, initialSelection, isEndpoint, isSelection, selectEndpoint, swapSelection } from '../src/comparison/comparisonState';
import { ComparisonSelection, Endpoint, head, index, workingTree } from '../src/comparison/types';

const commit: Endpoint = { kind: 'revision', ref: 'abc123', label: 'abc123 · initial commit' };

test('new repositories use HEAD to Working Tree and valid saved endpoints take precedence', () => {
  const expected = { base: head(), target: workingTree() };
  for (const saved of [undefined, null, {}, { base: commit }]) {
    assert.deepEqual(initialSelection(saved, true), expected);
  }
  const saved = { base: workingTree(), target: commit };
  assert.deepEqual(initialSelection(saved, true), saved);
  assert.deepEqual(initialSelection(saved, false), expected);
});

test('persisted endpoint validation accepts supported states and rejects corrupt records', () => {
  for (const endpoint of [commit, head(), index(), workingTree()]) {
    assert.equal(isEndpoint(JSON.parse(JSON.stringify(endpoint))), true);
  }
  for (const invalid of [null, undefined, false, 'HEAD', [], {},
    { kind: 'revision', label: 'HEAD' },
    { kind: 'revision', label: 'empty', ref: '' },
    { kind: 'revision', label: 'number', ref: 123 },
    { kind: 'workingTree' },
    { kind: 'index', label: 123 },
    { kind: 'unknown', label: 'unknown' }]) {
    assert.equal(isEndpoint(invalid), false, JSON.stringify(invalid));
  }
});

test('persisted comparison requires two valid endpoints', () => {
  assert.equal(isSelection({ base: commit, target: workingTree() }), true);
  for (const invalid of [null, undefined, [], {}, { base: commit }, { target: workingTree() },
    { base: { kind: 'revision', ref: '' }, target: workingTree() },
    { base: commit, target: { kind: 'future', label: 'future' } }]) {
    assert.equal(isSelection(invalid), false, JSON.stringify(invalid));
  }
});

test('initial base selection uses configured target and initial target selection uses HEAD', () => {
  assert.deepEqual(defaultTarget('HEAD'), head());
  assert.deepEqual(defaultTarget('index'), index());
  assert.deepEqual(defaultTarget('workingTree'), workingTree());
  assert.deepEqual(defaultTarget('unknown'), workingTree());
  assert.deepEqual(selectEndpoint(undefined, 'base', commit, index()), { base: commit, target: index() });
  assert.deepEqual(selectEndpoint(undefined, 'target', commit, workingTree()), { base: head(), target: commit });
});

test('changing an endpoint preserves the other side and does not mutate the previous selection', () => {
  const original: ComparisonSelection = { base: head(), target: workingTree() };
  const snapshot = JSON.parse(JSON.stringify(original));
  const changed = selectEndpoint(original, 'base', commit, index());
  assert.deepEqual(changed, { base: commit, target: workingTree() });
  assert.deepEqual(original, snapshot);
  assert.notEqual(changed, original);
  assert.deepEqual(selectEndpoint(changed, 'target', index(), workingTree()), { base: commit, target: index() });
});

test('swapping supports live endpoints in either direction and is reversible', () => {
  for (const target of [head(), index(), workingTree()]) {
    const original: ComparisonSelection = { base: commit, target };
    const swapped = swapSelection(original);
    assert.deepEqual(swapped, { base: target, target: commit });
    assert.deepEqual(swapSelection(swapped), original);
    assert.notEqual(swapped, original);
  }
});
