import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { test, TestContext } from 'node:test';
import { Endpoint, head, index, workingTree } from '../src/comparison/types';
import { compare, contentSize, parseNameStatus, readContent } from '../src/git/diff';
import { discoverRepository } from '../src/git/repository';
import { listRevisions, resolveEndpoint } from '../src/git/revisions';
import { runGit } from '../src/utils/gitProcess';

const execute = promisify(execFile);
const revision = (ref: string): Endpoint => ({ kind: 'revision', ref, label: ref });
const options = { includeUntracked: true, detectRenames: true };

async function assertRepositoryRoot(folder: string, expectedRoot: string): Promise<void> {
  const actualRoot = await discoverRepository(folder);
  assert.ok(actualRoot, 'Expected the folder to belong to a Git repository.');
  assert.equal(await realpath(actualRoot), await realpath(expectedRoot));
}

async function fixture(t: TestContext) {
  const temporaryParent = await realpath(tmpdir());
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), 'yadif-git-test-'));
  const root = path.join(temporaryRoot, 'repository');
  await mkdir(root);
  t.after(async () => {
    const resolvedRoot = await realpath(temporaryRoot);
    if (path.dirname(resolvedRoot) !== temporaryParent || !path.basename(resolvedRoot).startsWith('yadif-git-test-')) {
      throw new Error('Refusing to remove an unexpected test directory.');
    }
    await rm(resolvedRoot, { recursive: true, force: true });
  });
  const git = async (...args: string[]) => (await execute('git', args, {
    cwd: root, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
  })).stdout.trim();
  const write = async (name: string, content: string | Buffer) => {
    const absolute = path.join(root, name);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
  };
  const commit = async (message: string) => {
    await git('add', '--all');
    await git('-c', 'core.hooksPath=', 'commit', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  await git('init', '--initial-branch=main');
  await git('config', 'user.name', 'yadif test');
  await git('config', 'user.email', 'test@example.invalid');
  await git('config', 'commit.gpgsign', 'false');
  await git('config', 'core.autocrlf', 'false');
  await write('modify.txt', 'base\n');
  await write('delete.txt', 'delete me\n');
  await write('old name.txt', 'rename me, keep all these words and lines\n');
  const base = await commit('first base message');
  return { root, temporaryRoot, git, write, commit, base };
}

test('parses NUL paths, copies, renames, conflicts, and type changes', () => {
  assert.deepEqual(parseNameStatus(Buffer.from('M\0\u4e2d\u6587\tline\n.txt\0R100\0old name\0new & name\0C75\0source\0copy\0U\0conflict\0T\0link\0')), [
    { status: 'M', path: '\u4e2d\u6587\tline\n.txt' },
    { status: 'R', path: 'new & name', oldPath: 'old name', score: 100 },
    { status: 'C', path: 'copy', oldPath: 'source', score: 75 },
    { status: 'X', path: 'conflict' },
    { status: 'T', path: 'link' },
  ]);
  assert.throws(() => parseNameStatus(Buffer.from('R100\0old\0')), /destination path/);
  assert.throws(() => parseNameStatus(Buffer.from('Q\0bad\0')), /parse/);
});

test('compares any commits with M/A/D/R and reads both renamed paths', async (t) => {
  const f = await fixture(t);
  await f.write('modify.txt', 'target\n');
  await f.write('added.txt', 'added\n');
  await rm(path.join(f.root, 'delete.txt'));
  await rename(path.join(f.root, 'old name.txt'), path.join(f.root, 'new name.txt'));
  const target = await f.commit('second target message');
  const result = await compare(f.root, { base: revision(f.base), target: revision(target) }, options);
  assert.deepEqual(result.changes.map((c) => [c.status, c.path]), [
    ['A', 'added.txt'], ['D', 'delete.txt'], ['M', 'modify.txt'], ['R', 'new name.txt'],
  ]);
  assert.equal(result.changes.find((c) => c.status === 'R')?.oldPath, 'old name.txt');
  assert.equal((await readContent(f.root, result.base, 'modify.txt', 1024)).toString(), 'base\n');
  assert.equal((await readContent(f.root, result.target, 'modify.txt', 1024)).toString(), 'target\n');
  assert.equal((await readContent(f.root, result.base, 'old name.txt', 1024)).toString(), (await readContent(f.root, result.target, 'new name.txt', 1024)).toString());
});

test('working tree includes staged, unstaged, untracked, and ignores excluded paths', async (t) => {
  const f = await fixture(t);
  await f.write('modify.txt', 'staged\n');
  await f.git('add', '--', 'modify.txt');
  await f.write('modify.txt', 'unstaged final\n');
  await f.write('\u4e2d\u6587 \u7a7a\u683c & $(echo nope).txt', 'special\n');
  await f.write('.gitignore', 'ignored/\n');
  await f.write('ignored/secret.txt', 'ignored\n');
  const result = await compare(f.root, { base: head(), target: workingTree() }, options);
  assert.equal(result.changes.find((c) => c.path === 'modify.txt')?.status, 'M');
  assert.equal(result.changes.find((c) => c.path === '\u4e2d\u6587 \u7a7a\u683c & $(echo nope).txt')?.status, 'U');
  assert.ok(!result.changes.some((c) => c.path.startsWith('ignored/')));
  assert.equal((await readContent(f.root, result.target, 'modify.txt', 1024)).toString(), 'unstaged final\n');
  const withoutUntracked = await compare(f.root, { base: head(), target: workingTree() }, { ...options, includeUntracked: false });
  assert.deepEqual(withoutUntracked.changes.map((c) => c.path), ['modify.txt']);
});

test('index comparisons and all reverse combinations preserve direction', async (t) => {
  const f = await fixture(t);
  await f.write('modify.txt', 'index\n');
  await f.write('staged-added.txt', 'staged\n');
  await f.git('add', '--all');
  await f.write('modify.txt', 'working\n');
  await f.write('loose.txt', 'untracked\n');
  const commitIndex = await compare(f.root, { base: head(), target: index() }, options);
  assert.equal(commitIndex.changes.find((c) => c.path === 'staged-added.txt')?.status, 'A');
  assert.equal((await readContent(f.root, commitIndex.target, 'modify.txt', 1024)).toString(), 'index\n');
  const indexCommit = await compare(f.root, { base: index(), target: head() }, options);
  assert.equal(indexCommit.changes.find((c) => c.path === 'staged-added.txt')?.status, 'D');
  const indexWork = await compare(f.root, { base: index(), target: workingTree() }, options);
  assert.deepEqual(indexWork.changes.map((c) => [c.status, c.path]), [['U', 'loose.txt'], ['M', 'modify.txt']]);
  const workIndex = await compare(f.root, { base: workingTree(), target: index() }, options);
  assert.deepEqual(workIndex.changes.map((c) => [c.status, c.path]), [['D', 'loose.txt'], ['M', 'modify.txt']]);
  const workCommit = await compare(f.root, { base: workingTree(), target: head() }, options);
  assert.equal(workCommit.changes.find((c) => c.path === 'staged-added.txt')?.status, 'D');
  assert.equal(workCommit.changes.find((c) => c.path === 'loose.txt')?.status, 'D');
});

test('untracked paths that existed in the selected history merge into one correct change', async (t) => {
  const f = await fixture(t);
  await f.git('rm', '--cached', '--', 'modify.txt');
  await f.git('-c', 'core.hooksPath=', 'commit', '-m', 'remove from index');
  let result = await compare(f.root, { base: revision(f.base), target: workingTree() }, options);
  assert.equal(result.changes.filter((c) => c.path === 'modify.txt').length, 0);
  await f.write('modify.txt', 'different untracked bytes\n');
  result = await compare(f.root, { base: revision(f.base), target: workingTree() }, options);
  assert.deepEqual(result.changes.filter((c) => c.path === 'modify.txt'), [{ status: 'M', path: 'modify.txt' }]);
  const reverse = await compare(f.root, { base: workingTree(), target: revision(f.base) }, options);
  assert.deepEqual(reverse.changes.filter((c) => c.path === 'modify.txt'), [{ status: 'M', path: 'modify.txt' }]);
});

test('an untracked rename source is compared as a retained file in both directions', async (t) => {
  const f = await fixture(t);
  await f.git('mv', '--', 'old name.txt', 'new name.txt');
  await f.write('old name.txt', 'rename me, keep all these words and lines\n');
  const forward = await compare(f.root, { base: head(), target: workingTree() }, options);
  assert.deepEqual(forward.changes, [{ status: 'A', path: 'new name.txt' }]);
  const reverse = await compare(f.root, { base: workingTree(), target: head() }, options);
  assert.deepEqual(reverse.changes, [{ status: 'D', path: 'new name.txt' }]);
  await f.write('old name.txt', 'retained but changed\n');
  const changed = await compare(f.root, { base: head(), target: workingTree() }, options);
  assert.deepEqual(changed.changes, [{ status: 'A', path: 'new name.txt' }, { status: 'M', path: 'old name.txt' }]);
});

test('equal endpoints produce an empty result and rename detection can be disabled', async (t) => {
  const f = await fixture(t);
  for (const endpoint of [head(), workingTree(), index()]) {
    assert.deepEqual((await compare(f.root, { base: endpoint, target: endpoint }, options)).changes, []);
  }
  await rename(path.join(f.root, 'old name.txt'), path.join(f.root, 'new name.txt'));
  const target = await f.commit('rename');
  const result = await compare(f.root, { base: revision(f.base), target: revision(target) }, { ...options, detectRenames: false });
  assert.deepEqual(result.changes.map((c) => [c.status, c.path]), [['A', 'new name.txt'], ['D', 'old name.txt']]);
});

test('revision discovery searches branch, tag, subject, and abbreviated SHA', async (t) => {
  const f = await fixture(t);
  await f.git('branch', 'feature/search-me');
  await f.git('tag', '-a', 'v1.0', '-m', 'tag message');
  assert.ok((await listRevisions(f.root, 'search-me')).some((entry) => entry.ref === 'refs/heads/feature/search-me'));
  assert.ok((await listRevisions(f.root, 'base message')).some((entry) => entry.ref === f.base));
  assert.ok((await listRevisions(f.root, f.base.slice(0, 7))).some((entry) => entry.ref === f.base));
  assert.ok((await listRevisions(f.root)).some((entry) => entry.ref === 'refs/tags/v1.0'));
  const tag = await resolveEndpoint(f.root, revision('v1.0'));
  assert.equal(tag.kind === 'revision' && tag.sha, f.base);
  await assert.rejects(resolveEndpoint(f.root, revision('--help')), /select another/);
  await assert.rejects(resolveEndpoint(f.root, revision('does-not-exist')), /select another/);
});

test('repository discovery handles nested folders, multiple repositories, detached HEAD, and linked worktrees', async (t) => {
  const f = await fixture(t);
  const other = await fixture(t);
  await mkdir(path.join(f.root, 'nested'));
  await assertRepositoryRoot(path.join(f.root, 'nested'), f.root);
  await assertRepositoryRoot(other.root, other.root);
  assert.equal(await discoverRepository(f.temporaryRoot), undefined);
  await f.git('checkout', '--detach', f.base);
  const detached = await resolveEndpoint(f.root, head());
  assert.equal(detached.kind === 'revision' && detached.sha, f.base);
  const linked = path.join(f.temporaryRoot, 'linked');
  await f.git('worktree', 'add', '--detach', linked, f.base);
  await assertRepositoryRoot(linked, linked);
  await writeFile(path.join(linked, 'modify.txt'), 'linked change\n');
  const changes = await compare(linked, { base: head(), target: workingTree() }, options);
  assert.equal(changes.changes.find((c) => c.path === 'modify.txt')?.status, 'M');
  assert.equal((await readFile(path.join(f.root, 'modify.txt'))).toString(), 'base\n');
});

test('repository discovery identifies repositories through directory aliases', async (t) => {
  const f = await fixture(t);
  const alias = path.join(f.temporaryRoot, 'repository-alias');
  await mkdir(path.join(f.root, 'nested'));
  await symlink(f.root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assertRepositoryRoot(path.join(alias, 'nested'), alias);
  } finally {
    await unlink(alias);
  }
});

test('content is byte-preserving, lazy, bounded, and handles external deletion', async (t) => {
  const f = await fixture(t);
  const binary = Buffer.from([0, 255, 254, 128, 1]);
  await f.write('image.bin', binary);
  await f.write('large.txt', 'x'.repeat(1024 * 1024));
  const sha = await f.commit('binary and large content');
  const endpoint = await resolveEndpoint(f.root, revision(sha));
  const working = await resolveEndpoint(f.root, workingTree());
  assert.deepEqual(await readContent(f.root, endpoint, 'image.bin', 1024), binary);
  await assert.rejects(readContent(f.root, endpoint, 'image.bin', 2), /limit/);
  await assert.rejects(readContent(f.root, endpoint, 'large.txt', 1024), /limit/);
  await assert.rejects(readContent(f.root, working, 'large.txt', 1024), /limit/);
  await assert.rejects(readContent(f.root, endpoint, 'missing.txt', 1024), /Unable to read/);
  assert.equal(await contentSize(f.root, endpoint, 'large.txt'), 1024 * 1024);
  assert.equal(await contentSize(f.root, working, 'large.txt'), 1024 * 1024);
  assert.deepEqual(await Promise.all(Array.from({ length: 8 }, () => readContent(f.root, endpoint, 'large.txt', 2 * 1024 * 1024))), Array.from({ length: 8 }, () => Buffer.from('x'.repeat(1024 * 1024))));
  await rm(path.join(f.root, 'modify.txt'));
  await assert.rejects(readContent(f.root, working, 'modify.txt', 1024), /Unable to read/);
  await assert.rejects(readContent(f.root, working, '../outside.txt', 1024), /repository/);
  if (process.platform === 'win32') {
    await assert.rejects(readContent(f.root, working, '..\\outside.txt', 1024), /repository/);
    await assert.rejects(readContent(f.root, endpoint, 'C:\\outside.txt', 1024), /repository/);
    await assert.rejects(contentSize(f.root, endpoint, 'C:outside.txt'), /repository/);
  } else {
    await f.write('literal\\backslash.txt', 'legal POSIX filename');
    assert.equal((await readContent(f.root, working, 'literal\\backslash.txt', 1024)).toString(), 'legal POSIX filename');
  }
});

test('CRLF is preserved and comparisons leave HEAD, index, and working files unchanged', async (t) => {
  const f = await fixture(t);
  await f.write('modify.txt', 'one\r\ntwo\r\n');
  await f.git('add', '--', 'modify.txt');
  await f.write('modify.txt', 'one\r\nthree\r\n');
  const beforeIndex = await readFile(path.join(f.root, '.git', 'index'));
  const beforeHead = await f.git('rev-parse', 'HEAD');
  const beforeStatus = await runGit(f.root, ['status', '--porcelain=v1', '-z']);
  const beforeFile = await readFile(path.join(f.root, 'modify.txt'));
  const result = await compare(f.root, { base: head(), target: workingTree() }, options);
  assert.equal(result.changes.find((c) => c.path === 'modify.txt')?.status, 'M');
  assert.deepEqual(await readContent(f.root, result.target, 'modify.txt', 1024), beforeFile);
  assert.equal((await readContent(f.root, await resolveEndpoint(f.root, index()), 'modify.txt', 1024)).toString(), 'one\r\ntwo\r\n');
  assert.deepEqual(await readFile(path.join(f.root, '.git', 'index')), beforeIndex);
  assert.equal(await f.git('rev-parse', 'HEAD'), beforeHead);
  assert.deepEqual(await runGit(f.root, ['status', '--porcelain=v1', '-z']), beforeStatus);
  assert.deepEqual(await readFile(path.join(f.root, 'modify.txt')), beforeFile);
});

test('large file lists do not eagerly load contents', async (t) => {
  const f = await fixture(t);
  await Promise.all(Array.from({ length: 1200 }, (_, i) => f.write(`many/file-${i}.txt`, `${i}\n`)));
  const result = await compare(f.root, { base: head(), target: workingTree() }, options);
  assert.equal(result.changes.length, 1200);
  assert.ok(result.changes.every((entry) => entry.status === 'U'));
});

test('Git command failures, limits, missing executable, and cancellation report errors', async (t) => {
  const f = await fixture(t);
  await assert.rejects(runGit(f.root, ['not-a-command']), /Git query failed/);
  await assert.rejects(runGit(f.root, ['log', '--format=%H'], { maxBytes: 1 }), /size limit/);
  await assert.rejects(runGit(f.root, ['--version'], { gitPath: path.join(f.temporaryRoot, 'missing-git') }), /Git was not found/);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(compare(f.root, { base: head(), target: workingTree() }, { ...options, signal: abort.signal }), { name: 'AbortError' });
});
