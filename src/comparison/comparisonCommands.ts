import * as path from 'node:path';
import * as vscode from 'vscode';
import { ContentProvider } from '../git/contentProvider';
import { ComparisonTreeProvider, ComparisonNode } from '../views/comparisonTreeProvider';
import { ComparisonManager } from './comparisonManager';
import { defaultTarget, selectEndpoint, swapSelection } from './comparisonState';
import { pickEndpoint } from './revisionPicker';
import { diffSides } from './diffSides';
import { Endpoint, FileChange, RepositoryComparison, ResolvedEndpoint, head, workingTree } from './types';
import { errorDetails, Logger, silentLogger } from '../logging/logger';

function rootArgument(argument: unknown): string | undefined {
  if (typeof argument === 'object' && argument !== null && 'root' in argument && typeof argument.root === 'string') {
    return argument.root;
  }
  return undefined;
}

export function registerComparisonCommands(
  context: vscode.ExtensionContext,
  manager: ComparisonManager,
  provider: ComparisonTreeProvider,
  content: ContentProvider,
  setFilter: (value: string) => void,
  log: Logger = silentLogger,
): void {
  let generation = 0;
  const repository = async (argument?: unknown): Promise<RepositoryComparison | undefined> => {
    const root = rootArgument(argument);
    if (root) { return manager.get(root); }
    if (!manager.repositories.length) { await manager.discover(); }
    const repositories = manager.repositories;
    if (!repositories.length) {
      if (manager.discoveryError) { void vscode.window.showErrorMessage(`yadif: ${manager.discoveryError}`); }
      else { void vscode.window.showInformationMessage('yadif: Open a folder containing a Git repository first.'); }
      return;
    }
    if (repositories.length === 1) { return repositories[0]; }
    const picked = await vscode.window.showQuickPick(repositories.map(repo => ({ label: repo.name, description: repo.root, repo })), {
      title: 'yadif: Select Repository', matchOnDescription: true,
    });
    return picked?.repo;
  };
  const select = async (side: 'base' | 'target', argument?: unknown): Promise<void> => {
    const repo = await repository(argument);
    if (!repo) { return; }
    const summary = repo.selection ? `${repo.selection.base.label} → ${repo.selection.target.label}` : undefined;
    const endpoint = await pickEndpoint(repo.root, side, summary);
    if (!endpoint) { return; }
    await manager.setSelection(repo.root, selectEndpoint(repo.selection, side, endpoint,
      defaultTarget(manager.config(repo.root).get<string>('defaultTarget', 'workingTree'))));
  };
  const compareTarget = async (target: Endpoint, argument?: unknown): Promise<void> => {
    const repo = await repository(argument);
    if (!repo) { return; }
    const base = repo.selection?.base ?? await pickEndpoint(repo.root, 'base');
    if (base) { await manager.setSelection(repo.root, { base, target }); }
  };
  const fileUris = (repo: RepositoryComparison, change: FileChange): [vscode.Uri, vscode.Uri] => {
    if (!repo.result) { throw new Error('Comparison is not ready. Refresh and try again.'); }
    const make = (endpoint: ResolvedEndpoint, filePath: string, empty: boolean): vscode.Uri =>
      content.uri({ root: repo.root, endpoint, path: filePath, empty }, endpoint.kind === 'revision' ? 0 : generation);
    const sides = diffSides(change);
    return [
      make(repo.result.base, sides.base.path, sides.base.empty),
      make(repo.result.target, sides.target.path, sides.target.empty),
    ];
  };
  const register = (id: string, handler: (argument?: unknown) => Promise<void> | void): void => {
    context.subscriptions.push(vscode.commands.registerCommand(`yadif.${id}`, async (argument?: unknown) => {
      log.info('command.started', { command: `yadif.${id}`, root: rootArgument(argument) });
      try {
        await handler(argument);
        log.info('command.completed', { command: `yadif.${id}` });
      } catch (error) {
        log.error('command.failed', { command: `yadif.${id}`, ...errorDetails(error) });
        void vscode.window.showErrorMessage(`yadif: ${error instanceof Error ? error.message : String(error)}`);
      }
    }));
  };
  register('selectBase', argument => select('base', argument));
  register('selectTarget', argument => select('target', argument));
  register('compareWorkingTree', argument => compareTarget(workingTree(), argument));
  register('compareHead', argument => compareTarget(head(), argument));
  register('swap', async argument => {
    const repo = await repository(argument);
    if (repo?.selection) { await manager.setSelection(repo.root, swapSelection(repo.selection)); }
  });
  register('clear', async argument => {
    const repo = await repository(argument);
    if (repo) { await manager.setSelection(repo.root); }
  });
  register('refresh', async argument => {
    const root = rootArgument(argument);
    if (root) { await manager.refresh(root); } else { await manager.refreshAll(); }
  });
  register('toggleLayout', async () => {
    const current = manager.config().get<string>('layout', 'tree');
    await manager.config().update('layout', current === 'tree' ? 'list' : 'tree', vscode.ConfigurationTarget.Workspace);
  });
  register('filter', async () => {
    const value = await vscode.window.showInputBox({ title: 'yadif: Filter Files', prompt: 'Relative path or status (M, A, D, R, C, U); leave blank to clear' });
    if (value !== undefined) { setFilter(value.trim()); provider.refresh(); }
  });
  register('openDiff', async argument => {
    const node = argument as ComparisonNode | undefined;
    if (node?.kind !== 'file') { return; }
    const repo = manager.get(node.root);
    if (!repo?.result) { throw new Error('Comparison is not ready. Refresh and try again.'); }
    if (!repo.result.changes.includes(node.change)) { throw new Error('The comparison changed. Select the file again.'); }
    ++generation;
    const [left, right] = fileUris(repo, node.change);
    log.info('diff.open', { root: repo.root, change: node.change, left: left.toString(), right: right.toString() });
    await vscode.commands.executeCommand('vscode.diff', left, right,
      `${path.posix.basename(node.change.path)} (${repo.result.base.label} ↔ ${repo.result.target.label})`, { preview: true });
    log.info('diff.opened', { root: repo.root, path: node.change.path });
  });
  register('openFile', async argument => {
    const node = argument as ComparisonNode | undefined;
    if (node?.kind !== 'file') { return; }
    const uri = vscode.Uri.file(path.join(node.root, node.change.path));
    try { await vscode.workspace.fs.stat(uri); }
    catch { throw new Error(`Working file does not exist: ${node.change.path}`); }
    await vscode.commands.executeCommand('vscode.open', uri);
  });
  register('openAll', async argument => {
    const repo = await repository(argument);
    if (!repo?.result?.changes.length) { void vscode.window.showInformationMessage('yadif: No changes to open.'); return; }
    ++generation;
    const resources = repo.result.changes.map(change => {
      const [left, right] = fileUris(repo, change);
      const sides = diffSides(change);
      return [vscode.Uri.file(path.join(repo.root, change.path)), sides.base.empty ? undefined : left, sides.target.empty ? undefined : right];
    });
    log.info('multidiff.open', { root: repo.root, count: resources.length, changes: repo.result.changes });
    await vscode.commands.executeCommand('vscode.changes', `${repo.name}: ${repo.result.base.label} ↔ ${repo.result.target.label}`, resources);
    log.info('multidiff.opened', { root: repo.root, count: resources.length });
  });
}
