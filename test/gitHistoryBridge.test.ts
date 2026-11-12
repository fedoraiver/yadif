import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import type * as vscode from 'vscode';
import type { GitHistoryBridge } from '../src/scm/gitHistoryBridge';
import type { Logger } from '../src/logging/logger';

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

function harness() {
  const exports = {} as { GitHistoryBridge: typeof GitHistoryBridge };
  const file = path.join(__dirname, '../src/scm/gitHistoryBridge.js');
  runInNewContext(readFileSync(file, 'utf8'), {
    exports,
    require(id: string): unknown {
      if (id === 'vscode') { return { EventEmitter }; }
      if (id === '../logging/logger') { return require('../src/logging/logger'); }
      throw new Error(`Unexpected history bridge dependency: ${id}`);
    },
  }, { filename: file });
  return exports.GitHistoryBridge;
}

function history(root = 'one') {
  const current = new EventEmitter<void>();
  const refs = new EventEmitter<vscode.SourceControlHistoryItemRefsChangeEvent>();
  const item = { id: `${root}-commit`, parentIds: [], subject: 'Subject', message: 'Full commit message' };
  const result = [item];
  const calls: { method: string; args: unknown[] }[] = [];
  let parentDisposed = false;
  const state: { current: vscode.SourceControlHistoryItemRef | undefined } = {
    current: { id: `refs/heads/${root}`, name: root, revision: item.id },
  };
  const source: vscode.SourceControlHistoryProvider & { dispose(): void } = {
    get currentHistoryItemRef() { return state.current; },
    currentHistoryItemRemoteRef: { id: `refs/remotes/origin/${root}`, name: `origin/${root}` },
    currentHistoryItemBaseRef: { id: 'refs/heads/main', name: 'main' },
    onDidChangeCurrentHistoryItemRefs: current.event,
    onDidChangeHistoryItemRefs: refs.event,
    provideHistoryItemRefs(...args) { assert.equal(this, source); calls.push({ method: 'refs', args }); return [this.currentHistoryItemRef!]; },
    provideHistoryItems(...args) { assert.equal(this, source); calls.push({ method: 'items', args }); return result; },
    provideHistoryItemChanges(...args) { assert.equal(this, source); calls.push({ method: 'changes', args }); return []; },
    resolveHistoryItem(...args) { assert.equal(this, source); calls.push({ method: 'item', args }); return item; },
    resolveHistoryItemChatContext(...args) { assert.equal(this, source); calls.push({ method: 'chat', args }); return 'Commit context'; },
    resolveHistoryItemChangeRangeChatContext(...args) { assert.equal(this, source); calls.push({ method: 'range', args }); return 'Range context'; },
    resolveHistoryItemRefsCommonAncestor(...args) { assert.equal(this, source); calls.push({ method: 'ancestor', args }); return item.id; },
    dispose() { parentDisposed = true; },
  };
  const parent = { id: 'git', rootUri: { fsPath: root }, historyProvider: source } as unknown as vscode.SourceControl;
  return { parent, source, state, current, refs, calls, result, item, get parentDisposed() { return parentDisposed; } };
}

const token = { isCancellationRequested: false } as vscode.CancellationToken;

test('already initialized Git history supplies current refs immediately after bridge attachment', () => {
  const Bridge = harness();
  const h = history();
  const bridge = new Bridge(h.parent);
  let delivered: vscode.SourceControlHistoryItemRef | undefined;
  let events = 0;
  bridge.onDidChangeCurrentHistoryItemRefs(() => { delivered = bridge.currentHistoryItemRef; ++events; });
  assert.equal(delivered, undefined);
  bridge.initialize();
  assert.equal(delivered, h.source.currentHistoryItemRef);
  assert.equal(bridge.currentHistoryItemRemoteRef, h.source.currentHistoryItemRemoteRef);
  assert.equal(bridge.currentHistoryItemBaseRef, h.source.currentHistoryItemBaseRef);
  bridge.initialize();
  assert.equal(events, 1);
  assert.equal(bridge.source, h.source);
  assert.equal(bridge.parent, h.parent);
  assert.equal(h.calls.length, 0);
  bridge.dispose();
});

test('history queries use the real Git receiver and preserve arguments, tokens and return values', async () => {
  const Bridge = harness();
  const h = history();
  const bridge = new Bridge(h.parent);
  const ids = ['refs/heads/one'];
  const options = { skip: 4, limit: 20, historyItemRefs: ids, filterText: 'subject' };
  assert.deepEqual(bridge.provideHistoryItemRefs(ids, token), [h.source.currentHistoryItemRef]);
  assert.equal(await bridge.provideHistoryItems(options, token), h.result);
  assert.deepEqual(bridge.provideHistoryItemChanges('commit', 'parent', token), []);
  assert.equal(bridge.resolveHistoryItem('commit', token), h.item);
  assert.equal(bridge.resolveHistoryItemChatContext('commit', token), 'Commit context');
  assert.equal(bridge.resolveHistoryItemChangeRangeChatContext('commit', 'parent', 'src/file.ts', token), 'Range context');
  assert.equal(bridge.resolveHistoryItemRefsCommonAncestor(ids, token), h.item.id);
  assert.deepEqual(h.calls.map(call => call.method), ['refs', 'items', 'changes', 'item', 'chat', 'range', 'ancestor']);
  assert.equal(h.calls[0].args[0], ids);
  assert.equal(h.calls[1].args[0], options);
  for (const call of h.calls) { assert.equal(call.args.at(-1), token); }
  bridge.dispose();
});

test('late Git ref initialization and subsequent changes are forwarded without invented history', () => {
  const Bridge = harness();
  const h = history();
  h.state.current = undefined;
  const bridge = new Bridge(h.parent);
  const delivered: (vscode.SourceControlHistoryItemRef | undefined)[] = [];
  const changes: vscode.SourceControlHistoryItemRefsChangeEvent[] = [];
  bridge.onDidChangeCurrentHistoryItemRefs(() => delivered.push(bridge.currentHistoryItemRef));
  bridge.onDidChangeHistoryItemRefs(event => changes.push(event));
  bridge.initialize();
  assert.deepEqual(delivered, [undefined]);
  const next = { id: 'refs/heads/later', name: 'later' };
  h.state.current = next;
  h.current.fire();
  const change = { added: [next], modified: [], removed: [], silent: true };
  h.refs.fire(change);
  assert.equal(delivered[1], next);
  assert.equal(changes[0], change);
  assert.equal(h.calls.length, 0);
  bridge.dispose();
});

test('each repository bridge retains independent Git history and notifications', async () => {
  const Bridge = harness();
  const first = history('first');
  const second = history('second');
  const a = new Bridge(first.parent);
  const b = new Bridge(second.parent);
  let firstEvents = 0;
  let secondEvents = 0;
  a.onDidChangeCurrentHistoryItemRefs(() => ++firstEvents);
  b.onDidChangeCurrentHistoryItemRefs(() => ++secondEvents);
  first.current.fire();
  assert.equal(firstEvents, 1);
  assert.equal(secondEvents, 0);
  assert.equal(await a.provideHistoryItems({}, token), first.result);
  assert.equal(await b.provideHistoryItems({}, token), second.result);
  a.dispose();
  b.dispose();
});

test('disposing a bridge releases only its subscriptions and stops stale events and queries', async () => {
  const Bridge = harness();
  const h = history();
  const bridge = new Bridge(h.parent);
  let events = 0;
  bridge.onDidChangeCurrentHistoryItemRefs(() => ++events);
  bridge.onDidChangeHistoryItemRefs(() => ++events);
  assert.equal(h.current.count, 1);
  assert.equal(h.refs.count, 1);
  bridge.dispose();
  bridge.dispose();
  h.current.fire();
  h.refs.fire({ added: [], modified: [], removed: [], silent: false });
  bridge.initialize();
  assert.equal(events, 0);
  assert.equal(h.current.count, 0);
  assert.equal(h.refs.count, 0);
  assert.equal(h.parentDisposed, false);
  assert.equal(bridge.currentHistoryItemRef, undefined);
  await assert.rejects(bridge.provideHistoryItems({}, token), /has been disposed/);
  assert.equal(h.calls.length, 0);
});

test('missing Git history is an explicit pending condition and canceled queries retain the original token', async () => {
  const Bridge = harness();
  assert.throws(() => new Bridge({ historyProvider: undefined } as vscode.SourceControl), /not available yet/);
  const h = history();
  const canceled = { isCancellationRequested: true } as vscode.CancellationToken;
  h.source.provideHistoryItems = function (_options, received) {
    assert.equal(this, h.source);
    assert.equal(received, canceled);
    throw new Error('Git history query canceled');
  };
  const bridge = new Bridge(h.parent);
  await assert.rejects(bridge.provideHistoryItems({}, canceled), /Git history query canceled/);
  bridge.dispose();
});

test('history diagnostics retain the actual repository, refs, result count and failure outcome', async () => {
  const Bridge = harness();
  const h = history('diagnostic');
  const entries: { level: string; event: string; data?: unknown }[] = [];
  const logger = Object.fromEntries(['trace', 'debug', 'info', 'warn', 'error'].map(level => [
    level, (event: string, data?: unknown) => entries.push({ level, event, data }),
  ])) as unknown as Logger;
  const bridge = new Bridge(h.parent, logger);
  bridge.initialize();
  const ids = ['refs/heads/diagnostic'];
  assert.equal(await bridge.provideHistoryItems({ historyItemRefs: ids }, token), h.result);
  assert.equal(entries[0].event, 'graph.history.ready');
  assert.equal((entries[0].data as { root: string }).root, 'diagnostic');
  assert.equal((entries[0].data as { parentRef: unknown }).parentRef, h.source.currentHistoryItemRef);
  assert.equal(entries[1].event, 'graph.history.loaded');
  assert.equal((entries[1].data as { refs: unknown }).refs, ids);
  assert.equal((entries[1].data as { count: number }).count, 1);
  const failure = new Error('Git history is temporarily unavailable');
  h.source.provideHistoryItems = async () => { throw failure; };
  await assert.rejects(bridge.provideHistoryItems({}, token), error => error === failure);
  assert.equal(entries[2].event, 'graph.history.failed');
  assert.equal(entries[2].level, 'error');
  const canceled = { isCancellationRequested: true } as vscode.CancellationToken;
  await assert.rejects(bridge.provideHistoryItems({}, canceled), error => error === failure);
  assert.equal(entries[3].event, 'graph.history.canceled');
  assert.equal(entries[3].level, 'debug');
  bridge.dispose();
});
