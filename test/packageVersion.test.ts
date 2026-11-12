import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { test, TestContext } from 'node:test';
import { promisify } from 'node:util';

interface GitVersion { commit: string; dirty: boolean; version: string; }
const { readGitVersion, packageExtension } = require('../../scripts/package.cjs') as {
  readGitVersion(cwd: string): GitVersion;
  packageExtension(cwd: string): Promise<GitVersion & { packagePath: string }>;
};
const { readVSIXPackage } = require('@vscode/vsce/out/zip') as {
  readVSIXPackage(packagePath: string): Promise<{ manifest: { name: string; version: string };
    xmlManifest: { PackageManifest: { Metadata: { Identity: { $: { Version: string } }[] }[] } } }>;
};
const execute = promisify(execFile);

async function fixture(t: TestContext, commit = true) {
  const temporaryParent = await realpath(tmpdir());
  const root = await mkdtemp(path.join(temporaryParent, 'yadif-package-test-'));
  t.after(async () => {
    const resolvedRoot = await realpath(root);
    if (path.dirname(resolvedRoot) !== temporaryParent || !path.basename(resolvedRoot).startsWith('yadif-package-test-')) {
      throw new Error('Refusing to remove an unexpected package test directory.');
    }
    await rm(resolvedRoot, { recursive: true, force: true });
  });
  const git = async (...args: string[]) => (await execute('git', args, {
    cwd: root, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
  })).stdout.trim();
  await git('init', '--initial-branch=main');
  await git('config', 'user.name', 'yadif package test');
  await git('config', 'user.email', 'package-test@example.invalid');
  await git('config', 'commit.gpgsign', 'false');
  await git('config', 'core.autocrlf', 'false');
  await writeFile(path.join(root, '.gitignore'), '*.vsix\nout/\n');
  await writeFile(path.join(root, '.vscodeignore'), '.gitignore\npackage-lock.json\n');
  await writeFile(path.join(root, 'package.json'), JSON.stringify({
    name: 'yadif-package-test', publisher: 'yadif', version: '0.0.0', license: 'MIT',
    engines: { vscode: '^1.146.0' }, main: './extension.js', activationEvents: ['onStartupFinished'],
  }, null, 2));
  await writeFile(path.join(root, 'package-lock.json'), JSON.stringify({
    name: 'yadif-package-test', version: '0.0.0', lockfileVersion: 3,
    packages: { '': { name: 'yadif-package-test', version: '0.0.0' } },
  }, null, 2));
  await writeFile(path.join(root, 'extension.js'), 'exports.activate = () => {};\n');
  await writeFile(path.join(root, 'README.md'), '# Package version fixture\n');
  await writeFile(path.join(root, 'LICENSE'), 'MIT License\n');
  if (commit) {
    await git('add', '--all');
    await git('-c', 'core.hooksPath=', 'commit', '-m', 'Package fixture');
  }
  return { root, git };
}

test('package versions follow HEAD and distinguish tracked, staged and untracked edits from ignored artifacts', async t => {
  const f = await fixture(t);
  const original = await f.git('rev-parse', 'HEAD');
  assert.deepEqual(readGitVersion(f.root), { commit: original, dirty: false, version: `0.0.0+git.${original.slice(0, 12)}` });
  await writeFile(path.join(f.root, 'yadif.vsix'), 'previous package');
  await mkdir(path.join(f.root, 'out'));
  await writeFile(path.join(f.root, 'out', 'extension.js'), 'previous build');
  assert.equal(readGitVersion(f.root).dirty, false);
  await writeFile(path.join(f.root, 'README.md'), '# Changed fixture\n');
  assert.equal(readGitVersion(f.root).version, `0.0.0+git.${original.slice(0, 12)}.dirty`);
  await f.git('add', 'README.md');
  assert.equal(readGitVersion(f.root).dirty, true);
  await f.git('-c', 'core.hooksPath=', 'commit', '-m', 'Next package source');
  const next = await f.git('rev-parse', 'HEAD');
  assert.notEqual(next, original);
  assert.deepEqual(readGitVersion(f.root), { commit: next, dirty: false, version: `0.0.0+git.${next.slice(0, 12)}` });
  await writeFile(path.join(f.root, 'untracked.txt'), 'uncommitted source\n');
  assert.equal(readGitVersion(f.root).version, `0.0.0+git.${next.slice(0, 12)}.dirty`);
});

test('packaging without a HEAD commit fails instead of producing an unidentified version', async t => {
  const f = await fixture(t, false);
  assert.throws(() => readGitVersion(f.root), /Packaging requires Git and a checkout with a HEAD commit/);
});

test('real VSIX packaging uses the Git version without changing source manifests, HEAD or tags', async t => {
  const f = await fixture(t);
  const files = ['package.json', 'package-lock.json'];
  const before = await Promise.all(files.map(file => readFile(path.join(f.root, file))));
  const commit = await f.git('rev-parse', 'HEAD');
  const tags = await f.git('tag', '--list');
  for (const dirty of [false, true]) {
    if (dirty) { await writeFile(path.join(f.root, 'untracked.txt'), 'uncommitted source\n'); }
    const result = await packageExtension(f.root);
    const expected = `0.0.0+git.${commit.slice(0, 12)}${dirty ? '.dirty' : ''}`;
    assert.equal(result.version, expected);
    assert.equal(result.dirty, dirty);
    assert.equal(result.packagePath, path.join(f.root, 'yadif.vsix'));
    const packaged = await readVSIXPackage(result.packagePath);
    assert.equal(packaged.manifest.name, 'yadif-package-test');
    assert.equal(packaged.manifest.version, expected);
    assert.equal(packaged.xmlManifest.PackageManifest.Metadata[0].Identity[0].$.Version, expected);
    assert.deepEqual(await Promise.all(files.map(file => readFile(path.join(f.root, file)))), before);
    assert.equal(await f.git('rev-parse', 'HEAD'), commit);
    assert.equal(await f.git('tag', '--list'), tags);
    assert.equal(readGitVersion(f.root).dirty, dirty);
  }
});
