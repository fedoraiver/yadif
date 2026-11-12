import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import type * as vscode from 'vscode';
import type { ScmDecorations } from '../src/scm/scmDecorations';
import { scmResourceModels } from '../src/scm/scmModel';
import { ChangeStatus, RepositoryComparison } from '../src/comparison/types';

class Uri {
  constructor(readonly scheme: string, readonly fsPath: string, readonly query = '') {}
  static file(fsPath: string): Uri { return new Uri('file', fsPath); }
  static joinPath(base: Uri, ...parts: string[]): Uri { return new Uri(base.scheme, path.join(base.fsPath, ...parts)); }
  with(change: { scheme?: string; query?: string }): Uri {
    return new Uri(change.scheme ?? this.scheme, this.fsPath, change.query ?? this.query);
  }
  toString(): string { return `${this.scheme}:${this.fsPath}${this.query ? `?${this.query}` : ''}`; }
}

function harness() {
  const exports = {} as { ScmDecorations: typeof ScmDecorations };
  const file = path.join(__dirname, '../src/scm/scmDecorations.js');
  runInNewContext(readFileSync(file, 'utf8'), {
    exports,
    require(id: string): unknown {
      if (id === 'node:crypto') { return require('node:crypto'); }
      if (id !== 'vscode') { throw new Error(`Unexpected decoration dependency: ${id}`); }
      return {
        Uri,
        ThemeColor: class { constructor(readonly id: string) {} },
        FileDecoration: class {
          propagate?: boolean;
          constructor(readonly badge: string, readonly tooltip: string, readonly color: { id: string }) {}
        },
        EventEmitter: class<T> {
          private listeners: ((value: T) => void)[] = [];
          readonly event = (listener: (value: T) => void) => {
            this.listeners.push(listener);
            return { dispose: () => { this.listeners = this.listeners.filter(value => value !== listener); } };
          };
          fire(value: T) { this.listeners.forEach(listener => listener(value)); }
          dispose() { this.listeners = []; }
        },
      };
    },
  }, { filename: file });
  const extension = path.resolve(__dirname, '../..');
  const decorations = new exports.ScmDecorations(Uri.file(extension) as unknown as vscode.Uri);
  const events: vscode.Uri[][] = [];
  decorations.onDidChangeFileDecorations(uris => { if (Array.isArray(uris)) { events.push(uris); } });
  return { decorations, events, extension };
}

function model(status: ChangeStatus = 'M', file = 'src/file.ts') {
  const repository: RepositoryComparison = {
    root: path.resolve('repo'), name: 'repo', loading: false,
    result: {
      base: { kind: 'revision', ref: 'HEAD', label: 'HEAD', sha: 'a'.repeat(40) },
      target: { kind: 'workingTree', label: 'Working Tree' },
      changes: [{ status, path: file }],
    },
  };
  return scmResourceModels(repository, '')[0];
}

test('SCM file decorations use native Git badges and theme colors for every status', () => {
  const h = harness();
  const statuses: ChangeStatus[] = ['M', 'A', 'D', 'R', 'C', 'U', 'T', 'X'];
  const expected = [
    ['M', 'gitDecoration.modifiedResourceForeground'], ['A', 'gitDecoration.addedResourceForeground'],
    ['D', 'gitDecoration.deletedResourceForeground'], ['R', 'gitDecoration.renamedResourceForeground'],
    ['C', 'gitDecoration.renamedResourceForeground'], ['U', 'gitDecoration.untrackedResourceForeground'],
    ['T', 'gitDecoration.modifiedResourceForeground'], ['!', 'gitDecoration.conflictingResourceForeground'],
  ];
  const resources = statuses.map(status => {
    const value = model(status, `${status}.ts`);
    return { uri: h.decorations.displayUri('/repo', value.absolutePath), model: value };
  });
  h.decorations.update(resources, true);
  for (const [index, resource] of resources.entries()) {
    const decoration = h.decorations.provideFileDecoration(resource.uri)!;
    assert.equal(decoration.badge, expected[index][0]);
    assert.equal(decoration.color?.id, expected[index][1]);
    assert.equal(decoration.tooltip, resource.model.tooltip);
    assert.equal(decoration.propagate, statuses[index] !== 'D');
  }
  h.decorations.dispose();
});

test('SCM badge mode keeps file type icons while SVG mode supplies upstream light and dark icons', () => {
  const h = harness();
  const value = model('D');
  const badge = h.decorations.resourceDecorations(value, true);
  assert.equal(badge.iconPath, undefined);
  assert.equal(badge.light, undefined);
  assert.equal(badge.dark, undefined);
  assert.equal(badge.strikeThrough, true);
  assert.equal(badge.tooltip, 'Deleted (D)\nsrc/file.ts');
  const icons = h.decorations.resourceDecorations(value, false);
  assert.equal(icons.iconPath, undefined);
  assert.equal((icons.light?.iconPath as vscode.Uri).fsPath,
    path.join(h.extension, 'resources', 'git-status', 'light', 'status-deleted.svg'));
  assert.equal((icons.dark?.iconPath as vscode.Uri).fsPath,
    path.join(h.extension, 'resources', 'git-status', 'dark', 'status-deleted.svg'));
  assert.equal(icons.strikeThrough, badge.strikeThrough);
  assert.equal(icons.tooltip, badge.tooltip);
  for (const status of ['M', 'A', 'D', 'R', 'C', 'U', 'T', 'X'] as ChangeStatus[]) {
    for (const theme of ['light', 'dark']) {
      assert.match(readFileSync(path.join(h.extension, 'resources', 'git-status', theme, model(status).statusIcon), 'utf8'), /<svg\b/);
    }
  }
  assert.match(readFileSync(path.join(h.extension, 'resources', 'git-status', 'LICENSE.txt'), 'utf8'), /Microsoft Corporation/);
  h.decorations.dispose();
});

test('display URIs preserve special absolute paths and isolate repositories from working file decorations', () => {
  const h = harness();
  const value = model('R', 'nested/中文 #? space\tname.ts');
  const first = h.decorations.displayUri('/repo-a', value.absolutePath);
  const second = h.decorations.displayUri('/repo-b', value.absolutePath);
  assert.equal(first.scheme, 'yadif-scm');
  assert.equal(first.fsPath, value.absolutePath);
  assert.match(first.query, /^repo=[a-f0-9]{64}$/);
  assert.equal(first.toString(), h.decorations.displayUri('/repo-a', value.absolutePath).toString());
  assert.notEqual(first.toString(), second.toString());
  h.decorations.update([{ uri: first, model: value }, { uri: second, model: model('D') }], true);
  assert.equal(h.decorations.provideFileDecoration(first)?.badge, 'R');
  assert.equal(h.decorations.provideFileDecoration(second)?.badge, 'D');
  assert.equal(h.decorations.provideFileDecoration(Uri.file(value.absolutePath) as unknown as vscode.Uri), undefined);
  assert.equal(h.decorations.provideFileDecoration(first.with({ query: 'repo=unknown' })), undefined);
  assert.equal(h.decorations.provideFileDecoration(first.with({ scheme: 'git' })), undefined);
  h.decorations.dispose();
});

test('decoration updates invalidate added, changed and removed URIs without stale filtered entries', () => {
  const h = harness();
  const value = model();
  const uri = h.decorations.displayUri('/repo', value.absolutePath);
  h.decorations.update([{ uri, model: value }], true);
  assert.deepEqual(Array.from(h.events[0], value => value.toString()), [uri.toString()]);
  h.decorations.update([{ uri, model: { ...value } }], true);
  assert.equal(h.events.length, 1);
  h.decorations.update([{ uri, model: model('A') }], true);
  assert.equal(h.decorations.provideFileDecoration(uri)?.badge, 'A');
  assert.deepEqual(Array.from(h.events[1], value => value.toString()), [uri.toString()]);
  h.decorations.update([], true);
  assert.equal(h.decorations.provideFileDecoration(uri), undefined);
  assert.deepEqual(Array.from(h.events[2], value => value.toString()), [uri.toString()]);
  h.decorations.dispose();
});

test('toggling Git decorations and disposing clear badges without changing resource URI identity', () => {
  const h = harness();
  const value = model();
  const uri = h.decorations.displayUri('/repo', value.absolutePath);
  const resources = [{ uri, model: value }];
  h.decorations.update(resources, true);
  h.decorations.update(resources, false);
  assert.equal(h.decorations.provideFileDecoration(uri), undefined);
  assert.deepEqual(Array.from(h.events[1], value => value.toString()), [uri.toString()]);
  h.decorations.update(resources, true);
  assert.equal(h.decorations.provideFileDecoration(uri)?.badge, 'M');
  assert.deepEqual(Array.from(h.events[2], value => value.toString()), [uri.toString()]);
  h.decorations.dispose();
  assert.equal(h.decorations.provideFileDecoration(uri), undefined);
});
