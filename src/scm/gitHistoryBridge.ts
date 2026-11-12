import * as vscode from 'vscode';
import { errorDetails, Logger, silentLogger } from '../logging/logger';

export class GitHistoryBridge implements vscode.SourceControlHistoryProvider, vscode.Disposable {
  readonly source: vscode.SourceControlHistoryProvider;
  private readonly currentRefsChanged = new vscode.EventEmitter<void>();
  private readonly refsChanged = new vscode.EventEmitter<vscode.SourceControlHistoryItemRefsChangeEvent>();
  readonly onDidChangeCurrentHistoryItemRefs = this.currentRefsChanged.event;
  readonly onDidChangeHistoryItemRefs = this.refsChanged.event;
  private readonly subscriptions: vscode.Disposable[];
  private initialized = false;
  private disposed = false;

  constructor(readonly parent: vscode.SourceControl, private readonly logger: Logger = silentLogger) {
    const source = parent.historyProvider;
    if (!source) { throw new Error('The Git history provider is not available yet.'); }
    this.source = source;
    this.subscriptions = [
      source.onDidChangeCurrentHistoryItemRefs(() => {
        if (!this.disposed) { this.currentRefsChanged.fire(); }
      }),
      source.onDidChangeHistoryItemRefs(event => {
        if (!this.disposed) { this.refsChanged.fire(event); }
      }),
    ];
  }

  get currentHistoryItemRef(): vscode.SourceControlHistoryItemRef | undefined {
    return this.disposed ? undefined : this.source.currentHistoryItemRef;
  }

  get currentHistoryItemRemoteRef(): vscode.SourceControlHistoryItemRef | undefined {
    return this.disposed ? undefined : this.source.currentHistoryItemRemoteRef;
  }

  get currentHistoryItemBaseRef(): vscode.SourceControlHistoryItemRef | undefined {
    return this.disposed ? undefined : this.source.currentHistoryItemBaseRef;
  }

  initialize(): void {
    if (this.disposed || this.initialized) { return; }
    this.initialized = true;
    this.currentRefsChanged.fire();
    this.logger.info('graph.history.ready', {
      root: this.parent.rootUri?.fsPath,
      parentRef: this.currentHistoryItemRef,
      remoteRef: this.currentHistoryItemRemoteRef,
      baseRef: this.currentHistoryItemBaseRef,
    });
  }

  private get activeSource(): vscode.SourceControlHistoryProvider {
    if (this.disposed) { throw new Error('The Git history bridge has been disposed.'); }
    return this.source;
  }

  provideHistoryItemRefs(refs: string[] | undefined, token: vscode.CancellationToken): vscode.ProviderResult<vscode.SourceControlHistoryItemRef[]> {
    return this.activeSource.provideHistoryItemRefs(refs, token);
  }

  async provideHistoryItems(options: vscode.SourceControlHistoryOptions, token: vscode.CancellationToken): Promise<vscode.SourceControlHistoryItem[] | null | undefined> {
    const details = { root: this.parent.rootUri?.fsPath, refs: options.historyItemRefs };
    try {
      const items = await this.activeSource.provideHistoryItems(options, token);
      this.logger.debug('graph.history.loaded', { ...details, count: items?.length ?? 0 });
      return items;
    } catch (error) {
      if (token.isCancellationRequested) { this.logger.debug('graph.history.canceled', details); }
      else { this.logger.error('graph.history.failed', { ...details, ...errorDetails(error) }); }
      throw error;
    }
  }

  provideHistoryItemChanges(id: string, parentId: string | undefined, token: vscode.CancellationToken): vscode.ProviderResult<vscode.SourceControlHistoryItemChange[]> {
    return this.activeSource.provideHistoryItemChanges(id, parentId, token);
  }

  resolveHistoryItem(id: string, token: vscode.CancellationToken): vscode.ProviderResult<vscode.SourceControlHistoryItem> {
    return this.activeSource.resolveHistoryItem(id, token);
  }

  resolveHistoryItemChatContext(id: string, token: vscode.CancellationToken): vscode.ProviderResult<string> {
    return this.activeSource.resolveHistoryItemChatContext(id, token);
  }

  resolveHistoryItemChangeRangeChatContext(id: string, parentId: string, filePath: string, token: vscode.CancellationToken): vscode.ProviderResult<string> {
    return this.activeSource.resolveHistoryItemChangeRangeChatContext(id, parentId, filePath, token);
  }

  resolveHistoryItemRefsCommonAncestor(refs: string[], token: vscode.CancellationToken): vscode.ProviderResult<string> {
    return this.activeSource.resolveHistoryItemRefsCommonAncestor(refs, token);
  }

  dispose(): void {
    if (this.disposed) { return; }
    this.disposed = true;
    this.subscriptions.forEach(subscription => subscription.dispose());
    this.currentRefsChanged.dispose();
    this.refsChanged.dispose();
  }
}
