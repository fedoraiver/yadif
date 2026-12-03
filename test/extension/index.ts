import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import type { YadifExtensionApi } from '../../src/extension';
import type { FileChange, RepositoryComparison, ResolvedEndpoint } from '../../src/comparison/types';
import type { LogEntry } from '../../src/logging/logger';
import type { ValidationFixture, ValidationRepository } from '../extensionFixture';

const execute = promisify(execFile);
const revision = (ref: string) => ({ kind: 'revision' as const, ref, label: ref.slice(0, 8) });
const live = (kind: 'workingTree' | 'index') => ({ kind, label: kind === 'workingTree' ? 'Working Tree' : 'Index' });

interface CheckResult { name: string; passed: boolean; durationMs: number; error?: string; }
interface GitHostSourceControl extends vscode.SourceControl {
  readonly onDidDispose: vscode.Event<void>;
}
interface GitHostExports {
  model?: { repositories: { root: string; sourceControl: GitHostSourceControl | { sourceControl: GitHostSourceControl } }[] };
}
interface ValidationReport {
  passed: boolean;
  runDirectory: string;
  vscodeVersion: string;
  platform: string;
  mode: string;
  checks: CheckResult[];
  logEntries: readonly LogEntry[];
  scmSnapshots: unknown[];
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

function scm(api: YadifExtensionApi, root: string) {
  const provider = api.scm.get(root);
  assert.ok(provider, `Missing native SCM provider: ${root}`);
  return provider;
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
    checks: [], logEntries: [], scmSnapshots: [] };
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
    await waitUntil(() => services.manager.repositories.length === 2 && services.scm.repositories.length === 2,
      'two fixture repositories and their parent-linked tools');
    await new Promise(resolve => setTimeout(resolve, 300));
    const before = await Promise.all(repositories.map(repository => snapshot(repository.root)));

    await check('activation, commands and native yadif Output channel', async () => {
      assert.equal(extension.isActive, true);
      assert.equal(services.log.channel.name, 'yadif');
      const commands = await vscode.commands.getCommands(true);
      for (const command of ['yadif.showOutput', 'yadif.openDiff', 'yadif.openAll', 'yadif.swap', 'yadif.clear',
        'yadif.selectBase', 'yadif.selectTarget', 'yadif.editEndpoints', 'yadif.setBaseFromGraph', 'yadif.setTargetFromGraph']) {
        assert.ok(commands.includes(command), `Missing command: ${command}`);
      }
      await vscode.commands.executeCommand('yadif.showOutput');
      assert.equal(data(latestEvent(services, 'extension.activated')).outputChannel, 'yadif');
      assert.ok(!extension.packageJSON.contributes.views?.scm?.some((view: { id: string }) => view.id === 'yadif.comparison'));
      assert.deepEqual(extension.packageJSON.enabledApiProposals, [
        'contribSourceControlHistoryItemMenu', 'scmProviderOptions', 'scmHistoryProvider',
      ]);
      assert.equal(Object.hasOwn(extension.packageJSON.contributes.configuration.properties, 'yadif.layout'), false);
      const scmConfig = vscode.workspace.getConfiguration('scm');
      assert.equal(scmConfig.get('repositories.selectionMode'), 'multiple');
      assert.equal(scmConfig.get('repositories.explorer'), false);
      assert.equal(services.log.entries.some(entry => entry.event === 'scm.configuration.required'), false);
    });

    await check('new repositories default to HEAD and Working Tree in independent native SCM providers', () => {
      assert.equal(services.scm.repositories.length, 2);
      for (const fixtureRepository of repositories) {
        const repository = comparison(services, fixtureRepository.root);
        assert.equal(repository.selection?.base.kind, 'revision');
        assert.equal(repository.selection?.base.kind === 'revision' && repository.selection.base.ref, 'HEAD');
        assert.equal(repository.selection?.target.kind, 'workingTree');
        assert.equal(repository.result!.changes.length, 3);
        const provider = scm(services, repository.root);
        assert.equal(provider.sourceControl.id, 'yadif');
        assert.ok(provider.sourceControl.label.startsWith('Yadif Tool · '));
        assert.ok(provider.sourceControl.label.includes(path.basename(repository.root)));
        assert.equal(provider.sourceControl.inputBox.visible, false);
        assert.equal(provider.changes.label, 'Changes');
        assert.equal(provider.changes.resourceStates.length, 3);
        assertComparisonLog(services, repository);
      }
    });

    await check('each Yadif Tool is associated with its actual built-in Git provider', async () => {
      const gitExtension = vscode.extensions.getExtension<GitHostExports>('vscode.git');
      assert.ok(gitExtension?.isActive);
      const model = gitExtension.exports.model;
      assert.ok(model);
      assert.equal(services.manager.gitParentError, undefined);
      assert.ok(!services.log.entries.some(entry => entry.event === 'scm.parent.unavailable'));
      const parents = new Map(await Promise.all(model.repositories.map(async repository => {
        const control = repository.sourceControl;
        return [await realpath(repository.root), 'sourceControl' in control ? control.sourceControl : control] as const;
      })));
      for (const fixtureRepository of repositories) {
        const provider = scm(services, fixtureRepository.root);
        const actualParent = parents.get(fixtureRepository.root);
        assert.ok(actualParent);
        assert.equal(provider.parent, actualParent);
        assert.equal(typeof actualParent.onDidDispose, 'function');
        assert.equal(provider.sourceControl.onDidDisposeParent, actualParent.onDidDispose,
          'The VS Code host must register the Tool as a child of the Git provider.');
        assert.equal(provider.parent.id, 'git');
        assert.equal(await realpath(provider.parent.rootUri!.fsPath), fixtureRepository.root);
        report.scmSnapshots.push({ root: fixtureRepository.root,
          label: provider.sourceControl.label, parentRoot: provider.parent.rootUri!.toString() });
      }
    });

    await check('Yadif Tool Graph history delegates refs, commits and changes to its original Git provider', async () => {
      await waitUntil(() => repositories.every(repository =>
        scm(services, repository.root).sourceControl.historyProvider?.currentHistoryItemRef !== undefined), 'Git history references on both tools');
      const token = new vscode.CancellationTokenSource();
      try {
        for (const repository of repositories) {
          const provider = scm(services, repository.root);
          const history = provider.sourceControl.historyProvider;
          assert.ok(history);
          assert.ok(provider.history);
          assert.equal(history, provider.history);
          assert.equal(provider.history.parent, provider.parent);
          assert.equal(provider.history.source, provider.parent.historyProvider);
          const current = history.currentHistoryItemRef!;
          const refs = await history.provideHistoryItemRefs(undefined, token.token);
          assert.ok(refs?.some(ref => ref.id === current.id || ref.revision === repository.target));
          const items = await history.provideHistoryItems({ limit: 20, historyItemRefs: [current.revision ?? current.id] }, token.token);
          assert.ok(items);
          assert.deepEqual(new Set(items.map(item => item.id)), new Set([repository.base, repository.target]));
          const commit = await history.resolveHistoryItem(repository.target, token.token);
          assert.equal(commit?.id, repository.target);
          assert.deepEqual(commit.parentIds, [repository.base]);
          const changes = await history.provideHistoryItemChanges(repository.target, repository.base, token.token);
          assert.equal(changes?.length, 5);
          report.scmSnapshots.push({ root: repository.root, historyRef: current,
            historyItems: items.map(item => ({ id: item.id, parentIds: item.parentIds })), historyChanges: changes?.length });
        }
      } finally { token.dispose(); }
    });

    await check('repository and Graph menus expose endpoint selection without Explorer artifacts', () => {
      for (const fixtureRepository of repositories) {
        const provider = scm(services, fixtureRepository.root);
        assert.equal(services.scm.rootFromArgument(provider.sourceControl), fixtureRepository.root);
        assert.equal(services.scm.rootFromArgument(provider.changes), fixtureRepository.root);
      }
      const menus = extension.packageJSON.contributes.menus;
      assert.equal(Object.hasOwn(menus, 'scm/artifactGroup/context'), false);
      for (const command of ['yadif.selectBase', 'yadif.selectTarget']) {
        assert.ok(menus['scm/sourceControl'].some((item: { command: string; when?: string }) =>
          item.command === command && item.when?.includes('yadif')));
      }
      for (const command of ['yadif.setBaseFromGraph', 'yadif.setTargetFromGraph']) {
        assert.ok(menus['scm/historyItem/context'].some((item: { command: string; when?: string }) =>
          item.command === command && item.when?.includes('git')));
      }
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

    await check('the native repository summary updates endpoints without recreating Yadif Tool', async () => {
      const provider = scm(services, first.root);
      const sourceControl = provider.sourceControl;
      let summary = sourceControl.statusBarCommands?.[0];
      assert.equal(summary?.command, 'yadif.editEndpoints');
      assert.equal(summary.arguments?.[0], sourceControl);
      assert.equal(summary.title, `${first.base.slice(0, 8)} → ${first.target.slice(0, 8)}`);
      assert.ok(summary.tooltip?.includes(first.root));
      assert.ok(summary.tooltip?.includes(first.base));
      assert.ok(summary.tooltip?.includes(first.target));
      await services.manager.setSelection(first.root, { base: revision(first.base), target: live('workingTree') });
      assert.equal(scm(services, first.root).sourceControl, sourceControl);
      summary = sourceControl.statusBarCommands?.[0];
      assert.equal(summary?.title, `${first.base.slice(0, 8)} → Working Tree`);
      assert.ok(summary.tooltip?.includes(first.base));
      await services.manager.setSelection(first.root, { base: revision(first.base), target: revision(first.target) });
      assert.equal(scm(services, first.root).sourceControl, sourceControl);
      assert.equal(sourceControl.statusBarCommands?.[0].title, `${first.base.slice(0, 8)} → ${first.target.slice(0, 8)}`);
    });

    await check('an unchanged refresh preserves native Changes resources while loading and after completion', async () => {
      const provider = scm(services, first.root);
      const resources = provider.changes.resourceStates.slice();
      const label = provider.changes.label;
      const count = provider.sourceControl.count;
      const loading: { sourceControl: vscode.SourceControl; changes: vscode.SourceControlResourceGroup;
        resources: vscode.SourceControlResourceState[]; label: string; count: number | undefined }[] = [];
      const subscription = services.manager.onDidChange(() => {
        if (!services.manager.get(first.root)?.loading) { return; }
        const current = scm(services, first.root);
        loading.push({ sourceControl: current.sourceControl, changes: current.changes,
          resources: current.changes.resourceStates.slice(), label: current.changes.label, count: current.sourceControl.count });
      });
      try {
        await vscode.commands.executeCommand('yadif.refresh', provider.sourceControl);
      } finally { subscription.dispose(); }
      assert.ok(resources.length > 0);
      assert.ok(loading.length > 0);
      const completed = scm(services, first.root);
      const snapshots = [...loading, { sourceControl: completed.sourceControl, changes: completed.changes,
        resources: completed.changes.resourceStates, label: completed.changes.label, count: completed.sourceControl.count }];
      for (const current of snapshots) {
        assert.equal(current.sourceControl, provider.sourceControl);
        assert.equal(current.changes, provider.changes);
        assert.equal(current.label, label);
        assert.equal(current.count, count);
        assert.equal(current.resources.length, resources.length);
        current.resources.forEach((resource, index) => assert.equal(resource, resources[index]));
      }
      for (const resource of resources) {
        assert.equal(services.scm.fileFromArgument(resource)?.root, first.root);
      }
      assertComparisonLog(services, comparison(services, first.root));
      report.scmSnapshots.push({ root: first.root, unchangedRefresh: true, loadingSnapshots: loading.length,
        label, count, stableResourceCount: resources.length });
    });

    await check('native Changes resource states preserve statuses, rename paths and diff commands', () => {
      const provider = scm(services, first.root);
      const resources = provider.changes.resourceStates;
      const changes = resources.map(resource => {
        const file = services.scm.fileFromArgument(resource);
        assert.ok(file);
        assert.equal(file.root, first.root);
        return file.change;
      });
      assert.deepEqual(summarize(changes), summarize(comparison(services, first.root).result!.changes));
      const items = resources.map((resource, index) => {
        const change = changes[index];
        assert.equal(resource.command?.command, 'yadif.openDiff');
        assert.equal(resource.decorations?.iconPath, undefined);
        assert.equal(resource.decorations?.light, undefined);
        assert.equal(resource.decorations?.dark, undefined);
        assert.equal(resource.resourceUri.scheme, 'yadif-scm');
        assert.equal(resource.resourceUri.path, vscode.Uri.file(path.join(first.root, change.path)).path);
        assert.match(resource.resourceUri.query, /^repo=[a-f0-9]{64}$/);
        const decoration = services.scm.decorations.provideFileDecoration(resource.resourceUri);
        assert.ok(decoration);
        assert.equal(decoration.badge, change.status);
        assert.equal(services.scm.decorations.provideFileDecoration(vscode.Uri.file(path.join(first.root, change.path))), undefined);
        assert.ok(resource.decorations?.tooltip?.includes(change.path));
        if (change.oldPath) { assert.ok(resource.decorations?.tooltip?.includes(change.oldPath)); }
        if (change.status === 'D') { assert.equal(resource.decorations?.strikeThrough, true); }
        return { ...change, resourceUri: resource.resourceUri.toString(),
          tooltip: resource.decorations?.tooltip, badge: decoration.badge, color: decoration.color?.id,
          command: resource.command?.command };
      });
      report.scmSnapshots.push({ root: first.root, label: provider.sourceControl.label, items });
    });

    await check('Git decoration configuration switches between isolated badges and bundled theme SVGs', async () => {
      const config = vscode.workspace.getConfiguration('git');
      const previous = config.inspect<boolean>('decorations.enabled')?.workspaceValue;
      const oldUris = scm(services, first.root).changes.resourceStates.map(resource => resource.resourceUri);
      assert.ok(oldUris.length > 0);
      try {
        await config.update('decorations.enabled', false, vscode.ConfigurationTarget.Workspace);
        await waitUntil(() => scm(services, first.root).changes.resourceStates.length === oldUris.length &&
          scm(services, first.root).changes.resourceStates.every(resource => resource.decorations?.light?.iconPath instanceof vscode.Uri &&
            resource.decorations?.dark?.iconPath instanceof vscode.Uri),
        'bundled Git status SVG decorations');
        for (const resource of scm(services, first.root).changes.resourceStates) {
          assert.equal(resource.decorations?.iconPath, undefined);
          assert.equal(services.scm.decorations.provideFileDecoration(resource.resourceUri), undefined);
          for (const icon of [resource.decorations?.light?.iconPath, resource.decorations?.dark?.iconPath]) {
            assert.ok(icon instanceof vscode.Uri);
            assert.equal(icon.scheme, 'file');
            assert.match(icon.path, /\/resources\/git-status\/(light|dark)\/status-[a-z-]+\.svg$/);
            assert.match(Buffer.from(await vscode.workspace.fs.readFile(icon)).toString('utf8'), /<svg\b/);
          }
        }
      } finally {
        await config.update('decorations.enabled', previous, vscode.ConfigurationTarget.Workspace);
      }
      await waitUntil(() => scm(services, first.root).changes.resourceStates.length === oldUris.length &&
        scm(services, first.root).changes.resourceStates.every(resource => resource.decorations?.light === undefined &&
          resource.decorations?.dark === undefined && services.scm.decorations.provideFileDecoration(resource.resourceUri) !== undefined),
      'native letter badges after restoration');
      assert.deepEqual(scm(services, first.root).changes.resourceStates.map(resource => resource.resourceUri.toString()), oldUris.map(uri => uri.toString()));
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

    await check('SCM resource invokes a real native Diff Editor with correct virtual URIs', async () => {
      const resource = scm(services, first.root).changes.resourceStates.find(candidate =>
        services.scm.fileFromArgument(candidate)?.change.path === 'modify.txt');
      assert.ok(resource);
      const result = comparison(services, first.root).result!;
      const legacyLeft = services.content.uri({ root: first.root, endpoint: result.base, path: 'modify.txt', empty: false }, 0);
      const legacyRight = services.content.uri({ root: first.root, endpoint: result.target, path: 'modify.txt', empty: false }, 0);
      const legacyTitle = 'modify.txt (Base ↔ Target)';
      await vscode.commands.executeCommand('vscode.diff', legacyLeft, legacyRight, legacyTitle, { preview: true });
      await waitUntil(() => vscode.window.tabGroups.activeTabGroup.activeTab?.label === legacyTitle, 'the legacy Diff title');
      const command = resource.command;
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
      await waitUntil(() => vscode.window.tabGroups.activeTabGroup.activeTab?.label === 'modify.txt', 'the filename-only Diff title');
      assert.equal((await vscode.workspace.openTextDocument(left)).getText(), 'base content\n');
      assert.equal((await vscode.workspace.openTextDocument(right)).getText(), 'target content\n');
      latestEvent(services, 'diff.opened', first.root);
    });

    await check('Open All Changes invokes the real native Multi Diff Editor', async () => {
      await vscode.commands.executeCommand('yadif.openAll', scm(services, first.root).changes);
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

    await check('repeated active Working Tree Diff clicks and refresh retain the same editable file editor', async () => {
      await services.manager.setSelection(first.root, { base: revision('HEAD'), target: live('workingTree') });
      const resource = () => scm(services, first.root).changes.resourceStates.find(candidate =>
        services.scm.fileFromArgument(candidate)?.change.path === 'modify.txt')!;
      await vscode.commands.executeCommand('yadif.openDiff', resource());
      const firstOpen = data(latestEvent(services, 'diff.open', first.root));
      const right = vscode.Uri.parse(firstOpen.right as string);
      const left = vscode.Uri.parse(firstOpen.left as string);
      assert.equal(right.toString(), vscode.Uri.file(path.join(first.root, 'modify.txt')).toString());
      assert.equal(right.scheme, 'file');
      assert.equal(vscode.workspace.fs.isWritableFileSystem(right.scheme), true);
      assert.equal(left.scheme, 'yadif');
      await waitUntil(() => {
        const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
        return input instanceof vscode.TabInputTextDiff && input.modified.toString() === right.toString();
      }, 'the active live Diff tab');
      await waitUntil(() => vscode.window.visibleTextEditors.some(editor => editor.document.uri.toString() === right.toString()),
        'the live right editor');
      const active = vscode.window.tabGroups.activeTabGroup.activeTab;
      const editor = vscode.window.visibleTextEditors.find(candidate => candidate.document.uri.toString() === right.toString())!;
      const selection = new vscode.Selection(0, 1, 0, 4);
      editor.selection = selection;
      await waitUntil(() => editor.selection.isEqual(selection), 'the selected Diff text');
      const version = editor.document.version;
      const openCount = services.log.entries.filter(entry => entry.event === 'diff.open').length;
      const readCount = services.log.entries.filter(entry => entry.event === 'content.read.started').length;
      await vscode.commands.executeCommand('yadif.openDiff', resource());
      assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab, active);
      assert.equal(editor.document.version, version);
      assert.equal(editor.selection.isEqual(selection), true);
      assert.equal(services.log.entries.filter(entry => entry.event === 'diff.open').length, openCount);
      assert.equal(services.log.entries.filter(entry => entry.event === 'content.read.started').length, readCount);
      assert.equal(data(latestEvent(services, 'diff.reused', first.root)).path, 'modify.txt');
      assert.equal(active?.label, 'modify.txt');
      await services.manager.refresh(first.root);
      await vscode.commands.executeCommand('yadif.openDiff', resource());
      assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab, active);
      assert.equal(editor.document.version, version);
      assert.equal(editor.selection.isEqual(selection), true);
      assert.equal(services.log.entries.filter(entry => entry.event === 'diff.open').length, openCount);
      assert.equal(services.log.entries.filter(entry => entry.event === 'content.read.started').length, readCount);
      assert.equal((await vscode.workspace.openTextDocument(right)).getText(), 'working content\n');
      assertComparisonLog(services, comparison(services, first.root));
    });

    await check('a live Base refreshes its readonly URI while a missing Working Tree Target remains readonly', async () => {
      const resource = (filePath: string) => scm(services, first.root).changes.resourceStates.find(candidate =>
        services.scm.fileFromArgument(candidate)?.change.path === filePath)!;
      await services.manager.setSelection(first.root, { base: live('workingTree'), target: live('index') });
      await vscode.commands.executeCommand('yadif.openDiff', resource('modify.txt'));
      const firstOpen = data(latestEvent(services, 'diff.open', first.root));
      const left = vscode.Uri.parse(firstOpen.left as string);
      const right = vscode.Uri.parse(firstOpen.right as string);
      assert.equal(left.scheme, 'yadif');
      assert.equal(right.scheme, 'yadif');
      assert.equal(vscode.workspace.fs.isWritableFileSystem(left.scheme), false);
      assert.equal((await vscode.workspace.openTextDocument(left)).getText(), 'working content\n');
      await services.manager.refresh(first.root);
      await vscode.commands.executeCommand('yadif.openDiff', resource('modify.txt'));
      const refreshed = data(latestEvent(services, 'diff.open', first.root));
      assert.notEqual(refreshed.left, firstOpen.left);
      assert.notEqual(refreshed.right, firstOpen.right);
      await services.manager.setSelection(first.root, { base: revision(first.base), target: live('workingTree') });
      await vscode.commands.executeCommand('yadif.openDiff', resource('delete.txt'));
      const deletion = data(latestEvent(services, 'diff.open', first.root));
      const missing = vscode.Uri.parse(deletion.right as string);
      assert.equal(missing.scheme, 'yadif');
      assert.equal((await vscode.workspace.fs.readFile(missing)).byteLength, 0);
      assert.equal((await vscode.workspace.fs.stat(missing)).permissions, vscode.FilePermission.Readonly);
      assertComparisonLog(services, comparison(services, first.root));
    });

    await check('the Working Tree Target accepts an editor edit and saves only the fixture working file', async () => {
      const file = vscode.Uri.file(path.join(first.root, 'modify.txt'));
      const original = await readFile(file.fsPath);
      let document: vscode.TextDocument | undefined;
      try {
        await services.manager.setSelection(first.root, { base: revision('HEAD'), target: live('workingTree') });
        const resource = scm(services, first.root).changes.resourceStates.find(candidate =>
          services.scm.fileFromArgument(candidate)?.change.path === 'modify.txt');
        assert.ok(resource);
        await vscode.commands.executeCommand('yadif.openDiff', resource);
        await waitUntil(() => vscode.window.visibleTextEditors.some(editor => editor.document.uri.toString() === file.toString()),
          'the editable Working Tree Target');
        const editor = vscode.window.visibleTextEditors.find(candidate => candidate.document.uri.toString() === file.toString())!;
        document = editor.document;
        assert.equal(document.getText(), original.toString('utf8'));
        assert.equal(vscode.workspace.fs.isWritableFileSystem(file.scheme), true);
        const marker = 'yadif editable Target validation\n';
        assert.equal(await editor.edit(builder => builder.insert(document!.positionAt(document!.getText().length), marker)), true);
        assert.equal(document.isDirty, true);
        assert.equal(await document.save(), true);
        assert.deepEqual(await readFile(file.fsPath), Buffer.concat([original, Buffer.from(marker)]));
      } finally {
        try {
          if (document && !document.isClosed) {
            const restore = new vscode.WorkspaceEdit();
            restore.replace(file, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), original.toString('utf8'));
            assert.equal(await vscode.workspace.applyEdit(restore), true);
            assert.equal(await document.save(), true);
          }
        } finally { await writeFile(file.fsPath, original); }
      }
      assert.deepEqual(await readFile(file.fsPath), original);
    });

    await check('Swap, Refresh and Clear execute against the selected repository', async () => {
      await services.manager.setSelection(first.root, { base: revision(first.base), target: revision(first.target) });
      await vscode.commands.executeCommand('yadif.swap', scm(services, first.root).sourceControl);
      const swapped = comparison(services, first.root);
      assert.equal(swapped.result!.base.kind === 'revision' && swapped.result!.base.sha, first.target);
      assert.equal(swapped.result!.target.kind === 'revision' && swapped.result!.target.sha, first.base);
      assert.equal(swapped.result!.changes.find(change => change.path === 'added.txt')?.status, 'D');
      assertComparisonLog(services, swapped);
      await vscode.commands.executeCommand('yadif.refresh', scm(services, first.root).sourceControl);
      assertComparisonLog(services, comparison(services, first.root));
      await vscode.commands.executeCommand('yadif.clear', scm(services, first.root).sourceControl);
      assert.equal(services.manager.get(first.root)?.selection, undefined);
      assert.equal(services.manager.get(first.root)?.result, undefined);
      assert.equal(scm(services, first.root).changes.resourceStates.length, 0);
      assert.equal(scm(services, first.root).sourceControl.statusBarCommands?.[0].title, 'Select Base → Select Target');
    });

    await check('multiple repositories keep separate selections and native SCM identity', async () => {
      await services.manager.setSelection(first.root, { base: revision(first.base), target: revision(first.target) });
      await services.manager.setSelection(second.root, { base: revision('HEAD'), target: live('index') });
      assert.equal(comparison(services, first.root).result!.changes.length, 5);
      assert.equal(comparison(services, second.root).result!.changes.length, 2);
      assertComparisonLog(services, comparison(services, first.root));
      assertComparisonLog(services, comparison(services, second.root));
      assert.notEqual(scm(services, first.root).sourceControl, scm(services, second.root).sourceControl);
      assert.notEqual(scm(services, first.root).sourceControl.label, scm(services, second.root).sourceControl.label);
      assert.equal(scm(services, first.root).changes.resourceStates.length, 5);
      assert.equal(scm(services, second.root).changes.resourceStates.length, 2);
    });

    await check('Graph command contexts route real commit endpoints to the matching repository', async () => {
      const context = { id: 'git', rootUri: vscode.Uri.file(second.root) };
      const firstSelection = services.manager.get(first.root)!.selection;
      await vscode.commands.executeCommand('yadif.setBaseFromGraph', context, { id: second.base, subject: 'Base snapshot' });
      let repository = comparison(services, second.root);
      assert.equal(repository.result!.base.kind === 'revision' && repository.result!.base.sha, second.base);
      assert.equal(repository.selection?.target.kind, 'index');
      assert.deepEqual(services.manager.get(first.root)!.selection, firstSelection);
      const toolContext = scm(services, second.root).sourceControl;
      await vscode.commands.executeCommand('yadif.setTargetFromGraph', toolContext, { id: second.target, subject: 'Target snapshot' });
      repository = comparison(services, second.root);
      assert.equal(repository.result!.base.kind === 'revision' && repository.result!.base.sha, second.base);
      assert.equal(repository.result!.target.kind === 'revision' && repository.result!.target.sha, second.target);
      assert.equal(scm(services, second.root).changes.resourceStates.length, 5);
      assertComparisonLog(services, repository);
      await vscode.commands.executeCommand('yadif.setBaseFromGraph', toolContext, { id: second.target, subject: 'Target snapshot' });
      const toolBase = comparison(services, second.root).result!.base;
      assert.equal(toolBase.kind === 'revision' && toolBase.sha, second.target);
      assert.deepEqual(services.manager.get(first.root)!.selection, firstSelection);
    });

    await check('Graph command handlers reject virtual nodes, multiple commits and unresolved commit SHAs', async () => {
      const context = { id: 'git', rootUri: vscode.Uri.file(second.root) };
      const selected = services.manager.get(second.root)!.selection;
      const cases: unknown[][] = [
        [context, { id: 'incoming', subject: 'Incoming Changes' }],
        [context, { id: second.base }, { id: second.target }],
        [context, { id: '0'.repeat(40), subject: 'Missing commit' }],
        [scm(services, second.root).sourceControl, { id: second.base }, { id: second.target }],
        [{ id: 'yadif', rootUri: vscode.Uri.file(second.root) }, { id: second.base }],
      ];
      for (const args of cases) {
        const failures = services.log.entries.filter(entry => entry.event === 'command.failed').length;
        await vscode.commands.executeCommand('yadif.setBaseFromGraph', ...args);
        assert.equal(services.log.entries.filter(entry => entry.event === 'command.failed').length, failures + 1);
        assert.deepEqual(services.manager.get(second.root)!.selection, selected);
      }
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
