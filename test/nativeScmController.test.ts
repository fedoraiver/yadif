import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import type * as vscode from 'vscode';
import type { NativeScmController } from '../src/scm/nativeScmController';
import type { ScmDecorations } from '../src/scm/scmDecorations';
import type { GitHistoryBridge } from '../src/scm/gitHistoryBridge';
import { RepositoryComparison } from '../src/comparison/types';

class EventEmitter<T> {
  private readonly listeners = new Set<(value: T) => void>();
  readonly event = (listener: (value: T) => void) => {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  };
  fire(value: T): void { this.listeners.forEach(listener => listener(value)); }
  dispose(): void { this.listeners.clear(); }
  get count(): number { return this.listeners.size; }
}

class Uri {
  constructor(readonly scheme: string, readonly fsPath: string, readonly query = '') {}
  static file(fsPath: string): Uri { return new Uri('file', fsPath); }
  static joinPath(base: Uri, ...parts: string[]): Uri { return new Uri(base.scheme, path.join(base.fsPath, ...parts)); }
  with(change: { scheme?: string; query?: string }): Uri {
    return new Uri(change.scheme ?? this.scheme, this.fsPath, change.query ?? this.query);
  }
  toString(): string { return `${this.scheme}:${this.fsPath}${this.query ? `?${this.query}` : ''}`; }
}

function history(root: string) {
  const current = new EventEmitter<void>();
  const refs = new EventEmitter<vscode.SourceControlHistoryItemRefsChangeEvent>();
  const items = [{ id: `${root}-commit`, parentIds: [], subject: 'Real Git commit', message: 'Real Git commit' }];
  const state = { current: { id: `refs/heads/${path.basename(root)}`, name: path.basename(root), revision: items[0].id } };
  const source: vscode.SourceControlHistoryProvider = {
    get currentHistoryItemRef() { return state.current; },
    currentHistoryItemRemoteRef: undefined,
    currentHistoryItemBaseRef: undefined,
    onDidChangeCurrentHistoryItemRefs: current.event,
    onDidChangeHistoryItemRefs: refs.event,
    provideHistoryItemRefs() { return [this.currentHistoryItemRef!]; },
    provideHistoryItems() { assert.equal(this, source); return items; },
    provideHistoryItemChanges() { return []; },
    resolveHistoryItem() { return items[0]; },
    resolveHistoryItemChatContext() { return ''; },
    resolveHistoryItemChangeRangeChatContext() { return ''; },
    resolveHistoryItemRefsCommonAncestor() { return items[0].id; },
  };
  return { source, state, current, refs, items };
}

function parent(root: string) {
  const gitHistory = history(root);
  return { id: 'git', rootUri: Uri.file(root), disposed: new EventEmitter<void>(),
    historyProvider: gitHistory.source as vscode.SourceControlHistoryProvider | undefined, history: gitHistory };
}

type FakeParent = ReturnType<typeof parent>;
interface FakeControl {
  id: string;
  label: string;
  parent: FakeParent;
  inputBox: { visible: boolean; enabled: boolean };
  count?: number;
  historyProvider?: vscode.SourceControlHistoryProvider;
  statusBarCommands?: vscode.Command[];
  historyAssignments: (vscode.SourceControlHistoryProvider | undefined)[];
  initialRefs: (vscode.SourceControlHistoryItemRef | undefined)[];
  disposed: boolean;
  groups: { id: string; label: string; resourceStates: vscode.SourceControlResourceState[];
    updates: vscode.SourceControlResourceState[][]; disposed: boolean }[];
}

function harness(proposedApi = true) {
  const controls: FakeControl[] = [];
  const repositories: RepositoryComparison[] = [];
  const parents = new Map<string, FakeParent>();
  const registrations: { disposed: boolean }[] = [];
  const errors: string[] = [];
  let badgesEnabled = true;
  const api = {
    EventEmitter, Uri,
    ThemeIcon: class { constructor(readonly id: string, readonly color?: unknown) {} },
    ThemeColor: class { constructor(readonly id: string) {} },
    FileDecoration: class {
      propagate?: boolean;
      constructor(readonly badge: string, readonly tooltip: string, readonly color: { id: string }) {}
    },
    workspace: { getConfiguration: () => ({ get: () => badgesEnabled }) },
    window: {
      showErrorMessage: (message: string) => { errors.push(message); },
      registerFileDecorationProvider: () => {
        const registration = { disposed: false, dispose() { this.disposed = true; } };
        registrations.push(registration);
        return registration;
      },
    },
    scm: { createSourceControl: (id: string, label: string, rootUri: unknown, iconPath: unknown, isHidden: boolean, owner: FakeParent) => {
      assert.equal(rootUri, undefined);
      assert.equal(iconPath, undefined);
      assert.equal(isHidden, false);
      assert.ok(owner);
      if (!proposedApi) { throw new Error('Proposed API is disabled'); }
      let assignedHistory: vscode.SourceControlHistoryProvider | undefined;
      let historySubscription: vscode.Disposable | undefined;
      const control = {
        id, label, parent: owner, inputBox: { visible: true, enabled: true }, disposed: false,
        onDidDisposeParent: owner.disposed.event,
        historyAssignments: [] as (vscode.SourceControlHistoryProvider | undefined)[],
        initialRefs: [] as (vscode.SourceControlHistoryItemRef | undefined)[],
        get historyProvider() { return assignedHistory; },
        set historyProvider(provider: vscode.SourceControlHistoryProvider | undefined) {
          historySubscription?.dispose();
          assignedHistory = provider;
          this.historyAssignments.push(provider);
          if (provider) {
            historySubscription = provider.onDidChangeCurrentHistoryItemRefs(() => {
              assert.equal(this.historyProvider, provider);
              this.initialRefs.push(provider.currentHistoryItemRef);
            });
          }
        },
        groups: [] as FakeControl['groups'],
        createResourceGroup(groupId: string, groupLabel: string) {
          let resources: vscode.SourceControlResourceState[] = [];
          const group = {
            id: groupId, label: groupLabel,
            updates: [] as vscode.SourceControlResourceState[][],
            get resourceStates() { return resources; },
            set resourceStates(value: vscode.SourceControlResourceState[]) {
              resources = value;
              this.updates.push(value);
            },
            disposed: false, dispose() { this.disposed = true; },
          };
          this.groups.push(group);
          return group;
        },
        dispose() { this.disposed = true; historySubscription?.dispose(); },
      };
      controls.push(control);
      return control;
    } },
  };
  const decorationExports = {} as { ScmDecorations: typeof ScmDecorations };
  const decorationFile = path.join(__dirname, '../src/scm/scmDecorations.js');
  runInNewContext(readFileSync(decorationFile, 'utf8'), {
    exports: decorationExports,
    require(id: string): unknown {
      if (id === 'vscode') { return api; }
      if (id === 'node:crypto') { return require('node:crypto'); }
      throw new Error(`Unexpected decoration dependency: ${id}`);
    },
  }, { filename: decorationFile });
  const historyExports = {} as { GitHistoryBridge: typeof GitHistoryBridge };
  const historyFile = path.join(__dirname, '../src/scm/gitHistoryBridge.js');
  runInNewContext(readFileSync(historyFile, 'utf8'), {
    exports: historyExports,
    require(id: string): unknown {
      if (id === 'vscode') { return api; }
      if (id === '../logging/logger') { return require('../src/logging/logger'); }
      throw new Error(`Unexpected history dependency: ${id}`);
    },
  }, { filename: historyFile });
  const exports = {} as { NativeScmController: typeof NativeScmController };
  const file = path.join(__dirname, '../src/scm/nativeScmController.js');
  runInNewContext(readFileSync(file, 'utf8'), {
    exports,
    require(id: string): unknown {
      if (id === 'vscode') { return api; }
      if (id === './scmDecorations') { return decorationExports; }
      if (id === './scmModel') { return require('../src/scm/scmModel'); }
      if (id === './gitHistoryBridge') { return historyExports; }
      if (id === './comparisonSummary') { return require('../src/scm/comparisonSummary'); }
      if (id === '../logging/logger') { return require('../src/logging/logger'); }
      throw new Error(`Unexpected SCM dependency: ${id}`);
    },
  }, { filename: file });
  const manager = { repositories, gitParentError: undefined as string | undefined,
    getGitParent: (root: string) => parents.get(root) };
  const controller = new exports.NativeScmController(manager as never, Uri.file(path.resolve('.')) as unknown as vscode.Uri);
  return { controller, repositories, parents, manager, controls, registrations, errors,
    add(repo: RepositoryComparison) { repositories.push(repo); parents.set(repo.root, parent(repo.root)); },
    setBadges(enabled: boolean) { badgesEnabled = enabled; },
  };
}

function repository(name: string): RepositoryComparison {
  return {
    root: path.resolve(name), name, loading: false,
    selection: { base: { kind: 'revision', ref: 'HEAD', label: 'HEAD' }, target: { kind: 'workingTree', label: 'Working Tree' } },
    result: {
      base: { kind: 'revision', ref: 'HEAD', label: 'HEAD', sha: 'a'.repeat(40) },
      target: { kind: 'workingTree', label: 'Working Tree' },
      changes: [{ status: 'M', path: 'file.ts' }],
    },
  };
}

test('SCM associates independent Yadif Tool providers with native Git parents and isolated file badges', () => {
  const h = harness();
  h.add(repository('one'));
  h.add(repository('two'));
  h.controller.refresh();
  assert.equal(h.controls.length, 2);
  assert.equal(h.registrations.length, 1);
  for (const repo of h.repositories) {
    const entry = h.controller.get(repo.root)!;
    assert.equal(entry.sourceControl.id, 'yadif');
    assert.equal(entry.sourceControl.label, `Yadif Tool · ${repo.name}`);
    assert.equal(entry.parent, h.parents.get(repo.root));
    assert.equal(h.controls.find(control => Object.is(control, entry.sourceControl))?.parent, h.parents.get(repo.root));
    assert.equal(entry.sourceControl.inputBox.visible, false);
    assert.equal(entry.sourceControl.inputBox.enabled, false);
    assert.equal(entry.changes.id, 'changes');
    assert.equal(entry.changes.resourceStates.length, 1);
    assert.equal(entry.sourceControl.count, 1);
    assert.equal(h.controller.rootFromArgument(entry.sourceControl), repo.root);
    assert.equal(h.controller.rootFromArgument(entry.changes), repo.root);
    const resource = entry.changes.resourceStates[0];
    assert.equal(resource.command?.command, 'yadif.openDiff');
    assert.equal(resource.command?.arguments?.[0], resource);
    assert.equal(h.controller.rootFromArgument(resource), repo.root);
    assert.equal(h.controller.fileFromArgument(resource)?.change, repo.result!.changes[0]);
    assert.equal(resource.resourceUri.scheme, 'yadif-scm');
    assert.equal(resource.resourceUri.fsPath, path.join(repo.root, 'file.ts'));
    assert.equal(resource.decorations?.iconPath, undefined);
    assert.equal(resource.decorations?.light, undefined);
    assert.equal(resource.decorations?.dark, undefined);
    assert.equal(h.controller.decorations.provideFileDecoration(resource.resourceUri)?.badge, 'M');
  }
  assert.equal(h.controller.rootFromArgument({ id: 'yadif' }), undefined);
  assert.equal(h.controller.fileFromArgument({}), undefined);
  h.controller.dispose();
  assert.ok(h.controls.every(control => control.disposed && control.groups.every(group => group.disposed)));
  assert.ok(h.registrations.every(registration => registration.disposed));
});

test('SCM rejects obsolete resource commands and clears filtered or removed file decorations', () => {
  const h = harness();
  const repo = repository('one');
  h.add(repo);
  h.controller.refresh();
  const provider = h.controller.get(repo.root)!.sourceControl;
  const resource = h.controller.get(repo.root)!.changes.resourceStates[0];
  h.controller.refresh();
  assert.equal(h.controller.get(repo.root)!.sourceControl, provider);
  assert.equal(h.controller.fileFromArgument(resource)?.change, repo.result!.changes[0]);
  const current = h.controller.get(repo.root)!.changes.resourceStates[0];
  h.controller.setFilter('missing');
  assert.equal(h.controller.fileFromArgument(current), undefined);
  assert.equal(h.controller.decorations.provideFileDecoration(resource.resourceUri), undefined);
  assert.equal(h.controller.get(repo.root)!.changes.resourceStates.length, 0);
  assert.equal(h.controller.get(repo.root)!.sourceControl.count, 0);
  h.repositories.length = 0;
  h.controller.refresh();
  assert.equal(h.controller.get(repo.root), undefined);
  assert.equal(h.controller.rootFromArgument(provider), undefined);
  assert.ok(h.controls[0].disposed);
  assert.ok(h.controls[0].groups[0].disposed);
  h.controller.dispose();
});

test('SCM keeps rows, commands and decorations stable throughout loading and identical new results', () => {
  const h = harness();
  const repo = repository('one');
  h.add(repo);
  const other = repository('two');
  h.add(other);
  h.controller.refresh();
  const entry = h.controller.get(repo.root)!;
  const resources = entry.changes.resourceStates;
  const resource = resources[0];
  const argumentsBefore = resource.command!.arguments;
  const otherResources = h.controller.get(other.root)!.changes.resourceStates;
  const group = h.controls[0].groups[0];
  const updates = group.updates.length;
  const decorationEvents: vscode.Uri[][] = [];
  h.controller.decorations.onDidChangeFileDecorations(uris => decorationEvents.push(uris));
  repo.loading = true;
  h.controller.refresh();
  assert.equal(entry.changes.label, 'Changes');
  assert.equal(entry.changes.resourceStates, resources);
  assert.equal(entry.sourceControl.count, 1);
  assert.equal(group.updates.length, updates);
  assert.equal(h.controller.get(other.root)!.changes.resourceStates, otherResources);
  assert.equal(h.controller.decorations.provideFileDecoration(resource.resourceUri)?.badge, 'M');
  repo.result = { ...repo.result!, changes: repo.result!.changes.map(change => ({ ...change })) };
  repo.loading = false;
  h.controller.refresh();
  assert.equal(entry.changes.resourceStates, resources);
  assert.equal(resource.command!.arguments, argumentsBefore);
  assert.equal(h.controller.fileFromArgument(resource)?.change, repo.result.changes[0]);
  assert.equal(group.updates.length, updates);
  assert.equal(h.controller.get(other.root)!.changes.resourceStates, otherResources);
  assert.equal(decorationEvents.length, 0);
  h.controller.dispose();
});

test('SCM updates only changed rows and invalidates removed or replaced commands', () => {
  const h = harness();
  const repo = repository('one');
  repo.result!.changes.push({ status: 'M', path: 'stable.ts' }, { status: 'D', path: 'removed.ts' });
  h.add(repo);
  h.controller.refresh();
  const entry = h.controller.get(repo.root)!;
  const [changed, stable, removed] = entry.changes.resourceStates;
  const group = h.controls[0].groups[0];
  const updates = group.updates.length;
  repo.result = { ...repo.result!, changes: [
    { status: 'A', path: 'file.ts' }, { status: 'M', path: 'stable.ts' }, { status: 'U', path: 'added.ts' },
  ] };
  h.controller.refresh();
  const next = entry.changes.resourceStates;
  assert.notEqual(next[0], changed);
  assert.equal(next[1], stable);
  assert.equal(h.controller.fileFromArgument(changed), undefined);
  assert.equal(h.controller.fileFromArgument(removed), undefined);
  assert.equal(h.controller.fileFromArgument(stable)?.change, repo.result.changes[1]);
  assert.equal(h.controller.decorations.provideFileDecoration(next[0].resourceUri)?.badge, 'A');
  assert.equal(h.controller.decorations.provideFileDecoration(removed.resourceUri), undefined);
  assert.equal(group.updates.length, updates + 1);
  assert.ok(group.updates.every(resources => resources.length > 0));
  h.controller.dispose();
});

test('SCM keeps the last result on refresh failure and clears it only when the comparison clears', () => {
  const h = harness();
  const repo = repository('one');
  h.add(repo);
  h.controller.refresh();
  const entry = h.controller.get(repo.root)!;
  const resources = entry.changes.resourceStates;
  repo.error = 'Refresh failed';
  h.controller.refresh();
  assert.equal(entry.changes.label, 'Changes (Comparison failed)');
  assert.equal(entry.changes.resourceStates, resources);
  assert.equal(entry.sourceControl.count, 1);
  repo.error = undefined;
  repo.loading = true;
  h.controller.refresh();
  assert.equal(entry.changes.label, 'Changes');
  assert.equal(entry.changes.resourceStates, resources);
  repo.result = undefined;
  repo.selection = undefined;
  repo.loading = false;
  h.controller.refresh();
  assert.equal(entry.changes.resourceStates.length, 0);
  assert.equal(entry.sourceControl.count, 0);
  assert.equal(h.controller.fileFromArgument(resources[0]), undefined);
  h.controller.dispose();
});

test('SCM explains how to enable a rejected parent-provider API', () => {
  const h = harness(false);
  h.add(repository('one'));
  assert.throws(() => h.controller.refresh(), /VS Code 1\.146\.0 with --enable-proposed-api=yadif\.yadif/);
  assert.equal(h.controls.length, 0);
  assert.equal(h.controller.repositories.length, 0);
  assert.equal(h.registrations.length, 0);
  h.controller.dispose();
});

test('SCM waits for a Git parent and reports an unsupported association once without standalone registration', () => {
  const h = harness();
  const repo = repository('one');
  h.repositories.push(repo);
  h.controller.refresh();
  assert.equal(h.controls.length, 0);
  assert.equal(h.registrations.length, 0);
  assert.equal(h.controller.get(repo.root), undefined);
  h.manager.gitParentError = 'Git parent association is unavailable.';
  h.controller.refresh();
  h.controller.refresh();
  assert.deepEqual(h.errors, ['yadif: Git parent association is unavailable.']);
  assert.equal(h.controls.length, 0);
  h.manager.gitParentError = undefined;
  h.parents.set(repo.root, parent(repo.root));
  h.controller.refresh();
  assert.equal(h.controller.get(repo.root)!.sourceControl.label, 'Yadif Tool');
  assert.equal(h.controls.length, 1);
  h.controller.dispose();
});

test('disposing a Git parent releases only its tool resources and reopening preserves engine results', () => {
  const h = harness();
  const first = repository('one');
  const second = repository('two');
  h.add(first);
  h.add(second);
  h.controller.refresh();
  const oldEntry = h.controller.get(first.root)!;
  const secondEntry = h.controller.get(second.root)!;
  const resource = oldEntry.changes.resourceStates[0];
  const comparison = first.result;
  const original = h.parents.get(first.root)!;
  h.parents.delete(first.root);
  original.disposed.fire();
  assert.equal(h.controller.get(first.root), undefined);
  assert.equal(h.controller.get(second.root), secondEntry);
  assert.equal(h.controller.fileFromArgument(resource), undefined);
  assert.equal(h.controller.decorations.provideFileDecoration(resource.resourceUri), undefined);
  assert.equal(h.controls[0].disposed, true);
  assert.equal(original.history.current.count, 0);
  assert.equal(original.history.refs.count, 0);
  assert.equal(h.parents.get(second.root)!.history.current.count, 1);
  const replacement = parent(first.root);
  h.parents.set(first.root, replacement);
  h.controller.refresh();
  assert.notEqual(h.controller.get(first.root)!.sourceControl, oldEntry.sourceControl);
  assert.equal(h.controller.get(first.root)!.parent, replacement);
  assert.equal(first.result, comparison);
  assert.equal(h.controller.get(second.root), secondEntry);
  h.controller.dispose();
});

test('a replacement parent handle recreates the tool and rejects previous resource commands', () => {
  const h = harness();
  const repo = repository('one');
  h.add(repo);
  h.controller.refresh();
  const oldEntry = h.controller.get(repo.root)!;
  const resource = oldEntry.changes.resourceStates[0];
  const replacement = parent(repo.root);
  h.parents.set(repo.root, replacement);
  h.controller.refresh();
  const current = h.controller.get(repo.root)!;
  assert.equal(current.parent, replacement);
  assert.notEqual(current.sourceControl, oldEntry.sourceControl);
  assert.equal(h.controls[0].disposed, true);
  assert.equal(h.controller.fileFromArgument(resource), undefined);
  assert.equal(h.controller.fileFromArgument(current.changes.resourceStates[0])?.change, repo.result!.changes[0]);
  h.controller.dispose();
});

test('Git decoration mode changes native badge and SVG presentation without changing display URI identity', () => {
  const h = harness();
  const repo = repository('one');
  h.add(repo);
  h.controller.refresh();
  const first = h.controller.get(repo.root)!.changes.resourceStates[0];
  h.setBadges(false);
  h.controller.refresh();
  const icons = h.controller.get(repo.root)!.changes.resourceStates[0];
  assert.equal(icons.resourceUri.toString(), first.resourceUri.toString());
  assert.equal(icons.decorations?.iconPath, undefined);
  assert.ok(icons.decorations?.light?.iconPath);
  assert.ok(icons.decorations?.dark?.iconPath);
  assert.equal(h.controller.decorations.provideFileDecoration(icons.resourceUri), undefined);
  assert.equal(h.controller.fileFromArgument(first), undefined);
  h.setBadges(true);
  h.controller.refresh();
  const badges = h.controller.get(repo.root)!.changes.resourceStates[0];
  assert.equal(badges.decorations?.light, undefined);
  assert.equal(badges.decorations?.dark, undefined);
  assert.equal(h.controller.decorations.provideFileDecoration(badges.resourceUri)?.badge, 'M');
  h.controller.dispose();
});

test('SCM attaches real Git history before delivering initial refs and keeps each repository query independent', async () => {
  const h = harness();
  const first = repository('one');
  const second = repository('two');
  h.add(first);
  h.add(second);
  h.controller.refresh();
  const token = { isCancellationRequested: false } as vscode.CancellationToken;
  for (const repo of [first, second]) {
    const entry = h.controller.get(repo.root)!;
    const control = h.controls.find(candidate => Object.is(candidate, entry.sourceControl))!;
    const original = h.parents.get(repo.root)!;
    assert.ok(entry.history);
    assert.equal(entry.history.source, original.historyProvider);
    assert.equal(control.historyAssignments[0], entry.history);
    assert.equal(control.historyProvider, entry.history);
    assert.equal(control.initialRefs.length, 1);
    assert.equal(control.initialRefs[0], original.history.source.currentHistoryItemRef);
    assert.equal(await control.historyProvider!.provideHistoryItems({}, token), original.history.items);
    const updated = { id: 'refs/heads/updated', name: 'updated', revision: `${repo.name}-new` };
    original.history.state.current = updated;
    original.history.current.fire();
    assert.equal(control.initialRefs.at(-1), updated);
  }
  h.controller.dispose();
  for (const original of h.parents.values()) {
    assert.equal(original.history.current.count, 0);
    assert.equal(original.history.refs.count, 0);
  }
});

test('SCM comparison summary updates in place and retains the tool identity used by Graph', () => {
  const h = harness();
  const repo = repository('one');
  h.add(repo);
  h.controller.refresh();
  const entry = h.controller.get(repo.root)!;
  const sourceControl = entry.sourceControl;
  const history = entry.history;
  const summary = sourceControl.statusBarCommands?.[0];
  assert.ok(summary);
  assert.equal(summary.title, 'HEAD → Working Tree');
  assert.match(summary.tooltip!, new RegExp('a'.repeat(40)));
  assert.equal(summary.command, 'yadif.editEndpoints');
  assert.equal(summary.arguments?.[0], sourceControl);
  repo.result = undefined;
  repo.selection!.target = { kind: 'index', label: 'Index' };
  h.controller.refresh();
  assert.equal(h.controller.get(repo.root)!.sourceControl, sourceControl);
  assert.equal(h.controller.get(repo.root)!.history, history);
  assert.equal(sourceControl.statusBarCommands?.[0].title, 'HEAD → Index');
  assert.equal(h.controls[0].historyAssignments.length, 1);
  h.controller.dispose();
});

test('SCM attaches history when a pending Git provider appears and replaces only a changed history object', async () => {
  const h = harness();
  const repo = repository('one');
  h.add(repo);
  const original = h.parents.get(repo.root)!;
  original.historyProvider = undefined;
  h.controller.refresh();
  const entry = h.controller.get(repo.root)!;
  const sourceControl = entry.sourceControl;
  assert.equal(entry.history, undefined);
  assert.equal(sourceControl.historyProvider, undefined);
  original.historyProvider = original.history.source;
  h.controller.refresh();
  const first = h.controller.get(repo.root)!.history;
  assert.ok(first);
  assert.equal(first.source, original.history.source);
  assert.equal(h.controller.get(repo.root)!.sourceControl, sourceControl);
  const replacement = history(repo.root);
  original.historyProvider = replacement.source;
  h.controller.refresh();
  const next = h.controller.get(repo.root)!.history;
  assert.ok(next);
  assert.equal(h.controller.get(repo.root)!.sourceControl, sourceControl);
  assert.notEqual(next, first);
  assert.equal(next.source, replacement.source);
  assert.equal(sourceControl.historyProvider, next);
  assert.equal(original.history.current.count, 0);
  assert.equal(original.history.refs.count, 0);
  const token = { isCancellationRequested: false } as vscode.CancellationToken;
  await assert.rejects(first.provideHistoryItems({}, token), /disposed/);
  assert.equal(await next.provideHistoryItems({}, token), replacement.items);
  h.controller.dispose();
  assert.equal(replacement.current.count, 0);
  assert.equal(replacement.refs.count, 0);
});
