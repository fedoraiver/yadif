import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
import test, { TestContext } from 'node:test';
import type { Endpoint, RevisionEntry } from '../src/comparison/types';

interface PickItem { label: string; endpoint?: Endpoint; }

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void; reject(reason: unknown): void } {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

class StubEvent<T> {
  private readonly listeners = new Set<(value: T) => unknown>();
  readonly listen = (listener: (value: T) => unknown): { dispose(): void } => {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  };
  async fire(value: T): Promise<void> {
    await Promise.all([...this.listeners].map(listener => listener(value)));
  }
}

class QuickPickStub {
  private readonly changes = new StubEvent<string>();
  private readonly accepts = new StubEvent<undefined>();
  private readonly hides = new StubEvent<undefined>();
  private currentItems: PickItem[] = [];
  readonly onDidChangeValue = this.changes.listen;
  readonly onDidAccept = this.accepts.listen;
  readonly onDidHide = this.hides.listen;
  selectedItems: PickItem[] = [];
  value = '';
  enabled = true;
  busy = false;
  disposed = false;
  shown = false;
  get items(): PickItem[] { return this.currentItems; }
  set items(items: PickItem[]) {
    this.currentItems = items;
    this.selectedItems = items.slice(0, 1);
  }
  show(): void { this.shown = true; }
  dispose(): void { this.disposed = true; }
  async change(value: string): Promise<void> { this.value = value; await this.changes.fire(value); }
  accept(): Promise<void> { return this.accepts.fire(undefined); }
  hide(): Promise<void> { return this.hides.fire(undefined); }
}

class TimerStub {
  private nextId = 0;
  private now = 0;
  private readonly timers = new Map<number, { at: number; callback: () => void }>();
  readonly set = (callback: () => void, delay: number): number => {
    const id = ++this.nextId;
    this.timers.set(id, { at: this.now + delay, callback });
    return id;
  };
  readonly clear = (id?: number): void => { if (id !== undefined) { this.timers.delete(id); } };
  advance(milliseconds: number): void {
    this.now += milliseconds;
    for (const [id, timer] of [...this.timers]) {
      if (timer.at <= this.now) { this.timers.delete(id); timer.callback(); }
    }
  }
  get pending(): number { return this.timers.size; }
}

function harness(context: TestContext) {
  const picker = new QuickPickStub();
  const timers = new TimerStub();
  const warnings: string[] = [];
  const queries: { query: string; signal: AbortSignal; result: ReturnType<typeof deferred<RevisionEntry[]>> }[] = [];
  const validations: { endpoint: Endpoint; signal: AbortSignal; result: ReturnType<typeof deferred<void>> }[] = [];
  const exports = {} as { pickEndpoint(root: string, side: 'base' | 'target'): Promise<Endpoint | undefined> };
  const file = path.join(__dirname, '../src/comparison/revisionPicker.js');
  runInNewContext(readFileSync(file, 'utf8'), {
    exports,
    require(id: string): unknown {
      if (id === 'vscode') {
        return { window: {
          createQuickPick: () => picker,
          showWarningMessage: (message: string) => { warnings.push(message); return Promise.resolve(undefined); },
        } };
      }
      if (id === '../git/revisions') {
        return {
          listRevisions: (_root: string, query: string, signal: AbortSignal) => {
            const result = deferred<RevisionEntry[]>();
            queries.push({ query, signal, result });
            return result.promise;
          },
          resolveEndpoint: (_root: string, endpoint: Endpoint, signal: AbortSignal) => {
            const result = deferred<void>();
            validations.push({ endpoint, signal, result });
            return result.promise;
          },
        };
      }
      if (id === './types') { return require('../src/comparison/types'); }
      throw new Error(`Unexpected picker dependency: ${id}`);
    },
    AbortController,
    setTimeout: timers.set,
    clearTimeout: timers.clear,
  }, { filename: file });
  const result = exports.pickEndpoint('/repo', 'base');
  context.after(async () => { await picker.hide(); });
  return { picker, timers, warnings, queries, validations, result };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

test('typing replaces the direct reference immediately and stale items cannot be accepted', async context => {
  const h = harness(context);
  const previous = h.picker.items[0];
  await h.picker.change('abc123');
  const current = h.picker.items[0];
  assert.equal(current.endpoint?.kind === 'revision' && current.endpoint.ref, 'abc123');
  assert.equal(h.queries.length, 1);
  h.picker.selectedItems = [previous];
  await h.picker.accept();
  assert.equal(h.validations.length, 0);
  h.picker.selectedItems = [current];
  const accepted = h.picker.accept();
  assert.equal(h.validations[0].endpoint.kind === 'revision' && h.validations[0].endpoint.ref, 'abc123');
  h.validations[0].result.resolve();
  await accepted;
  const chosen = await h.result;
  assert.equal(chosen?.kind === 'revision' && chosen.ref, 'abc123');
});

test('duplicate accepts are ignored while endpoint validation is pending', async context => {
  const h = harness(context);
  const accepted = h.picker.accept();
  assert.equal(h.picker.enabled, false);
  assert.equal(h.validations.length, 1);
  await h.picker.accept();
  assert.equal(h.validations.length, 1);
  h.validations[0].result.resolve();
  await accepted;
  const chosen = await h.result;
  assert.equal(chosen?.kind === 'revision' && chosen.ref, 'HEAD');
});

test('accepting a reference is not invalidated by its pending debounced search', async context => {
  const h = harness(context);
  await h.picker.change('abc123');
  const accepted = h.picker.accept();
  h.timers.advance(180);
  h.validations[0].result.resolve();
  await accepted;
  assert.equal(h.picker.disposed, true);
  const chosen = await h.result;
  assert.equal(chosen?.kind === 'revision' && chosen.ref, 'abc123');
});

test('obsolete searches are canceled and cannot replace the latest query results', async context => {
  const h = harness(context);
  await h.picker.change('old');
  assert.equal(h.queries[0].signal.aborted, true);
  h.timers.advance(180);
  await h.picker.change('new');
  assert.equal(h.queries[1].signal.aborted, true);
  h.timers.advance(180);
  assert.equal(h.queries[2].query, 'new');
  h.queries[2].result.resolve([{ ref: 'new-sha', label: 'New result', description: 'new' }]);
  await flush();
  h.queries[1].result.resolve([{ ref: 'old-sha', label: 'Old result', description: 'old' }]);
  h.queries[0].result.resolve([{ ref: 'initial-sha', label: 'Initial result', description: '' }]);
  await flush();
  assert.equal(h.picker.items.some(item => item.label === 'New result'), true);
  assert.equal(h.picker.items.some(item => item.label === 'Old result' || item.label === 'Initial result'), false);
  assert.equal(h.picker.busy, false);
});

test('an endpoint validated for an obsolete input cannot finish the picker', async context => {
  const h = harness(context);
  await h.picker.change('old');
  const firstAccept = h.picker.accept();
  await h.picker.change('new');
  assert.equal(h.validations[0].signal.aborted, true);
  h.validations[0].result.resolve();
  await firstAccept;
  assert.equal(h.picker.disposed, false);
  const secondAccept = h.picker.accept();
  assert.equal(h.validations.length, 2);
  h.validations[1].result.resolve();
  await secondAccept;
  const chosen = await h.result;
  assert.equal(chosen?.kind === 'revision' && chosen.ref, 'new');
});

test('an invalid reference shows a warning and allows a successful retry', async context => {
  const h = harness(context);
  await h.picker.change('invalid');
  const invalidAccept = h.picker.accept();
  h.validations[0].result.reject(new Error('Commit was not found'));
  await invalidAccept;
  assert.equal(h.picker.disposed, false);
  assert.equal(h.picker.enabled, true);
  assert.match(h.warnings[0], /Commit was not found/);
  await h.picker.change('valid');
  const validAccept = h.picker.accept();
  h.validations[1].result.resolve();
  await validAccept;
  const chosen = await h.result;
  assert.equal(chosen?.kind === 'revision' && chosen.ref, 'valid');
});

test('hiding cancels search, validation and debounce and ignores late results', async context => {
  const h = harness(context);
  await h.picker.change('abc123');
  const accepted = h.picker.accept();
  await h.picker.hide();
  assert.equal(await h.result, undefined);
  assert.equal(h.picker.disposed, true);
  assert.equal(h.queries[0].signal.aborted, true);
  assert.equal(h.validations[0].signal.aborted, true);
  assert.equal(h.timers.pending, 0);
  const items = h.picker.items;
  h.queries[0].result.resolve([{ ref: 'late-sha', label: 'Late result', description: '' }]);
  h.validations[0].result.resolve();
  await accepted;
  await flush();
  assert.equal(h.picker.items, items);
});
