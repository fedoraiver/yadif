import * as path from 'node:path';
import { realpath } from 'node:fs/promises';
import * as vscode from 'vscode';
import { compare } from '../git/diff';
import { discoverRepository } from '../git/repository';
import { runGit, setGitPath } from '../utils/gitProcess';
import { initialSelection, isSelection } from './comparisonState';
import { ComparisonSelection, RepositoryComparison } from './types';
import { errorDetails, Logger, silentLogger } from '../logging/logger';
import { gitParentKey, resolveGitParents } from '../scm/gitParentResolver';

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
  private gitExports: unknown;
  private gitParents: ReadonlyMap<string, vscode.SourceControl> = new Map();
  private disposed = false;
  private discovery = 0;
  private persistence: PromiseLike<void> = Promise.resolve();
  readonly onDidChange = this.events.event;
  discoveryError?: string;
  gitParentError?: string;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly logger: Logger = silentLogger,
  ) {}

  get repositories(): readonly RepositoryComparison[] { return [...this.entries.values()]; }
  get(root: string): RepositoryComparison | undefined { return this.entries.get(root); }
  getGitParent(root: string): vscode.SourceControl | undefined { return this.gitParents.get(gitParentKey(root)); }
  config(root?: string): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration('yadif', root ? vscode.Uri.file(root) : undefined);
  }

  async initialize(): Promise<void> {
    const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
    if (extension) {
      try {
        const exports = await extension.activate();
        this.gitExports = exports;
        if (exports.getAPI) {
          this.git = exports.getAPI(1);
          setGitPath(this.git.git.path);
          this.logger.debug('repository.gitApi.connected', { gitPath: this.git.git.path });
          this.subscriptions.push(
            this.git.onDidOpenRepository(() => { void this.discover(); }),
            this.git.onDidCloseRepository(repository => {
              const root = gitParentKey(repository.rootUri.fsPath);
              this.gitParents = new Map([...this.gitParents].filter(([, parent]) => gitParentKey(parent.rootUri!.fsPath) !== root));
              this.events.fire();
              void this.discover();
            }),
          );
        }
      } catch (error) {
        this.logger.debug('repository.gitApi.unavailable', errorDetails(error));
      }
    }
    if (!this.git) {
      this.gitParentError = 'Yadif Tool requires the built-in Git extension to be enabled and available. Enable Git and reload VS Code 1.146.0.';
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
    this.logger.debug('repository.discovery.started', { generation, folders: folders.map(folder => folder.uri.fsPath) });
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
    const parentResolution = this.git ? await resolveGitParents(this.gitExports, this.git.repositories, realpath) : undefined;
    if (this.disposed || generation !== this.discovery) {
      this.logger.debug('repository.discovery.cancelled', { generation });
      return;
    }
    this.gitParents = parentResolution?.parents ?? new Map();
    if (parentResolution) { this.gitParentError = parentResolution.error; }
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
      const restore = this.config(root).get<boolean>('persistComparison', true) && isSelection(saved[root]);
      const selection = initialSelection(saved[root], restore);
      this.entries.set(root, { root, name: path.basename(root), selection, loading: false });
      this.logger.info(restore ? 'state.restored' : 'state.initialized', { root, selection });
      added.push(root);
      this.watch(root);
    }
    this.logger.info('repository.discovery.completed', { generation, roots: [...roots], errors });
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
    }).catch(error => {
      this.logger.warn('watch.error', { root, ...errorDetails(error) });
    });
  }

  private schedule(root: string): void {
    if (!this.config(root).get<boolean>('autoRefresh', true) || !this.entries.get(root)?.selection) { return; }
    clearTimeout(this.timers.get(root));
    this.logger.trace('comparison.refresh.scheduled', { root, debounceMs: 450 });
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
    this.logger.info('comparison.selection', { root, selection, clear: selection === undefined });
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
      .then(async () => {
        await this.context.workspaceState.update(stateKey, saved);
        this.logger.debug('state.saved', { roots: Object.keys(saved) });
      })
      .catch(error => {
        this.logger.error('state.save.failed', errorDetails(error));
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
    const started = Date.now();
    entry.loading = true;
    entry.error = undefined;
    this.logger.info('comparison.started', { root, base: entry.selection.base, target: entry.selection.target });
    this.events.fire();
    try {
      const result = await compare(root, entry.selection, {
        includeUntracked: this.config(root).get<boolean>('includeUntracked', true),
        detectRenames: this.config(root).get<boolean>('detectRenames', true),
        signal: controller.signal,
      });
      if (this.jobs.get(root) !== controller || this.disposed) {
        this.logger.debug('comparison.cancelled', { root, reason: 'Superseded or disposed', durationMs: Date.now() - started });
        return;
      }
      entry.result = result;
      this.logger.info('comparison.completed', {
        root, base: result.base, target: result.target, count: result.changes.length,
        changes: result.changes, durationMs: Date.now() - started,
      });
    } catch (error) {
      if (this.jobs.get(root) !== controller || controller.signal.aborted || this.disposed) {
        this.logger.debug('comparison.cancelled', { root, reason: 'Superseded, canceled, or disposed', durationMs: Date.now() - started });
        return;
      }
      entry.error = `${error instanceof Error ? error.message : String(error)} Select Base / Target again if the revision was removed.`;
      this.logger.error('comparison.failed', { root, ...errorDetails(error), durationMs: Date.now() - started });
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
    this.gitParents = new Map();
    for (const job of this.jobs.values()) { job.abort(); }
    for (const timer of this.timers.values()) { clearTimeout(timer); }
    for (const watchers of this.watchers.values()) { watchers.forEach(watcher => watcher.dispose()); }
    this.subscriptions.forEach(subscription => subscription.dispose());
    this.events.dispose();
  }
}
