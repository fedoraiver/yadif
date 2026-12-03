import assert from 'node:assert/strict';
import * as path from 'node:path';
import test from 'node:test';
import { gitParentKey, resolveGitParents } from '../src/scm/gitParentResolver';

const local = (fsPath: string) => ({ scheme: 'file', fsPath });
const identity = async (root: string) => root;

function parent(root: string, id = 'git') {
  return { id, label: 'Git', rootUri: local(root), createResourceGroup() {}, dispose() {} };
}

test('resolves only matching local Git parents for independently opened repositories', async () => {
  const first = parent(path.resolve('first'));
  const second = parent(path.resolve('second'));
  const result = await resolveGitParents({ model: { repositories: [
    { root: first.rootUri.fsPath, sourceControl: first }, { root: second.rootUri.fsPath, sourceControl: second },
  ] } }, [first, second], identity);
  assert.equal(result.error, undefined);
  assert.equal(result.parents.get(gitParentKey(first.rootUri.fsPath)), first);
  assert.equal(result.parents.get(gitParentKey(second.rootUri.fsPath)), second);
});

test('canonical aliases and Windows path casing associate with the same real repository', async () => {
  const control = parent('C:\\REAL\\repo');
  const aliases = new Map([['C:\\link', 'C:\\real\\repo'], ['C:\\REAL\\repo', 'c:\\real\\repo']]);
  const result = await resolveGitParents({ model: { repositories: [{ root: 'C:\\link', sourceControl: control }] } },
    [{ rootUri: local('C:\\link') }], async root => aliases.get(root) ?? root, 'win32');
  assert.equal(result.error, undefined);
  assert.equal(result.parents.get(gitParentKey('C:\\real\\repo', 'win32')), control);
});

test('resolves the native SourceControl from the built-in Git wrapper', async () => {
  const root = path.resolve('repo');
  const control = parent(root);
  const wrapper = { sourceControl: control };
  const result = await resolveGitParents({ model: { repositories: [{ root, sourceControl: wrapper }] } },
    [control], identity);
  assert.equal(result.error, undefined);
  assert.equal(result.parents.get(gitParentKey(root)), control);
});

test('missing or incompatible Git internals fail explicitly instead of accepting a standalone parent', async () => {
  for (const extension of [undefined, {}, { model: null }, { model: {} }, { model: { repositories: {} } }]) {
    const result = await resolveGitParents(extension, [], identity);
    assert.match(result.error ?? '', /internal Git interface could not be validated/);
    assert.equal(result.parents.size, 0);
  }
  const pending = await resolveGitParents({ model: undefined }, [], identity);
  assert.equal(pending.error, undefined);
  assert.equal(pending.parents.size, 0);
});

test('rejects other providers, remote roots, incomplete controls, and mismatched repository identities', async () => {
  const root = path.resolve('repo');
  const controls = [parent(root, 'yadif'), { ...parent(root), rootUri: { scheme: 'vscode-remote', fsPath: root } },
    { ...parent(root), createResourceGroup: undefined }, parent(path.resolve('other')),
    { sourceControl: parent(path.resolve('other')) }];
  for (const control of controls) {
    const result = await resolveGitParents({ model: { repositories: [{ root, sourceControl: control }] } },
      [{ rootUri: local(root) }], identity);
    assert.equal(result.parents.size, 0);
    assert.match(result.error ?? '', /cannot associate/);
  }
});

test('closed public repositories have no parent and a reopened repository gets its new control', async () => {
  const root = path.resolve('repo');
  const oldControl = parent(root);
  const extension = { model: { repositories: [{ root, sourceControl: oldControl }] } };
  const closed = await resolveGitParents(extension, [], identity);
  assert.equal(closed.parents.size, 0);
  assert.equal(closed.error, undefined);
  const reopenedControl = parent(root);
  extension.model.repositories = [{ root, sourceControl: reopenedControl }];
  const reopened = await resolveGitParents(extension, [{ rootUri: local(root) }], identity);
  assert.equal(reopened.parents.get(gitParentKey(root)), reopenedControl);
});

test('ambiguous controls and failing internal getters cannot produce a parent association', async () => {
  const root = path.resolve('repo');
  const ambiguous = await resolveGitParents({ model: { repositories: [
    { root, sourceControl: parent(root) }, { root, sourceControl: parent(root) }, { root, sourceControl: parent(root) },
  ] } }, [{ rootUri: local(root) }], identity);
  assert.equal(ambiguous.parents.size, 0);
  assert.ok(ambiguous.error);
  const getter = await resolveGitParents({ get model(): unknown { throw new Error('Unavailable'); } }, [], identity);
  assert.equal(getter.parents.size, 0);
  assert.ok(getter.error);
});

test('an unreadable repository cannot remove another repository parent', async () => {
  const root = path.resolve('good');
  const missing = path.resolve('missing');
  const control = parent(root);
  const result = await resolveGitParents({ model: { repositories: [
    { root, sourceControl: control }, { root: missing, sourceControl: parent(missing) },
  ] } }, [control, parent(missing)], async value => {
    if (value === missing) { throw new Error('Repository was removed'); }
    return value;
  });
  assert.equal(result.parents.get(gitParentKey(root)), control);
  assert.equal(result.parents.size, 1);
  assert.ok(result.error);
});

test('association reads frozen Git objects without mutating their controls or repositories', async () => {
  const root = path.resolve('repo');
  const control = Object.freeze(parent(root));
  const repository = Object.freeze({ root, sourceControl: control });
  const extension = Object.freeze({ model: Object.freeze({ repositories: Object.freeze([repository]) }) });
  const result = await resolveGitParents(extension, [control], identity);
  assert.equal(result.parents.get(gitParentKey(root)), control);
  assert.equal(result.error, undefined);
});
