import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import type { registerComparisonCommands } from '../src/comparison/comparisonCommands';
import type { ContentDescriptor } from '../src/git/contentProvider';
import type { ComparisonResult, ComparisonSelection, Endpoint, FileChange, RepositoryComparison } from '../src/comparison/types';

class Uri {
  constructor(readonly scheme: string, readonly path: string, readonly query = '') {}
  get fsPath() { return this.path; }
  static file(filePath: string) { return new Uri('file', filePath); }
  toString() { return `${this.scheme}:${this.path}?${this.query}`; }
}

class TextDiff {
  constructor(readonly original: Uri, readonly modified: Uri) {}
}

interface Tab {
  input: TextDiff;
  label: string;
  scroll: number;
  selection: string;
}

interface Group {
  viewColumn: number;
  tabs: Tab[];
  activeTab?: Tab;
}

function result(): ComparisonResult {
  return {
    base: { kind: 'revision', label: 'HEAD', ref: 'HEAD', sha: 'a'.repeat(40) },
    target: { kind: 'workingTree', label: 'Working Tree' },
    changes: [{ status: 'M', path: 'first.ts' }, { status: 'M', path: 'second.ts' }],
  };
}

function harness() {
  const repositories: RepositoryComparison[] = ['one', 'two'].map(name => ({
    root: path.resolve(name), name, loading: false, result: result(),
  }));
  const handlers = new Map<string, (...args: unknown[]) => Promise<void>>();
  const fileArguments = new Map<object, { root: string; change: FileChange }>();
  const rootArguments = new Map<object, string>();
  const controls = new Map<string, { sourceControl: object; parent: { id: string; rootUri: Uri } }>();
  const picks: { items: unknown[]; title: string }[] = [];
  const selections: { root: string; selection: ComparisonSelection }[] = [];
  let selectedSide: 'base' | 'target' | undefined;
  let pickedEndpoint: Endpoint | undefined;
  const calls: { command: string; args: unknown[] }[] = [];
  const logs: { event: string; data?: unknown }[] = [];
  const readUris = new Set<string>();
  const virtualRequests: { descriptor: ContentDescriptor; generation: number }[] = [];
  const groups: Group[] = [{ viewColumn: 1, tabs: [] }, { viewColumn: 2, tabs: [] }];
  const closedTabs: Tab[] = [];
  const tabGroups = {
    all: groups, activeTabGroup: groups[0],
    close: async (tab: Tab) => {
      closedTabs.push(tab);
      for (const group of groups) {
        const index = group.tabs.indexOf(tab);
        if (index !== -1) {
          group.tabs.splice(index, 1);
          if (group.activeTab === tab) { group.activeTab = group.tabs[0]; }
          return true;
        }
      }
      return false;
    },
  };
  const execute = async (command: string, ...args: unknown[]): Promise<void> => {
    const handler = handlers.get(command);
    if (handler) { await handler(...args); return; }
    calls.push({ command, args });
    if (command === 'vscode.diff') {
      const [original, modified] = args as [Uri, Uri];
      const options = args[3] as { viewColumn?: number };
      const group = groups.find(candidate => candidate.viewColumn === options.viewColumn) ?? tabGroups.activeTabGroup;
      let tab = group.tabs.find(candidate => candidate.input.original.toString() === original.toString() &&
        candidate.input.modified.toString() === modified.toString());
      if (!tab) {
        tab = { input: new TextDiff(original, modified), label: args[2] as string, scroll: 0, selection: '' };
        group.tabs.push(tab);
      }
      group.activeTab = tab;
      tabGroups.activeTabGroup = group;
      readUris.add(original.toString());
      readUris.add(modified.toString());
    }
  };
  const file = path.join(__dirname, '../src/comparison/comparisonCommands.js');
  const exports = {} as { registerComparisonCommands: typeof registerComparisonCommands };
  runInNewContext(readFileSync(file, 'utf8'), {
    exports, process,
    require(id: string): unknown {
      if (id === 'vscode') {
        return {
          Uri, TabInputTextDiff: TextDiff,
          commands: {
            registerCommand: (id: string, handler: (...args: unknown[]) => Promise<void>) => {
              handlers.set(id, handler);
              return { dispose: () => handlers.delete(id) };
            },
            executeCommand: execute,
          },
          window: {
            tabGroups, showErrorMessage() {}, showInformationMessage() {},
            showQuickPick: async (items: { side?: 'base' | 'target' }[], options: { title: string }) => {
              picks.push({ items, title: options.title });
              return items.find(item => item.side === selectedSide);
            },
          },
        };
      }
      if (id === 'node:path') { return path; }
      if (id === 'node:fs/promises') { return { realpath: async (root: string) => root }; }
      if (id === '../git/revisions') { return { resolveEndpoint: async (_root: string, endpoint: Endpoint) =>
        endpoint.kind === 'revision' ? { ...endpoint, sha: endpoint.ref } : endpoint }; }
      if (id === './revisionPicker') { return { pickEndpoint: async () => pickedEndpoint }; }
      if (id === './comparisonState') { return require('../src/comparison/comparisonState'); }
      if (id === './diffSides') { return require('../src/comparison/diffSides'); }
      if (id === './types') { return require('../src/comparison/types'); }
      if (id === './graphSelection') { return require('../src/comparison/graphSelection'); }
      if (id === '../logging/logger') { return require('../src/logging/logger'); }
      throw new Error(`Unexpected command dependency: ${id}`);
    },
  }, { filename: file });
  const manager = {
    repositories, get: (root: string) => repositories.find(repo => repo.root === root),
    config: () => ({ get: (_key: string, fallback: unknown) => fallback }),
    setSelection: async (root: string, selection: ComparisonSelection) => {
      selections.push({ root, selection });
      repositories.find(repo => repo.root === root)!.selection = selection;
    },
  };
  const provider = {
    fileFromArgument: (argument: object) => fileArguments.get(argument),
    rootFromArgument: (argument: object) => fileArguments.get(argument)?.root ?? rootArguments.get(argument),
    get: (root: string) => controls.get(root),
  };
  const content = {
    uri: (descriptor: ContentDescriptor, generation: number) => {
      virtualRequests.push({ descriptor, generation });
      return new Uri('yadif', `/${descriptor.path}`, JSON.stringify({ ...descriptor, generation }));
    },
  };
  const logger = Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error'].map(level => [
    level, (event: string, data?: unknown) => logs.push({ event, data }),
  ]));
  exports.registerComparisonCommands({ subscriptions: [] } as never, manager as never,
    provider as never, content as never, logger as never);
  const resource = (repo: RepositoryComparison, name = 'first.ts'): object => {
    const change = repo.result!.changes.find(candidate => candidate.path === name)!;
    const argument = {};
    fileArguments.set(argument, { root: repo.root, change });
    return argument;
  };
  const control = (repo: RepositoryComparison): object => {
    const current = controls.get(repo.root);
    if (current) { return current.sourceControl; }
    const argument = {};
    rootArguments.set(argument, repo.root);
    controls.set(repo.root, { sourceControl: argument, parent: { id: 'git', rootUri: Uri.file(repo.root) } });
    return argument;
  };
  const chooseEndpoint = (side: 'base' | 'target', endpoint: Endpoint) => { selectedSide = side; pickedEndpoint = endpoint; };
  return { repositories, calls, logs, readUris, virtualRequests, tabGroups, closedTabs, execute, resource, control,
    chooseEndpoint, picks, selections };
}

function descriptor(uri: Uri): ContentDescriptor & { generation: number } {
  assert.equal(uri.scheme, 'yadif');
  return JSON.parse(uri.query);
}

test('clicking the active diff again does not reopen it or reset its view state', async () => {
  const h = harness();
  const resource = h.resource(h.repositories[0]);
  await h.execute('yadif.openDiff', resource);
  const active = h.tabGroups.activeTabGroup.activeTab!;
  active.scroll = 200;
  active.selection = 'line 17';
  await h.execute('yadif.openDiff', resource);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].command, 'vscode.diff');
  assert.equal(h.calls[0].args[2], 'first.ts');
  assert.equal(h.tabGroups.activeTabGroup.activeTab, active);
  assert.equal(active.scroll, 200);
  assert.equal(active.selection, 'line 17');
  assert.equal(h.readUris.size, 2);
  assert.equal(h.logs.filter(entry => entry.event === 'diff.reused').length, 1);
  assert.equal(h.logs.filter(entry => entry.event === 'diff.open').length, 1);
});

test('a Working Tree target keeps its real editable URI after comparison refresh', async () => {
  const h = harness();
  const repository = h.repositories[0];
  await h.execute('yadif.openDiff', h.resource(repository));
  const [original, target] = h.calls[0].args as [Uri, Uri];
  assert.equal(descriptor(original).generation, 0);
  assert.equal(target.scheme, 'file');
  assert.equal(target.path, path.join(repository.root, 'first.ts'));
  repository.result = result();
  await h.execute('yadif.openDiff', h.resource(repository));
  assert.equal(h.calls.length, 1);
  assert.equal(h.tabGroups.activeTabGroup.activeTab!.input.modified.toString(), target.toString());
  assert.equal(h.readUris.size, 2);
  assert.ok(h.virtualRequests.every(request => request.descriptor.endpoint.kind === 'revision'));
  await h.execute('yadif.openDiff', h.resource(repository));
  assert.equal(h.calls.length, 1);
});

test('a legacy diff is replaced once to apply a filename-only title using unchanged content URIs', async () => {
  const h = harness();
  const resource = h.resource(h.repositories[0]);
  await h.execute('yadif.openDiff', resource);
  const existing = h.tabGroups.activeTabGroup.activeTab!;
  existing.label = 'first.ts (HEAD ↔ Working Tree)';
  await h.execute('yadif.openDiff', resource);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.closedTabs, [existing]);
  assert.equal(h.tabGroups.activeTabGroup.activeTab?.label, 'first.ts');
  assert.equal(h.calls[1].args[2], 'first.ts');
  assert.equal((h.calls[0].args[1] as Uri).toString(), (h.calls[1].args[1] as Uri).toString());
  assert.equal(h.readUris.size, 2);
  await h.execute('yadif.openDiff', resource);
  assert.equal(h.calls.length, 2);
});

test('a Working Tree base remains a readonly snapshot while the target is the stable working file', async () => {
  const h = harness();
  const repository = h.repositories[0];
  repository.result!.base = { kind: 'workingTree', label: 'Working Tree' };
  await h.execute('yadif.openDiff', h.resource(repository));
  const [originalBase, originalTarget] = h.calls[0].args as [Uri, Uri];
  assert.ok(descriptor(originalBase).generation > 0);
  assert.equal(descriptor(originalBase).endpoint.kind, 'workingTree');
  assert.equal(originalTarget.scheme, 'file');
  await h.execute('yadif.openDiff', h.resource(repository));
  assert.equal(h.calls.length, 1);
  repository.result = { ...repository.result!, changes: [...repository.result!.changes] };
  await h.execute('yadif.openDiff', h.resource(repository));
  const [refreshedBase, refreshedTarget] = h.calls[1].args as [Uri, Uri];
  assert.notEqual(descriptor(originalBase).generation, descriptor(refreshedBase).generation);
  assert.equal(refreshedTarget.toString(), originalTarget.toString());
});

test('different files and repositories keep independent diff identities', async () => {
  const h = harness();
  const [first, second] = h.repositories;
  await h.execute('yadif.openDiff', h.resource(first));
  await h.execute('yadif.openDiff', h.resource(first, 'second.ts'));
  await h.execute('yadif.openDiff', h.resource(second));
  const [originalBase, originalTarget] = h.calls[0].args as [Uri, Uri];
  const [otherFileBase, otherFileTarget] = h.calls[1].args as [Uri, Uri];
  const [otherRepoBase, otherRepoTarget] = h.calls[2].args as [Uri, Uri];
  assert.equal(h.calls.length, 3);
  assert.equal(descriptor(originalBase).root, descriptor(otherFileBase).root);
  assert.notEqual(descriptor(originalBase).path, descriptor(otherFileBase).path);
  assert.notEqual(descriptor(originalBase).root, descriptor(otherRepoBase).root);
  assert.notEqual(originalTarget.path, otherFileTarget.path);
  assert.notEqual(originalTarget.path, otherRepoTarget.path);
  assert.equal(h.logs.filter(entry => entry.event === 'command.failed').length, 0);
});

test('an existing diff in another group is focused using the same content URIs', async () => {
  const h = harness();
  const resource = h.resource(h.repositories[0]);
  await h.execute('yadif.openDiff', resource);
  const existing = h.tabGroups.activeTabGroup.activeTab!;
  existing.scroll = 80;
  h.tabGroups.activeTabGroup = h.tabGroups.all[1];
  await h.execute('yadif.openDiff', resource);
  assert.equal(h.calls.length, 2);
  assert.equal((h.calls[1].args[3] as { viewColumn: number }).viewColumn, 1);
  assert.equal(h.tabGroups.activeTabGroup.activeTab, existing);
  assert.equal(existing.scroll, 80);
  assert.equal(h.readUris.size, 2);
});

test('single-file and Multi Diff commands share readonly base versions and real Working Tree targets', async () => {
  const h = harness();
  const repository = h.repositories[0];
  repository.result!.base = { kind: 'index', label: 'Index' };
  await h.execute('yadif.openDiff', h.resource(repository));
  const [singleBase, singleTarget] = h.calls[0].args as [Uri, Uri];
  await h.execute('yadif.openAll', h.control(repository));
  const resources = h.calls[1].args[1] as [Uri, Uri, Uri][];
  const first = resources.find(([label]) => label.path === path.join(repository.root, 'first.ts'))!;
  assert.equal(first[1].toString(), singleBase.toString());
  assert.equal(first[2].toString(), singleTarget.toString());
  assert.equal(first[2].scheme, 'file');
  await h.execute('yadif.openAll', h.control(repository));
  const repeated = h.calls[2].args[1] as [Uri, Uri, Uri][];
  assert.deepEqual(repeated.map(resource => resource.map(uri => uri.toString())),
    resources.map(resource => resource.map(uri => uri.toString())));
  repository.result = { ...repository.result!, changes: [...repository.result!.changes] };
  await h.execute('yadif.openAll', h.control(repository));
  const refreshed = h.calls[3].args[1] as [Uri, Uri, Uri][];
  assert.notEqual(refreshed[0][1].toString(), resources[0][1].toString());
  assert.equal(refreshed[0][2].toString(), resources[0][2].toString());
});

test('only present Working Tree targets open as editable files for every status', async () => {
  const h = harness();
  const repository = h.repositories[0];
  const statuses: FileChange['status'][] = ['M', 'A', 'D', 'R', 'C', 'U', 'T', 'X'];
  repository.result!.changes = statuses.map(status => ({
    status, path: `${status}.ts`, ...(['R', 'C'].includes(status) ? { oldPath: `old-${status}.ts` } : {}),
  }));
  for (const change of repository.result!.changes) {
    await h.execute('yadif.openDiff', h.resource(repository, change.path));
    const [left, right] = h.calls.at(-1)!.args as [Uri, Uri];
    assert.equal(left.scheme, 'yadif');
    if (change.status === 'D') {
      assert.equal(descriptor(right).empty, true);
    } else {
      assert.equal(right.scheme, 'file');
      assert.equal(right.path, path.join(repository.root, change.path));
    }
    assert.equal(descriptor(left).empty, change.status === 'A' || change.status === 'U');
    assert.equal(descriptor(left).path, change.oldPath ?? change.path);
  }
  await h.execute('yadif.openAll', h.control(repository));
  const resources = h.calls.at(-1)!.args[1] as [Uri, Uri | undefined, Uri | undefined][];
  for (const change of repository.result!.changes) {
    const resource = resources.find(([label]) => label.path === path.join(repository.root, change.path))!;
    assert.equal(resource[1] === undefined, change.status === 'A' || change.status === 'U');
    assert.equal(resource[2] === undefined, change.status === 'D');
    if (resource[1]) { assert.equal(resource[1].scheme, 'yadif'); }
    if (resource[2]) { assert.equal(resource[2].scheme, 'file'); }
  }
  assert.equal(h.logs.filter(entry => entry.event === 'command.failed').length, 0);
});

test('Index and revision targets stay readonly virtual files in single and Multi Diff', async () => {
  for (const target of [
    { kind: 'index' as const, label: 'Index' },
    { kind: 'revision' as const, ref: 'HEAD', label: 'HEAD', sha: 'b'.repeat(40) },
  ]) {
    const h = harness();
    const repository = h.repositories[0];
    repository.result!.target = target;
    await h.execute('yadif.openDiff', h.resource(repository));
    const [left, right] = h.calls[0].args as [Uri, Uri];
    assert.equal(left.scheme, 'yadif');
    assert.equal(descriptor(right).endpoint.kind, target.kind);
    await h.execute('yadif.openAll', h.control(repository));
    const resources = h.calls[1].args[1] as [Uri, Uri, Uri][];
    assert.ok(resources.every(([, , modified]) => modified.scheme === 'yadif'));
  }
});

test('endpoint summary edits the selected tool repository without a second repository picker', async () => {
  const h = harness();
  const [, repository] = h.repositories;
  repository.selection = {
    base: { kind: 'revision', ref: 'HEAD', label: 'HEAD' },
    target: { kind: 'workingTree', label: 'Working Tree' },
  };
  h.chooseEndpoint('base', { kind: 'revision', ref: 'feature', label: 'feature' });
  await h.execute('yadif.editEndpoints', h.control(repository));
  assert.equal(h.picks.length, 1);
  assert.equal(h.picks[0].title, 'yadif: Edit Comparison Endpoints');
  assert.deepEqual(JSON.parse(JSON.stringify(h.picks[0].items)), [
    { label: 'Base', description: 'HEAD', side: 'base' },
    { label: 'Target', description: 'Working Tree', side: 'target' },
  ]);
  assert.equal(h.selections.length, 1);
  assert.equal(h.selections[0].root, repository.root);
  assert.equal(h.selections[0].selection.base.label, 'feature');
  assert.equal(h.selections[0].selection.target.kind, 'workingTree');
  assert.equal(h.repositories[0].selection, undefined);
});

test('Graph commands accept only an owned Tool provider as an alias for its actual Git parent', async () => {
  const h = harness();
  const [, repository] = h.repositories;
  repository.selection = {
    base: { kind: 'revision', ref: 'HEAD', label: 'HEAD' },
    target: { kind: 'workingTree', label: 'Working Tree' },
  };
  const sha = 'c'.repeat(40);
  await h.execute('yadif.setBaseFromGraph', h.control(repository), { id: sha, subject: 'Commit' });
  assert.equal(h.selections.length, 1);
  assert.equal(h.selections[0].root, repository.root);
  assert.equal(h.selections[0].selection.base.kind === 'revision' && h.selections[0].selection.base.ref, sha);
  assert.equal(h.selections[0].selection.target.kind, 'workingTree');
  for (const invalid of [{ id: 'yadif', rootUri: Uri.file(repository.root) }, h.resource(repository)]) {
    await h.execute('yadif.setBaseFromGraph', invalid, { id: sha });
  }
  assert.equal(h.selections.length, 1);
  assert.equal(h.logs.filter(entry => entry.event === 'command.failed').length, 2);
});
