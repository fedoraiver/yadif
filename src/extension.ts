import * as vscode from 'vscode';
import { ComparisonManager } from './comparison/comparisonManager';
import { registerComparisonCommands } from './comparison/comparisonCommands';
import { ContentProvider } from './git/contentProvider';
import { ComparisonTreeProvider } from './views/comparisonTreeProvider';
import type { ComparisonNode } from './views/comparisonTreeProvider';
import { OutputLogger } from './logging/outputLogger';
import { errorDetails, silentLogger } from './logging/logger';
import { setGitLogger } from './utils/gitProcess';

export interface YadifExtensionApi {
  manager: ComparisonManager;
  tree: ComparisonTreeProvider;
  content: ContentProvider;
  log: OutputLogger;
  view: vscode.TreeView<ComparisonNode>;
}

export async function activate(context: vscode.ExtensionContext): Promise<YadifExtensionApi> {
  const log = new OutputLogger();
  log.info('extension.activating', { version: context.extension.packageJSON.version, vscode: vscode.version, platform: process.platform });
  setGitLogger(log);
  const manager = new ComparisonManager(context, log);
  let filter = '';
  const provider = new ComparisonTreeProvider(
    () => manager.repositories,
    () => manager.config().get<'tree' | 'list'>('layout', 'tree'),
    () => filter,
  );
  const view = vscode.window.createTreeView('yadif.comparison', { treeDataProvider: provider, showCollapseAll: true });
  const content = new ContentProvider(root => manager.config(root).get<number>('maxFileSizeMB', 10) * 1024 * 1024, log);
  const updateMessage = (): void => {
    view.message = [filter ? `Filter: ${filter}` : '', manager.discoveryError ?? ''].filter(Boolean).join('\n') || undefined;
  };
  context.subscriptions.push(manager, provider, view, content,
    vscode.workspace.registerFileSystemProvider(ContentProvider.scheme, content, { isCaseSensitive: true, isReadonly: true }),
    manager.onDidChange(() => { provider.refresh(); updateMessage(); }),
    vscode.commands.registerCommand('yadif.showOutput', () => log.show()),
    new vscode.Disposable(() => setGitLogger(silentLogger)), log,
  );
  registerComparisonCommands(context, manager, provider, content, value => {
    filter = value;
    updateMessage();
  }, log);
  try {
    await manager.initialize();
    log.info('extension.activated', { outputChannel: log.channel.name, repositories: manager.repositories.map(repo => repo.root) });
  } catch (error) {
    log.error('extension.activation.failed', errorDetails(error));
    void vscode.window.showErrorMessage(`yadif: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
  return { manager, tree: provider, content, log, view };
}
