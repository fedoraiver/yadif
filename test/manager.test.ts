import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import type { ComparisonManager } from '../src/comparison/comparisonManager';
import { ComparisonResult, ComparisonSelection, head, index, workingTree } from '../src/comparison/types';

class EventEmitter<T> {
  private readonly listeners = new Set<(value: T) => void>();
  readonly event = (listener: (value: T) => void) => {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  };
  fire(value: T): void { this.listeners.forEach(listener => listener(value)); }
  dispose(): void { this.listeners.clear(); }
}

function result(selection: ComparisonSelection, file = 'change.ts'): ComparisonResult {
  return {
    base: selection.base.kind === 'revision' ? { ...selection.base, sha: 'a'.repeat(40) } : selection.base,
    target: selection.target.kind === 'revision' ? { ...selection.target, sha: 'b'.repeat(40) } : selection.target,
    changes: [{ status: 'M', path: file }],
  };
}

type Compare = (root: string, selection: ComparisonSelection, options: { signal: AbortSignal }) => Promise<ComparisonResult>;

function harness(options: {
  roots?: string[];
  saved?: Record<string, unknown>;
  settings?: Record<string, Record<string, unknown>>;
  compare?: Compare;
  discover?: (root: string) => Promise<string | undefined>;
  git?: { repositories: { rootUri: { scheme: string; fsPath: string }; state: { onDidChange: EventEmitter<void>['event'] } }[]; model?: unknown };
} = {}) {
  let roots = options.roots ?? ['/repo-a'];
  let saved = options.saved ?? {};
  const events: { event: string; data?: unknown }[] = [];
  const configEvents = new EventEmitter<unknown>();
  const folderEvents = new EventEmitter<void>();
  const gitOpened = new EventEmitter<unknown>();
  const gitClosed = new EventEmitter<unknown>();
  const disposable = { dispose() {} };
  const file = path.join(__dirname, '../src/comparison/comparisonManager.js');
  const exports = {} as { ComparisonManager: typeof ComparisonManager };
  const context = {
    workspaceState: {
      get: (_key: string, fallback: unknown) => saved ?? fallback,
      update: async (_key: string, value: Record<string, unknown>) => { saved = value; },
    },
  };
  const logger = Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error'].map(level => [
    level, (event: string, data?: unknown) => { events.push({ event, data }); },
  ]));
  const workspace = {
    get workspaceFolders() { return roots.map(root => ({ uri: { scheme: 'file', fsPath: root } })); },
    getConfiguration: (_section: string, uri?: { fsPath: string }) => ({
      get: (key: string, fallback: unknown) => options.settings?.[uri?.fsPath ?? '']?.[key] ?? fallback,
    }),
    onDidChangeWorkspaceFolders: folderEvents.event,
    onDidChangeConfiguration: configEvents.event,
    createFileSystemWatcher: () => ({ ...disposable,
      onDidCreate: () => disposable, onDidChange: () => disposable, onDidDelete: () => disposable,
    }),
  };
  runInNewContext(readFileSync(file, 'utf8'), {
    exports, process, AbortController, setTimeout, clearTimeout,
    require(id: string): unknown {
      if (id === 'node:path') { return path; }
      if (id === 'node:fs/promises') { return { realpath: async (root: string) => root }; }
      if (id === 'vscode') {
        return {
          EventEmitter, workspace, extensions: { getExtension: () => options.git ? { activate: async () => ({
            getAPI: () => ({ git: { path: 'git' }, get repositories() { return options.git!.repositories; },
              onDidOpenRepository: gitOpened.event, onDidCloseRepository: gitClosed.event }),
            get model() { return options.git!.model; },
          }) } : undefined },
          Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
          RelativePattern: class {}, window: { showWarningMessage: () => undefined },
        };
      }
      if (id === '../git/diff') {
        return { compare: options.compare ?? (async (_root: string, selection: ComparisonSelection) => result(selection)) };
      }
      if (id === '../git/repository') { return { discoverRepository: options.discover ?? (async (root: string) => root) }; }
      if (id === '../utils/gitProcess') { return { runGit: async () => Buffer.from('/git-dir'), setGitPath() {} }; }
      if (id === './comparisonState') { return require('../src/comparison/comparisonState'); }
      if (id === '../logging/logger') { return require('../src/logging/logger'); }
      if (id === '../scm/gitParentResolver') { return require('../src/scm/gitParentResolver'); }
      throw new Error(`Unexpected manager dependency: ${id}`);
    },
  }, { filename: file });
  const manager = new exports.ComparisonManager(context as never, logger as never);
  return { manager, events, gitOpened, gitClosed, get saved() { return saved; }, setRoots(value: string[]) { roots = value; } };
}

async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 30; ++attempt) {
    if (condition()) { return; }
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  assert.fail('Expected asynchronous manager operation did not start.');
}

test('manager initializes each new repository with HEAD to Working Tree', async t => {
  const h = harness({ roots: ['/repo-a', '/repo-b'], settings: { '/repo-a': { defaultTarget: 'index' } } });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  assert.equal(h.manager.repositories.length, 2);
  for (const root of ['/repo-a', '/repo-b']) {
    assert.deepEqual(h.manager.get(root)?.selection, { base: head(), target: workingTree() });
    assert.equal(h.manager.get(root)?.result?.changes.length, 1);
    assert.equal(h.manager.get(root)?.loading, false);
  }
});

test('manager restores saved endpoints while disabled or corrupt persistence gets defaults', async t => {
  const saved = { base: workingTree(), target: index() };
  const h = harness({
    roots: ['/repo-a', '/repo-b', '/repo-c'],
    saved: { '/repo-a': saved, '/repo-b': saved, '/repo-c': { base: head() } },
    settings: { '/repo-b': { persistComparison: false } },
  });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  assert.deepEqual(h.manager.get('/repo-a')?.selection, saved);
  for (const root of ['/repo-b', '/repo-c']) {
    assert.deepEqual(h.manager.get(root)?.selection, { base: head(), target: workingTree() });
  }
});

test('persisting, clearing, and restoring one repository preserves other repositories', async t => {
  const h = harness({ roots: ['/repo-a', '/repo-b'] });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  const selected = { base: workingTree(), target: index() };
  await h.manager.setSelection('/repo-b', selected);
  await h.manager.setSelection('/repo-a');
  assert.equal(h.saved['/repo-a'], undefined);
  assert.deepEqual(h.saved['/repo-b'], selected);
  assert.equal(h.manager.get('/repo-a')?.selection, undefined);
  assert.deepEqual(h.manager.get('/repo-b')?.selection, selected);
  const reopened = harness({ roots: ['/repo-b'], saved: h.saved });
  t.after(() => reopened.manager.dispose());
  await reopened.manager.initialize();
  assert.deepEqual(reopened.manager.get('/repo-b')?.selection, selected);
});

test('refresh keeps the last successful comparison visible until the new result is ready', async t => {
  let defer = false;
  let complete: ((value: ComparisonResult) => void) | undefined;
  const h = harness({ compare: async (_root, selection) => {
    if (!defer) { return result(selection, 'previous.ts'); }
    return new Promise(resolve => { complete = resolve; });
  } });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  const previous = h.manager.get('/repo-a')!.result!;
  const snapshots: { loading: boolean; result: ComparisonResult | undefined }[] = [];
  h.manager.onDidChange(() => {
    const entry = h.manager.get('/repo-a')!;
    snapshots.push({ loading: entry.loading, result: entry.result });
  });
  defer = true;
  const pending = h.manager.refresh('/repo-a');
  await until(() => !!complete);
  assert.equal(h.manager.get('/repo-a')!.loading, true);
  assert.equal(h.manager.get('/repo-a')!.result, previous);
  const next = result(h.manager.get('/repo-a')!.selection!, 'updated.ts');
  complete!(next);
  await pending;
  assert.equal(h.manager.get('/repo-a')!.loading, false);
  assert.equal(h.manager.get('/repo-a')!.result, next);
  assert.deepEqual(snapshots, [{ loading: true, result: previous }, { loading: false, result: next }]);
});

test('a failed refresh preserves the last successful comparison and a retry clears the error', async t => {
  let defer = false;
  let file = 'previous.ts';
  let fail: ((error: Error) => void) | undefined;
  const h = harness({ compare: async (_root, selection) => {
    if (!defer) { return result(selection, file); }
    return new Promise((_resolve, reject) => { fail = reject; });
  } });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  const previous = h.manager.get('/repo-a')!.result!;
  defer = true;
  const pending = h.manager.refresh('/repo-a');
  await until(() => !!fail);
  fail!(new Error('Git is temporarily unavailable'));
  await pending;
  assert.equal(h.manager.get('/repo-a')!.result, previous);
  assert.equal(h.manager.get('/repo-a')!.loading, false);
  assert.match(h.manager.get('/repo-a')!.error!, /Git is temporarily unavailable/);
  defer = false;
  file = 'recovered.ts';
  await h.manager.refresh('/repo-a');
  assert.equal(h.manager.get('/repo-a')!.error, undefined);
  assert.equal(h.manager.get('/repo-a')!.result!.changes[0].path, 'recovered.ts');
  assert.equal(h.manager.get('/repo-a')!.loading, false);
});

test('a superseded refresh keeps the previous result and cannot end the newer refresh', async t => {
  const pending: { signal: AbortSignal; resolve: (value: ComparisonResult) => void; selection: ComparisonSelection }[] = [];
  let defer = false;
  const h = harness({ compare: async (_root, selection, options) => {
    if (!defer) { return result(selection, 'previous.ts'); }
    return new Promise(resolve => pending.push({ signal: options.signal, resolve, selection }));
  } });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  const previous = h.manager.get('/repo-a')!.result!;
  defer = true;
  const older = h.manager.refresh('/repo-a');
  await until(() => pending.length === 1);
  const newer = h.manager.refresh('/repo-a');
  await until(() => pending.length === 2);
  assert.equal(pending[0].signal.aborted, true);
  pending[0].resolve(result(pending[0].selection, 'superseded.ts'));
  await older;
  assert.equal(h.manager.get('/repo-a')!.result, previous);
  assert.equal(h.manager.get('/repo-a')!.loading, true);
  pending[1].resolve(result(pending[1].selection, 'updated.ts'));
  await newer;
  assert.equal(h.manager.get('/repo-a')!.result!.changes[0].path, 'updated.ts');
  assert.equal(h.manager.get('/repo-a')!.loading, false);
  assert.equal(h.manager.get('/repo-a')!.error, undefined);
});

test('a superseded comparison is aborted and cannot overwrite the newer result', async t => {
  const pending: { signal: AbortSignal; resolve: (value: ComparisonResult) => void; selection: ComparisonSelection }[] = [];
  let defer = false;
  const h = harness({ compare: async (_root, selection, options) => {
    if (!defer) { return result(selection); }
    return new Promise(resolve => pending.push({ signal: options.signal, resolve, selection }));
  } });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  defer = true;
  const older = h.manager.setSelection('/repo-a', { base: head(), target: index() });
  await until(() => pending.length === 1);
  assert.equal(h.manager.get('/repo-a')?.result, undefined);
  const newer = h.manager.setSelection('/repo-a', { base: workingTree(), target: head() });
  await until(() => pending.length === 2);
  assert.equal(pending[0].signal.aborted, true);
  pending[1].resolve(result(pending[1].selection, 'new.ts'));
  await newer;
  pending[0].resolve(result(pending[0].selection, 'old.ts'));
  await older;
  assert.equal(h.manager.get('/repo-a')?.result?.changes[0].path, 'new.ts');
  assert.equal(h.manager.get('/repo-a')?.loading, false);
  assert.ok(h.events.some(event => event.event === 'comparison.cancelled'));
});

test('clearing a comparison removes the visible result and ignores an in-flight refresh', async t => {
  let defer = false;
  let complete: ((value: ComparisonResult) => void) | undefined;
  let signal: AbortSignal | undefined;
  const h = harness({ compare: async (_root, selection, options) => {
    if (!defer) { return result(selection); }
    signal = options.signal;
    return new Promise(resolve => { complete = resolve; });
  } });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  const previous = h.manager.get('/repo-a')!.result!;
  defer = true;
  const pending = h.manager.refresh('/repo-a');
  await until(() => !!complete);
  await h.manager.setSelection('/repo-a');
  assert.equal(signal!.aborted, true);
  assert.equal(h.manager.get('/repo-a')!.selection, undefined);
  assert.equal(h.manager.get('/repo-a')!.result, undefined);
  assert.equal(h.manager.get('/repo-a')!.loading, false);
  complete!(previous);
  await pending;
  assert.equal(h.manager.get('/repo-a')!.result, undefined);
  assert.equal(h.manager.get('/repo-a')!.loading, false);
});

test('removing a repository aborts its pending comparison and ignores late completion', async t => {
  let complete: ((value: ComparisonResult) => void) | undefined;
  let signal: AbortSignal | undefined;
  let defer = false;
  const selection = { base: head(), target: workingTree() };
  const h = harness({ compare: async (_root, requested, options) => {
    if (!defer) { return result(requested); }
    signal = options.signal;
    return new Promise(resolve => { complete = resolve; });
  } });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  defer = true;
  const pending = h.manager.refresh('/repo-a');
  await until(() => !!complete);
  h.setRoots([]);
  await h.manager.discover();
  assert.equal(signal?.aborted, true);
  complete!(result(selection, 'late.ts'));
  await pending;
  assert.equal(h.manager.repositories.length, 0);
  assert.equal(h.manager.get('/repo-a'), undefined);
});

test('discovery and comparison failures remain isolated to the affected repository', async t => {
  const h = harness({
    roots: ['/repo-a', '/repo-b', '/missing'],
    discover: async root => { if (root === '/missing') { throw new Error('Cannot read repository'); } return root; },
    compare: async (root, selection) => { if (root === '/repo-b') { throw new Error('Commit does not exist'); } return result(selection); },
  });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  assert.match(h.manager.discoveryError ?? '', /Cannot read repository/);
  assert.equal(h.manager.get('/missing'), undefined);
  assert.equal(h.manager.get('/repo-a')?.result?.changes.length, 1);
  assert.equal(h.manager.get('/repo-a')?.error, undefined);
  assert.match(h.manager.get('/repo-b')?.error ?? '', /Commit does not exist/);
  assert.equal(h.manager.get('/repo-b')?.loading, false);
});

function gitRepository(root: string) {
  return { rootUri: { scheme: 'file', fsPath: root }, state: { onDidChange: new EventEmitter<void>().event } };
}

function gitControl(root: string) {
  return { id: 'git', label: 'Git', rootUri: { scheme: 'file', fsPath: root }, createResourceGroup() {}, dispose() {} };
}

test('Git parent availability follows open, close, and reopen events without resetting comparisons', async t => {
  const root = '/repo-a';
  const git = { repositories: [] as ReturnType<typeof gitRepository>[],
    model: { repositories: [] as { root: string; sourceControl: ReturnType<typeof gitControl> }[] } };
  const h = harness({ git });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  assert.equal(h.manager.getGitParent(root), undefined);
  assert.equal(h.manager.gitParentError, undefined);
  const selection = { base: workingTree(), target: index() };
  await h.manager.setSelection(root, selection);
  const comparison = h.manager.get(root)?.result;

  const original = gitControl(root);
  git.repositories = [gitRepository(root)];
  git.model.repositories = [{ root, sourceControl: original }];
  h.gitOpened.fire(undefined);
  await until(() => Object.is(h.manager.getGitParent(root), original));
  assert.equal(h.manager.get(root)?.result, comparison);
  assert.deepEqual(h.manager.get(root)?.selection, selection);

  git.repositories = [];
  h.gitClosed.fire(gitRepository(root));
  assert.equal(h.manager.getGitParent(root), undefined);
  await until(() => h.manager.getGitParent(root) === undefined);
  assert.equal(h.manager.get(root)?.result, comparison);
  assert.equal(h.manager.gitParentError, undefined);

  const reopened = gitControl(root);
  git.repositories = [gitRepository(root)];
  git.model.repositories = [{ root, sourceControl: reopened }];
  h.gitOpened.fire(undefined);
  await until(() => Object.is(h.manager.getGitParent(root), reopened));
  assert.equal(h.manager.get(root)?.result, comparison);
  assert.deepEqual(h.manager.get(root)?.selection, selection);
});

test('unsupported Git parent association reports setup guidance while comparisons stay available', async t => {
  const root = '/repo-a';
  const h = harness({ git: { repositories: [gitRepository(root)], model: {} } });
  t.after(() => h.manager.dispose());
  await h.manager.initialize();
  assert.equal(h.manager.getGitParent(root), undefined);
  assert.match(h.manager.gitParentError ?? '', /Update Yadif for your VS Code version/);
  assert.equal(h.manager.get(root)?.result?.changes.length, 1);
  assert.equal(h.manager.get(root)?.error, undefined);
});
