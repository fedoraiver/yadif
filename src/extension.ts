import * as vscode from 'vscode';
import { ComparisonManager } from './comparison/comparisonManager';
import { registerComparisonCommands } from './comparison/comparisonCommands';
import { ContentProvider } from './git/contentProvider';
import { ComparisonTreeProvider } from './views/comparisonTreeProvider';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const manager = new ComparisonManager(context);
  let filter = '';
  const provider = new ComparisonTreeProvider(
    () => manager.repositories,
    () => manager.config().get<'tree' | 'list'>('layout', 'tree'),
    () => filter,
  );
  const view = vscode.window.createTreeView('yadif.comparison', { treeDataProvider: provider, showCollapseAll: true });
  const content = new ContentProvider(root => manager.config(root).get<number>('maxFileSizeMB', 10) * 1024 * 1024);
  const updateMessage = (): void => {
    view.message = [filter ? `Filter: ${filter}` : '', manager.discoveryError ?? ''].filter(Boolean).join('\n') || undefined;
  };
  context.subscriptions.push(manager, provider, view, content,
    vscode.workspace.registerFileSystemProvider(ContentProvider.scheme, content, { isCaseSensitive: true, isReadonly: true }),
    manager.onDidChange(() => { provider.refresh(); updateMessage(); }),
  );
  registerComparisonCommands(context, manager, provider, content, value => {
    filter = value;
    updateMessage();
  });
  try { await manager.initialize(); }
  catch (error) { void vscode.window.showErrorMessage(`yadif: ${error instanceof Error ? error.message : String(error)}`); }
}
