import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import type { YadifExtensionApi } from '../../src/extension';
import type { FileChange, RepositoryComparison, ResolvedEndpoint } from '../../src/comparison/types';
import type { ComparisonNode } from '../../src/views/comparisonTreeProvider';
import type { LogEntry } from '../../src/logging/logger';
import type { ValidationFixture, ValidationRepository } from '../extensionFixture';

const execute = promisify(execFile);
const revision = (ref: string) => ({ kind: 'revision' as const, ref, label: ref.slice(0, 8) });
const live = (kind: 'workingTree' | 'index') => ({ kind, label: kind === 'workingTree' ? 'Working Tree' : 'Index' });

interface CheckResult { name: string; passed: boolean; durationMs: number; error?: string; }
interface ValidationReport {
  passed: boolean;
  runDirectory: string;
  vscodeVersion: string;
  platform: string;
  mode: string;
  checks: CheckResult[];
  logEntries: readonly LogEntry[];
  treeSnapshots: unknown[];
  error?: string;
}

function summarize(changes: readonly FileChange[]): unknown[] {
  return changes.map(change => ({ status: change.status, path: change.path, ...(change.oldPath ? { oldPath: change.oldPath } : {}) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

function data(entry: LogEntry): Record<string, unknown> {
  assert.ok(entry.data && typeof entry.data === 'object');
  return entry.data as Record<string, unknown>;
}

async function waitUntil(condition: () => boolean, description: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!condition()) {
    if (Date.now() > deadline) { throw new Error(`Timed out waiting for ${description}.`); }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

async function snapshot(root: string): Promise<unknown> {
  const git = async (...args: string[]): Promise<Buffer> => (await execute('git', args, {
    cwd: root, encoding: 'buffer', windowsHide: true,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  })).stdout;
  const contents: Record<string, string> = {};
  const visit = async (directory: string, prefix = ''): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === '.git') { continue; }
      const relative = prefix + entry.name;
      if (entry.isDirectory()) { await visit(path.join(directory, entry.name), `${relative}/`); }
      else { contents[relative] = createHash('sha256').update(await readFile(path.join(directory, entry.name))).digest('hex'); }
    }
  };
  await visit(root);
  return { head: (await git('rev-parse', 'HEAD')).toString('utf8'),
    status: (await git('status', '--porcelain=v1', '-z')).toString('base64'),
    index: (await readFile(path.join(root, '.git', 'index'))).toString('base64'), contents };
}

function comparison(api: YadifExtensionApi, root: string): RepositoryComparison {
  const repository = api.manager.get(root);
  assert.ok(repository, `Repository was not discovered: ${root}`);
  assert.ok(repository.result, repository.error ?? 'Comparison result is missing.');
  return repository;
}

function latestEvent(api: YadifExtensionApi, event: string, root?: string): LogEntry {
  const entry = [...api.log.entries].reverse().find(candidate => candidate.event === event &&
    (!root || data(candidate).root === root));
  assert.ok(entry, `Missing log event: ${event}`);
  return entry;
}

function assertComparisonLog(api: YadifExtensionApi, repository: RepositoryComparison): void {
  assert.ok(repository.result);
  const event = data(latestEvent(api, 'comparison.completed', repository.root));
  assert.equal(event.count, repository.result.changes.length);
  assert.deepEqual(event.base, repository.result.base);
  assert.deepEqual(event.target, repository.result.target);
  assert.deepEqual(event.changes, repository.result.changes);
}

function fileNodes(api: YadifExtensionApi, parent: ComparisonNode): Extract<ComparisonNode, { kind: 'file' }>[] {
  return api.tree.getChildren(parent).flatMap(node => node.kind === 'file' ? [node] :
    node.kind === 'folder' ? fileNodes(api, node) : []);
}

async function readSide(api: YadifExtensionApi, root: string, endpoint: ResolvedEndpoint, filePath: string, empty = false): Promise<Buffer> {
  return Buffer.from(await vscode.workspace.fs.readFile(api.content.uri({ root, endpoint, path: filePath, empty }, Date.now())));
}

export async function run(): Promise<void> {
  const fixturePath = process.env.YADIF_VALIDATION_FIXTURE;
  const resultPath = process.env.YADIF_VALIDATION_RESULT_PATH;
  assert.ok(fixturePath && resultPath, 'Validation runner environment is missing.');
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8')) as ValidationFixture;
  const repositories: ValidationRepository[] = await Promise.all(fixture.repositories.map(async repository => ({ ...repository, root: await realpath(repository.root) })));
  const [first, second] = repositories;
  const report: ValidationReport = { passed: false, runDirectory: fixture.runDirectory, vscodeVersion: vscode.version, platform: process.platform,
    mode: process.platform === 'win32' ? 'native-extension-host-hidden-desktop' : 'native-extension-host',
    checks: [], logEntries: [], treeSnapshots: [] };
  let api: YadifExtensionApi | undefined;
  const check = async (name: string, action: () => Promise<void> | void): Promise<void> => {
    const started = Date.now();
    try { await action(); report.checks.push({ name, passed: true, durationMs: Date.now() - started }); console.log(`PASS ${name}`); }
    catch (error) {
      report.checks.push({ name, passed: false, durationMs: Date.now() - started, error: error instanceof Error ? error.stack : String(error) });
      throw error;
    }
  };
  try {
    const extension = vscode.extensions.getExtension<YadifExtensionApi>('yadif.yadif');
    assert.ok(extension, 'The real VS Code host did not discover yadif.');
    api = await extension.activate();
    const services = api;
    await waitUntil(() => services.manager.repositories.length === 2, 'two fixture repositories');
    await new Promise(resolve => setTimeout(resolve, 300));
    const before = await Promise.all(repositories.map(repository => snapshot(repository.root)));

    await check('activation, commands and native yadif Output channel', async () => {
      assert.equal(extension.isActive, true);
      assert.equal(services.log.channel.name, 'yadif');
      const commands = await vscode.commands.getCommands(true);
      for (const command of ['yadif.showOutput', 'yadif.openDiff', 'yadif.openAll', 'yadif.swap', 'yadif.clear']) {
        assert.ok(commands.includes(command), `Missing command: ${command}`);
      }
      await vscode.commands.executeCommand('yadif.showOutput');
      assert.equal(data(latestEvent(services, 'extension.activated')).outputChannel, 'yadif');
    });

    await check('commit comparison matches expected A/M/D/R and its structured log', async () => {
      await services.manager.setSelection(first.root, { base: revision(first.base), target: revision(first.target) });
      const repository = comparison(services, first.root);
      assert.deepEqual(summarize(repository.result!.changes), summarize([
        { status: 'A', path: 'added.txt' }, { status: 'D', path: 'delete.txt' },
        { status: 'M', path: 'modify.txt' }, { status: 'M', path: first.specialPath },
        { status: 'R', path: 'new name.txt', oldPath: 'old name.txt' },
      ]));
      assertComparisonLog(services, repository);
    });

    await check('native SCM Tree View receives the matching nodes, labels, icons and diff commands', async () => {
      await vscode.commands.executeCommand('yadif.comparison.focus');
      await waitUntil(() => services.view.visible, 'the native comparison Tree View');
      const roots = services.tree.getChildren();
      assert.equal(roots.length, 2);
      const rootNode = roots.find(node => node.root === first.root);
      assert.ok(rootNode);
      const children = services.tree.getChildren(rootNode);
      assert.equal(children.filter(node => node.kind === 'endpoint').length, 2);
      const changesNode = children.find(node => node.kind === 'changes');
      assert.ok(changesNode);
      const nodes = fileNodes(services, changesNode);
      assert.deepEqual(summarize(nodes.map(node => node.change)), summarize(comparison(services, first.root).result!.changes));
      const items = nodes.map(node => {
        const item = services.tree.getTreeItem(node);
        assert.equal(item.command?.command, 'yadif.openDiff');
        assert.ok(item.iconPath);
        assert.equal(item.resourceUri?.toString(), vscode.Uri.file(path.join(first.root, node.change.path)).toString());
        assert.ok(typeof item.description === 'string' && item.description.startsWith(node.change.status));
        return { path: node.change.path, label: item.label, description: item.description,
          resourceUri: item.resourceUri?.toString(), command: item.command?.command };
      });
      report.treeSnapshots.push({ root: first.root, items });
    });

    await check('virtual files preserve both commit versions, empty sides and renamed paths', async () => {
      const result = comparison(services, first.root).result!;
      assert.equal((await readSide(services, first.root, result.base, 'modify.txt')).toString(), 'base content\n');
      assert.equal((await readSide(services, first.root, result.target, 'modify.txt')).toString(), 'target content\n');
      assert.equal((await readSide(services, first.root, result.base, 'added.txt', true)).length, 0);
      assert.equal((await readSide(services, first.root, result.target, 'delete.txt', true)).length, 0);
      assert.deepEqual(await readSide(services, first.root, result.base, 'old name.txt'), await readSide(services, first.root, result.target, 'new name.txt'));
      assert.equal((await readSide(services, first.root, result.target, first.specialPath)).toString(), 'target unicode path\n');
      assert.ok(services.log.entries.some(entry => entry.event === 'content.read.completed'));
    });

    await check('registered native filesystem rejects writes', async () => {
      const result = comparison(services, first.root).result!;
      const uri = services.content.uri({ root: first.root, endpoint: result.target, path: 'modify.txt' });
      assert.equal(vscode.workspace.fs.isWritableFileSystem(uri.scheme), false);
      await assert.rejects(Promise.resolve(vscode.workspace.fs.writeFile(uri, Buffer.from('forbidden mutation'))));
      const stat = await vscode.workspace.fs.stat(uri);
      assert.equal(stat.permissions, vscode.FilePermission.Readonly);
    });

    await check('file TreeItem invokes a real native Diff Editor with correct virtual URIs', async () => {
      const node = fileNodes(services, { kind: 'changes', root: first.root }).find(candidate => candidate.change.path === 'modify.txt');
      assert.ok(node);
      const command = services.tree.getTreeItem(node).command;
      assert.ok(command);
      await vscode.commands.executeCommand(command.command, ...(command.arguments ?? []));
      const opened = data(latestEvent(services, 'diff.open', first.root));
      assert.equal(typeof opened.left, 'string');
      assert.equal(typeof opened.right, 'string');
      const left = vscode.Uri.parse(opened.left as string);
      const right = vscode.Uri.parse(opened.right as string);
      await waitUntil(() => vscode.window.tabGroups.all.flatMap(group => group.tabs).some(tab =>
        tab.input instanceof vscode.TabInputTextDiff && tab.input.original.toString() === left.toString() &&
        tab.input.modified.toString() === right.toString()), 'a native text diff tab');
      assert.equal((await vscode.workspace.openTextDocument(left)).getText(), 'base content\n');
      assert.equal((await vscode.workspace.openTextDocument(right)).getText(), 'target content\n');
      latestEvent(services, 'diff.opened', first.root);
    });

    await check('Open All Changes invokes the real native Multi Diff Editor', async () => {
      await vscode.commands.executeCommand('yadif.openAll', { kind: 'changes', root: first.root });
      const opened = data(latestEvent(services, 'multidiff.opened', first.root));
      assert.equal(opened.count, comparison(services, first.root).result!.changes.length);
      const expectedLabel = `${path.basename(first.root)}: `;
      await waitUntil(() => vscode.window.tabGroups.all.flatMap(group => group.tabs).some(tab => tab.label.startsWith(expectedLabel)), 'the native multi-diff tab');
    });

    await check('HEAD, Index and Working Tree expose staged, unstaged and untracked changes', async () => {
      await services.manager.setSelection(first.root, { base: revision('HEAD'), target: live('workingTree') });
      let repository = comparison(services, first.root);
      assert.deepEqual(summarize(repository.result!.changes), summarize([
        { status: 'M', path: 'modify.txt' }, { status: 'A', path: 'staged-added.txt' }, { status: 'U', path: 'loose.txt' },
      ]));
      assert.equal((await readSide(services, first.root, repository.result!.target, 'modify.txt')).toString(), 'working content\n');
      assertComparisonLog(services, repository);
      await services.manager.setSelection(first.root, { base: revision('HEAD'), target: live('index') });
      repository = comparison(services, first.root);
      assert.deepEqual(summarize(repository.result!.changes), summarize([{ status: 'M', path: 'modify.txt' }, { status: 'A', path: 'staged-added.txt' }]));
      assert.equal((await readSide(services, first.root, repository.result!.target, 'modify.txt')).toString(), 'staged content\n');
      assertComparisonLog(services, repository);
    });

    await check('Swap, Refresh and Clear execute against the selected repository', async () => {
      await services.manager.setSelection(first.root, { base: revision(first.base), target: revision(first.target) });
      await vscode.commands.executeCommand('yadif.swap', { kind: 'repository', root: first.root });
      const swapped = comparison(services, first.root);
      assert.equal(swapped.result!.base.kind === 'revision' && swapped.result!.base.sha, first.target);
      assert.equal(swapped.result!.target.kind === 'revision' && swapped.result!.target.sha, first.base);
      assert.equal(swapped.result!.changes.find(change => change.path === 'added.txt')?.status, 'D');
      assertComparisonLog(services, swapped);
      await vscode.commands.executeCommand('yadif.refresh', { kind: 'repository', root: first.root });
      assertComparisonLog(services, comparison(services, first.root));
      await vscode.commands.executeCommand('yadif.clear', { kind: 'repository', root: first.root });
      assert.equal(services.manager.get(first.root)?.selection, undefined);
      assert.equal(services.manager.get(first.root)?.result, undefined);
    });

    await check('multiple repositories keep separate selections and native tree identity', async () => {
      await services.manager.setSelection(first.root, { base: revision(first.base), target: revision(first.target) });
      await services.manager.setSelection(second.root, { base: revision('HEAD'), target: live('index') });
      assert.equal(comparison(services, first.root).result!.changes.length, 5);
      assert.equal(comparison(services, second.root).result!.changes.length, 2);
      assertComparisonLog(services, comparison(services, first.root));
      assertComparisonLog(services, comparison(services, second.root));
      assert.equal(new Set(services.tree.getChildren().map(node => services.tree.getTreeItem(node).id)).size, 2);
    });

    await check('missing revisions produce an error state and an actionable yadif log', async () => {
      await services.manager.setSelection(first.root, { base: revision('not-a-valid-revision'), target: live('workingTree') });
      assert.ok(services.manager.get(first.root)?.error);
      assert.equal(services.manager.get(first.root)?.result, undefined);
      const failed = data(latestEvent(services, 'comparison.failed', first.root));
      assert.equal(typeof failed.message, 'string');
      await services.manager.setSelection(first.root, { base: revision(first.base), target: revision(first.target) });
      assertComparisonLog(services, comparison(services, first.root));
    });

    await check('comparisons, native editors and readonly contents preserve every fixture repository', async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      assert.deepEqual(await Promise.all(repositories.map(repository => snapshot(repository.root))), before);
    });
    services.log.info('validation.completed', { checks: report.checks.length, passed: true });
    report.passed = true;
  } catch (error) {
    report.error = error instanceof Error ? error.stack : String(error);
    api?.log.error('validation.failed', { message: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    report.logEntries = api?.log.entries ?? [];
    await writeFile(resultPath, JSON.stringify(report, null, 2));
  }
}
