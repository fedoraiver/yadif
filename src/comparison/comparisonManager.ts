import * as path from 'node:path';
import { realpath } from 'node:fs/promises';
import * as vscode from 'vscode';
import { compare } from '../git/diff';
import { discoverRepository } from '../git/repository';
import { runGit, setGitPath } from '../utils/gitProcess';
import { isSelection } from './comparisonState';
import { ComparisonSelection, RepositoryComparison } from './types';

interface GitRepository {
  rootUri: vscode.Uri;
  state: { onDidChange: vscode.Event<void> };
}

interface GitAPI {
  git: { path: string };
  repositories: GitRepository[];
  onDidOpenRepository: vscode.Event<GitRepository>;
  onDidCloseRepository: vscode.Event<GitRepository>;
}

interface GitExtension { getAPI(version: 1): GitAPI; }

const stateKey = 'yadif.comparisons.v1';

export class ComparisonManager implements vscode.Disposable {
  private readonly entries = new Map<string, RepositoryComparison>();
  private readonly jobs = new Map<string, AbortController>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly watchers = new Map<string, vscode.Disposable[]>();
  private readonly events = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private git?: GitAPI;
  private disposed = false;
  private discovery = 0;
  private persistence: PromiseLike<void> = Promise.resolve();
  readonly onDidChange = this.events.event;
  discoveryError?: string;

  constructor(private readonly context: vscode.ExtensionContext) {}

  get repositories(): readonly RepositoryComparison[] { return [...this.entries.values()]; }
  get(root: string): RepositoryComparison | undefined { return this.entries.get(root); }
  config(root?: string): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('yadif', root ? vscode.Uri.file(root) : undefined);
  }

  async initialize(): Promise<void> {
    const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
    if (extension) {
      try {
        const exports = await extension.activate();
        if (exports.getAPI) {
          this.git = exports.getAPI(1);
          setGitPath(this.git.git.path);
          this.subscriptions.push(
            this.git.onDidOpenRepository(() => { void this.discover(); }),
            this.git.onDidCloseRepository(() => { void this.discover(); }),
          );
        }
      } catch { /* CLI discovery also works when the built-in Git extension is disabled. */ }
    }
    this.subscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => { void this.discover(); }),
      vscode.workspace.onDidChangeConfiguration(event => {
        if (!event.affectsConfiguration('yadif')) { return; }
        void this.persist();
        this.events.fire();
        void this.refreshAll(false);
      }),
    );
    await this.discover();
  }

  async discover(): Promise<void> {
    const generation = ++this.discovery;
    const folders = vscode.workspace.workspaceFolders ?? [];
    const found = await Promise.allSettled(folders.filter(folder => folder.uri.scheme === 'file')
      .map(folder => discoverRepository(folder.uri.fsPath)));
    const candidates = this.git?.repositories.map(repo => repo.rootUri.fsPath) ?? [];
    const errors: string[] = [];
    for (const result of found) {
      if (result.status === 'fulfilled') { if (result.value) { candidates.push(result.value); } }
      else { errors.push(result.reason instanceof Error ? result.reason.message : String(result.reason)); }
    }
    const canonical = await Promise.allSettled(candidates.map(root => realpath(root)));
    const roots = new Set<string>();
    for (const result of canonical) {
      if (result.status === 'fulfilled') { roots.add(result.value); }
      else { errors.push(result.reason instanceof Error ? result.reason.message : String(result.reason)); }
    }
    if (this.disposed || generation !== this.discovery) { return; }
    this.discoveryError = errors.length ? `Some repositories could not be opened: ${[...new Set(errors)].join(' ')}` : undefined;
    for (const [root] of this.entries) {
      if (roots.has(root)) { continue; }
      this.jobs.get(root)?.abort();
      this.jobs.delete(root);
      clearTimeout(this.timers.get(root));
      this.timers.delete(root);
      this.watchers.get(root)?.forEach(watcher => watcher.dispose());
      this.watchers.delete(root);
      this.entries.delete(root);
    }
    const saved = this.context.workspaceState.get<Record<string, unknown>>(stateKey, {});
    const added: string[] = [];
    for (const root of roots) {
      if (this.entries.has(root)) { continue; }
      const selection = this.config(root).get<boolean>('persistComparison', true) && isSelection(saved[root])
        ? saved[root] : undefined;
      this.entries.set(root, { root, name: path.basename(root), selection, loading: false });
      added.push(root);
      this.watch(root);
    }
    this.events.fire();
    await Promise.all(added.map(root => this.refresh(root)));
  }

  private watch(root: string): void {
    const subscriptions: vscode.Disposable[] = [];
    this.watchers.set(root, subscriptions);
    const changed = () => this.schedule(root);
    const files = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**/*'));
    subscriptions.push(files, files.onDidCreate(changed), files.onDidChange(changed), files.onDidDelete(changed));
    const repository = this.git?.repositories.find(repo => process.platform === 'win32'
      ? repo.rootUri.fsPath.toLowerCase() === root.toLowerCase() : repo.rootUri.fsPath === root);
    if (repository) { subscriptions.push(repository.state.onDidChange(changed)); }
    void runGit(root, ['rev-parse', '--absolute-git-dir']).then(async buffer => {
      const gitDir = buffer.toString('utf8').trim();
      const commonOutput = await runGit(root, ['rev-parse', '--git-common-dir']);
      const commonDir = path.resolve(root, commonOutput.toString('utf8').trim());
      if (this.disposed || this.watchers.get(root) !== subscriptions) { return; }
      for (const directory of new Set([gitDir, commonDir])) {
        const watcher = vscode.workspace.createFileSystemWatcher(
          new vscode.RelativePattern(directory, '{HEAD,index,packed-refs,refs/**}'),
        );
        subscriptions.push(watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed), watcher.onDidDelete(changed));
      }
    }).catch(() => { /* Explicit refresh remains available if metadata watching is unavailable. */ });
  }

  private schedule(root: string): void {
    if (!this.config(root).get<boolean>('autoRefresh', true) || !this.entries.get(root)?.selection) { return; }
    clearTimeout(this.timers.get(root));
    this.timers.set(root, setTimeout(() => {
      this.timers.delete(root);
      void this.refresh(root);
    }, 450));
  }

  async setSelection(root: string, selection?: ComparisonSelection): Promise<void> {
    const entry = this.entries.get(root);
    if (!entry) { throw new Error('Repository is no longer available. Refresh repositories and select again.'); }
    this.jobs.get(root)?.abort();
    this.jobs.delete(root);
    clearTimeout(this.timers.get(root));
    entry.selection = selection;
    entry.result = undefined;
    entry.error = undefined;
    entry.loading = false;
    this.events.fire();
    await this.persist();
    await this.refresh(root);
  }

  private persist(): PromiseLike<void> {
    const saved = { ...this.context.workspaceState.get<Record<string, unknown>>(stateKey, {}) };
    for (const entry of this.entries.values()) {
      if (entry.selection && this.config(entry.root).get<boolean>('persistComparison', true)) {
        saved[entry.root] = entry.selection;
      } else { delete saved[entry.root]; }
    }
    this.persistence = Promise.resolve(this.persistence)
      .catch(() => {})
      .then(() => this.context.workspaceState.update(stateKey, saved))
      .catch(error => {
        void vscode.window.showWarningMessage(`yadif: Could not save the comparison. ${error instanceof Error ? error.message : String(error)}`);
      });
    return this.persistence;
  }

  async refresh(root: string): Promise<void> {
    const entry = this.entries.get(root);
    if (!entry?.selection || this.disposed) { return; }
    this.jobs.get(root)?.abort();
    const controller = new AbortController();
    this.jobs.set(root, controller);
    entry.loading = true;
    entry.result = undefined;
    entry.error = undefined;
    this.events.fire();
    try {
      const result = await compare(root, entry.selection, {
        includeUntracked: this.config(root).get<boolean>('includeUntracked', true),
        detectRenames: this.config(root).get<boolean>('detectRenames', true),
        signal: controller.signal,
      });
      if (this.jobs.get(root) !== controller || this.disposed) { return; }
      entry.result = result;
    } catch (error) {
      if (this.jobs.get(root) !== controller || controller.signal.aborted || this.disposed) { return; }
      entry.error = `${error instanceof Error ? error.message : String(error)} Select Base / Target again if the revision was removed.`;
    } finally {
      if (this.jobs.get(root) === controller && !this.disposed) {
        this.jobs.delete(root);
        entry.loading = false;
        this.events.fire();
      }
    }
  }

  async refreshAll(discover = true): Promise<void> {
    if (discover) { await this.discover(); }
    await Promise.all(this.repositories.map(repo => this.refresh(repo.root)));
  }

  dispose(): void {
    this.disposed = true;
    for (const job of this.jobs.values()) { job.abort(); }
    for (const timer of this.timers.values()) { clearTimeout(timer); }
    for (const watchers of this.watchers.values()) { watchers.forEach(watcher => watcher.dispose()); }
    this.subscriptions.forEach(subscription => subscription.dispose());
    this.events.dispose();
  }
}
