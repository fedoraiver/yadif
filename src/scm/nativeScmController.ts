import * as vscode from 'vscode';
import type { ComparisonManager } from '../comparison/comparisonManager';
import type { FileChange } from '../comparison/types';
import { Logger, silentLogger } from '../logging/logger';
import { ScmResourceModel, scmProviderLabels, scmResourceModels } from './scmModel';
import { ScmDecorationResource, ScmDecorations } from './scmDecorations';
import { formatComparisonSummary } from './comparisonSummary';
import { GitHistoryBridge } from './gitHistoryBridge';

export interface ScmFileArgument {
  root: string;
  change: FileChange;
}

interface ScmRow {
  resource: vscode.SourceControlResourceState;
  model: ScmResourceModel;
  badgesEnabled: boolean;
}

export interface NativeScmRepository {
  readonly root: string;
  readonly parent: vscode.SourceControl;
  readonly sourceControl: vscode.SourceControl;
  readonly changes: vscode.SourceControlResourceGroup;
  history?: GitHistoryBridge;
}

export class NativeScmController implements vscode.Disposable {
  private readonly entries = new Map<string, NativeScmRepository>();
  private readonly rows = new Map<string, Map<string, ScmRow>>();
  private files = new Map<vscode.SourceControlResourceState, ScmFileArgument>();
  private displayed: (ScmDecorationResource & { root: string })[] = [];
  private readonly parentSubscriptions = new Map<string, vscode.Disposable>();
  private readonly waiting = new Set<string>();
  private registration?: vscode.Disposable;
  private parentError?: string;
  private filter = '';
  private disposed = false;
  readonly decorations: ScmDecorations;

  constructor(
    private readonly manager: Pick<ComparisonManager, 'repositories' | 'getGitParent' | 'gitParentError'>,
    extensionUri: vscode.Uri,
    private readonly logger: Logger = silentLogger,
  ) { this.decorations = new ScmDecorations(extensionUri); }

  get repositories(): readonly NativeScmRepository[] { return [...this.entries.values()]; }
  get(root: string): NativeScmRepository | undefined { return this.entries.get(root); }

  setFilter(value: string): void {
    this.filter = value;
    this.refresh();
  }

  refresh(): void {
    if (this.disposed) { return; }
    const repositories = this.manager.repositories;
    const labels = scmProviderLabels(repositories);
    if (this.parentError !== this.manager.gitParentError) {
      this.parentError = this.manager.gitParentError;
      if (this.parentError) {
        this.logger.error('scm.parent.unavailable', { message: this.parentError });
        void vscode.window.showErrorMessage(`yadif: ${this.parentError}`);
      }
    }
    for (const [root, entry] of this.entries) {
      if (labels.get(root) === entry.sourceControl.label && this.manager.getGitParent(root) === entry.parent) { continue; }
      this.disposeEntry(entry);
      this.entries.delete(root);
    }
    for (const root of this.waiting) { if (!labels.has(root)) { this.waiting.delete(root); } }
    const enabled = this.badgesEnabled();
    const files = new Map<vscode.SourceControlResourceState, ScmFileArgument>();
    const displayed: (ScmDecorationResource & { root: string })[] = [];
    for (const repository of repositories) {
      const parent = this.manager.getGitParent(repository.root);
      if (!parent) {
        if (!this.waiting.has(repository.root)) {
          this.waiting.add(repository.root);
          this.logger.debug('scm.parent.waiting', { root: repository.root });
        }
        continue;
      }
      this.waiting.delete(repository.root);
      let entry = this.entries.get(repository.root);
      if (!entry) {
        entry = this.create(repository.root, labels.get(repository.root)!, parent);
        this.entries.set(repository.root, entry);
      }
      const summary = formatComparisonSummary(repository);
      const previousSummary = entry.sourceControl.statusBarCommands?.[0];
      if (previousSummary?.title !== summary.title || previousSummary?.tooltip !== summary.tooltip) {
        entry.sourceControl.statusBarCommands = [{
          command: 'yadif.editEndpoints', title: summary.title, tooltip: summary.tooltip,
          arguments: [entry.sourceControl],
        }];
      }
      this.updateHistory(entry);
      const models = scmResourceModels(repository, this.filter);
      const previousRows = this.rows.get(repository.root);
      const nextRows = new Map<string, ScmRow>();
      const resources = models.map(model => {
        const previous = previousRows?.get(model.absolutePath);
        let resource: vscode.SourceControlResourceState;
        if (previous && previous.badgesEnabled === enabled &&
          previous.model.tooltip === model.tooltip && previous.model.strikeThrough === model.strikeThrough &&
          previous.model.badge === model.badge && previous.model.statusIcon === model.statusIcon &&
          previous.model.color === model.color) {
          resource = previous.resource;
        } else {
          const commandArguments: vscode.SourceControlResourceState[] = [];
          resource = {
            resourceUri: this.decorations.displayUri(repository.root, model.absolutePath),
            contextValue: 'yadifFile',
            decorations: this.decorations.resourceDecorations(model, enabled),
            command: { command: 'yadif.openDiff', title: 'Open Diff', arguments: commandArguments },
          };
          commandArguments.push(resource);
        }
        nextRows.set(model.absolutePath, { resource, model, badgesEnabled: enabled });
        files.set(resource, { root: repository.root, change: model.change });
        displayed.push({ root: repository.root, uri: resource.resourceUri, model });
        return resource;
      });
      this.rows.set(repository.root, nextRows);
      const label = repository.error ? 'Changes (Comparison failed)' : 'Changes';
      if (entry.changes.label !== label) { entry.changes.label = label; }
      const current = entry.changes.resourceStates;
      if (current.length !== resources.length || resources.some((resource, index) => current[index] !== resource)) {
        entry.changes.resourceStates = resources;
      }
      if (entry.sourceControl.count !== resources.length) { entry.sourceControl.count = resources.length; }
      this.logger.debug('scm.updated', {
        root: repository.root,
        base: repository.result?.base ?? repository.selection?.base,
        target: repository.result?.target ?? repository.selection?.target,
        loading: repository.loading,
        error: repository.error,
        filter: this.filter,
        decorationMode: enabled ? 'badges' : 'icons',
        changes: models.map(model => model.change),
      });
    }
    this.files = files;
    this.displayed = displayed;
    this.decorations.update(displayed, enabled);
  }

  rootFromArgument(argument: unknown): string | undefined {
    for (const entry of this.entries.values()) {
      if (argument === entry.sourceControl || argument === entry.changes) {
        return entry.root;
      }
    }
    return this.fileFromArgument(argument)?.root;
  }

  fileFromArgument(argument: unknown): ScmFileArgument | undefined {
    return this.files.get(argument as vscode.SourceControlResourceState);
  }

  private badgesEnabled(): boolean {
    return vscode.workspace.getConfiguration('git').get<boolean>('decorations.enabled', true);
  }

  private updateHistory(entry: NativeScmRepository): void {
    const source = entry.parent.historyProvider;
    if (entry.history?.source === source) { return; }
    if (entry.history) {
      entry.sourceControl.historyProvider = undefined;
      entry.history.dispose();
      entry.history = undefined;
    }
    if (!source) {
      this.logger.debug('graph.history.pending', { root: entry.root });
      return;
    }
    const history = new GitHistoryBridge(entry.parent, this.logger);
    try { entry.sourceControl.historyProvider = history; }
    catch (error) { history.dispose(); throw error; }
    entry.history = history;
    history.initialize();
  }

  private create(root: string, label: string, parent: vscode.SourceControl): NativeScmRepository {
    let sourceControl: vscode.SourceControl;
    try {
      if (vscode.scm.createSourceControl.length === 5) {
        // VS Code 1.149 removed the isHidden argument, moving parent to the fifth slot.
        const createSourceControl = vscode.scm.createSourceControl as (
          id: string, label: string, rootUri: vscode.Uri | undefined, iconPath: vscode.IconPath | undefined, parent: vscode.SourceControl,
        ) => vscode.SourceControl;
        sourceControl = createSourceControl('yadif', label, undefined, undefined, parent);
      } else {
        sourceControl = vscode.scm.createSourceControl('yadif', label, undefined, undefined, false, parent);
      }
    } catch {
      throw new Error('Yadif requires the experimental SCM APIs. Fully exit VS Code, then launch it with --enable-proposed-api=yadif.yadif.');
    }
    sourceControl.inputBox.visible = false;
    sourceControl.inputBox.enabled = false;
    const changes = sourceControl.createResourceGroup('changes', 'Changes');
    changes.hideWhenEmpty = false;
    this.registration ??= vscode.window.registerFileDecorationProvider(this.decorations);
    const entry: NativeScmRepository = { root, parent, sourceControl, changes };
    this.parentSubscriptions.set(root, sourceControl.onDidDisposeParent(() => {
      if (this.entries.get(root) !== entry) { return; }
      this.entries.delete(root);
      this.disposeEntry(entry);
      for (const [resource, file] of this.files) { if (file.root === root) { this.files.delete(resource); } }
      this.displayed = this.displayed.filter(resource => resource.root !== root);
      this.decorations.update(this.displayed, this.badgesEnabled());
    }));
    this.logger.info('scm.registered', { root, label, parentRoot: parent.rootUri?.fsPath, inputVisible: sourceControl.inputBox.visible });
    return entry;
  }

  private disposeEntry(entry: NativeScmRepository): void {
    this.parentSubscriptions.get(entry.root)?.dispose();
    this.parentSubscriptions.delete(entry.root);
    entry.history?.dispose();
    this.rows.delete(entry.root);
    entry.changes.dispose();
    entry.sourceControl.dispose();
    this.logger.debug('scm.disposed', { root: entry.root });
  }

  dispose(): void {
    if (this.disposed) { return; }
    this.disposed = true;
    this.entries.forEach(entry => this.disposeEntry(entry));
    this.entries.clear();
    this.files.clear();
    this.waiting.clear();
    this.displayed = [];
    this.registration?.dispose();
    this.decorations.dispose();
  }
}
