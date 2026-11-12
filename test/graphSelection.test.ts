import assert from 'node:assert/strict';
import test from 'node:test';
import { graphCommitArgument, graphRepositoryRoot } from '../src/comparison/graphSelection';

const sha = 'a'.repeat(40);
const provider = { id: 'git', rootUri: { scheme: 'file', fsPath: '/workspace/demo' } };

test('Graph accepts one full commit SHA from a local Git provider', () => {
  assert.deepEqual(graphCommitArgument(provider, { id: sha, subject: 'Update comparison' }), {
    root: '/workspace/demo', endpoint: { kind: 'revision', ref: sha, label: 'aaaaaaaa Update comparison' },
  });
  const sha256 = 'B'.repeat(64);
  assert.deepEqual(graphCommitArgument(provider, { id: sha256 }).endpoint,
    { kind: 'revision', ref: sha256.toLowerCase(), label: 'bbbbbbbb' });
});

test('Graph rejects multi-selection and malformed or virtual nodes', () => {
  assert.throws(() => graphCommitArgument(provider, [{ id: sha }]), /single Git commit/);
  assert.throws(() => graphCommitArgument(provider, { id: sha }, [{ id: 'b'.repeat(40) }]), /single Git commit/);
  for (const item of [null, undefined, {}, { id: 123 }, { id: 'HEAD' }, { id: 'abcdef0' },
    { id: 'scm/incoming' }, { id: 'scm/outgoing' }, { id: '0'.repeat(41) }, { id: `${sha}\n` }]) {
    assert.throws(() => graphCommitArgument(provider, item), /real Git commit/);
  }
});

test('Graph rejects non-Git providers and non-local repository contexts', () => {
  for (const input of [null, undefined, {}, { id: 'yadif', rootUri: provider.rootUri },
    { id: 'git' }, { id: 'git', rootUri: { scheme: 'vscode-remote', fsPath: '/demo' } },
    { id: 'git', rootUri: { scheme: 'file', fsPath: '' } }]) {
    assert.throws(() => graphCommitArgument(input, { id: sha }), /local Git repository/);
  }
});

test('Graph routes to the exact repository rather than a matching basename or parent', () => {
  const roots = ['/work/first/demo', '/work/second/demo'];
  assert.equal(graphRepositoryRoot('/work/second/demo', roots, 'linux'), roots[1]);
  assert.equal(graphRepositoryRoot('/work/first/demo/nested', roots, 'linux'), undefined);
  assert.equal(graphRepositoryRoot('/work/demo', roots, 'linux'), undefined);
  const windows = ['C:\\work\\first\\demo', 'D:\\work\\demo'];
  assert.equal(graphRepositoryRoot('d:/WORK/demo', windows, 'win32'), windows[1]);
  assert.equal(graphRepositoryRoot('C:\\work\\first\\demo', windows, 'win32'), windows[0]);
});
