import * as path from 'node:path';
import { realpath } from 'node:fs/promises';
import * as vscode from 'vscode';
import { ContentProvider } from '../git/contentProvider';
import { resolveEndpoint } from '../git/revisions';
import { NativeScmController } from '../scm/nativeScmController';
import { ComparisonManager } from './comparisonManager';
import { defaultTarget, selectEndpoint, swapSelection } from './comparisonState';
import { pickEndpoint } from './revisionPicker';
import { diffSides } from './diffSides';
import { ComparisonResult, Endpoint, FileChange, RepositoryComparison, ResolvedEndpoint, head, workingTree } from './types';
import { errorDetails, Logger, silentLogger } from '../logging/logger';
import { graphCommitArgument, graphRepositoryRoot } from './graphSelection';

export function registerComparisonCommands(
  context: vscode.ExtensionContext,
  manager: ComparisonManager,
  provider: NativeScmController,
  content: ContentProvider,
  log: Logger = silentLogger,
): void {
  let generation = Date.now();
  const resultGenerations = new WeakMap<ComparisonResult, number>();
  const endpointEdits = new Map<string, number>();
  const beginEdit = (root: string): (() => boolean) => {
    const request = (endpointEdits.get(root) ?? 0) + 1;
    endpointEdits.set(root, request);
    return () => endpointEdits.get(root) === request && !!manager.get(root);
  };
  const repository = async (argument?: unknown): Promise<RepositoryComparison | undefined> => {
    const root = provider.rootFromArgument(argument);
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
    const current = beginEdit(repo.root);
    const summary = repo.selection ? `${repo.selection.base.label} → ${repo.selection.target.label}` : undefined;
    const endpoint = await pickEndpoint(repo.root, side, summary);
    if (!endpoint || !current()) { return; }
    await manager.setSelection(repo.root, selectEndpoint(repo.selection, side, endpoint,
      defaultTarget(manager.config(repo.root).get<string>('defaultTarget', 'workingTree'))));
  };
  const compareTarget = async (target: Endpoint, argument?: unknown): Promise<void> => {
    const repo = await repository(argument);
    if (!repo) { return; }
    const current = beginEdit(repo.root);
    const base = repo.selection?.base ?? await pickEndpoint(repo.root, 'base');
    if (base && current()) { await manager.setSelection(repo.root, { base, target }); }
  };
  const fileUris = (repo: RepositoryComparison, change: FileChange): [vscode.Uri, vscode.Uri] => {
    if (!repo.result) { throw new Error('Comparison is not ready. Refresh and try again.'); }
    let resultGeneration = resultGenerations.get(repo.result);
    if (resultGeneration === undefined) {
      resultGeneration = ++generation;
      resultGenerations.set(repo.result, resultGeneration);
    }
    const make = (endpoint: ResolvedEndpoint, filePath: string, empty: boolean): vscode.Uri =>
      content.uri({ root: repo.root, endpoint, path: filePath, empty }, endpoint.kind === 'revision' ? 0 : resultGeneration);
    const sides = diffSides(change);
    return [
      make(repo.result.base, sides.base.path, sides.base.empty),
      repo.result.target.kind === 'workingTree' && !sides.target.empty
        ? vscode.Uri.file(path.join(repo.root, sides.target.path))
        : make(repo.result.target, sides.target.path, sides.target.empty),
    ];
  };
  const register = (id: string, handler: (...args: unknown[]) => Promise<void> | void): void => {
    context.subscriptions.push(vscode.commands.registerCommand(`yadif.${id}`, async (...args: unknown[]) => {
      log.info('command.started', { command: `yadif.${id}`, root: provider.rootFromArgument(args[0]) });
      try {
        await handler(...args);
        log.info('command.completed', { command: `yadif.${id}` });
      } catch (error) {
        log.error('command.failed', { command: `yadif.${id}`, ...errorDetails(error) });
        void vscode.window.showErrorMessage(`yadif: ${error instanceof Error ? error.message : String(error)}`);
      }
    }));
  };
  register('selectBase', argument => select('base', argument));
  register('selectTarget', argument => select('target', argument));
  register('editEndpoints', async argument => {
    const repo = await repository(argument);
    if (!repo) { return; }
    const choice = await vscode.window.showQuickPick([
      { label: 'Base', description: repo.selection?.base.label ?? 'Select…', side: 'base' as const },
      { label: 'Target', description: repo.selection?.target.label ?? 'Select…', side: 'target' as const },
    ], { title: 'yadif: Edit Comparison Endpoints' });
    if (!choice) { return; }
    const current = provider.get(repo.root);
    if (!current) { throw new Error('Repository is no longer available. Refresh repositories and select again.'); }
    await select(choice.side, current.sourceControl);
  });
  register('compareWorkingTree', argument => compareTarget(workingTree(), argument));
  register('compareHead', argument => compareTarget(head(), argument));
  register('swap', async argument => {
    const repo = await repository(argument);
    if (repo?.selection) { beginEdit(repo.root); await manager.setSelection(repo.root, swapSelection(repo.selection)); }
  });
  register('clear', async argument => {
    const repo = await repository(argument);
    if (repo) { beginEdit(repo.root); await manager.setSelection(repo.root); }
  });
  register('refresh', async argument => {
    const root = provider.rootFromArgument(argument);
    if (root) { await manager.refresh(root); } else { await manager.refreshAll(); }
  });
  register('toggleLayout', async () => {
    const choice = await vscode.window.showQuickPick([
      { label: 'View as Tree', command: 'workbench.scm.action.setTreeViewMode' },
      { label: 'View as List', command: 'workbench.scm.action.setListViewMode' },
    ], { title: 'yadif: Source Control View' });
    if (choice) { await vscode.commands.executeCommand(choice.command); }
  });
  register('filter', async () => {
    const value = await vscode.window.showInputBox({ title: 'yadif: Filter Files', prompt: 'Relative path or status (M, A, D, R, C, U); leave blank to clear' });
    if (value !== undefined) { provider.setFilter(value.trim()); }
  });
  register('openDiff', async argument => {
    const node = provider.fileFromArgument(argument);
    if (!node) { return; }
    const repo = manager.get(node.root);
    if (!repo?.result) { throw new Error('Comparison is not ready. Refresh and try again.'); }
    if (!repo.result.changes.includes(node.change)) { throw new Error('The comparison changed. Select the file again.'); }
    const [left, right] = fileUris(repo, node.change);
    const title = path.posix.basename(node.change.path);
    const matches = (tab: vscode.Tab | undefined): boolean => tab?.input instanceof vscode.TabInputTextDiff &&
      tab.input.original.toString() === left.toString() && tab.input.modified.toString() === right.toString();
    const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (matches(activeTab) && activeTab?.label === title) {
      log.info('diff.reused', { root: repo.root, path: node.change.path });
      return;
    }
    const existingGroup = matches(activeTab) ? vscode.window.tabGroups.activeTabGroup
      : vscode.window.tabGroups.all.find(group => group.tabs.some(matches));
    const viewColumn = existingGroup?.viewColumn;
    const existingTab = existingGroup?.tabs.find(matches);
    if (existingTab && existingTab.label !== title && !await vscode.window.tabGroups.close(existingTab, true)) {
      throw new Error('Could not update the Diff title. Close the old tab and open the comparison again.');
    }
    log.info('diff.open', { root: repo.root, change: node.change, left: left.toString(), right: right.toString() });
    await vscode.commands.executeCommand('vscode.diff', left, right, title,
      { preview: true, ...(viewColumn !== undefined ? { viewColumn } : {}) });
    log.info('diff.opened', { root: repo.root, path: node.change.path });
  });
  register('openFile', async argument => {
    const node = provider.fileFromArgument(argument);
    if (!node) { return; }
    const uri = vscode.Uri.file(path.join(node.root, node.change.path));
    try { await vscode.workspace.fs.stat(uri); }
    catch { throw new Error(`Working file does not exist: ${node.change.path}`); }
    await vscode.commands.executeCommand('vscode.open', uri);
  });
  register('openAll', async argument => {
    const repo = await repository(argument);
    if (!repo?.result?.changes.length) { void vscode.window.showInformationMessage('yadif: No changes to open.'); return; }
    const resources = repo.result.changes.map(change => {
      const [left, right] = fileUris(repo, change);
      const sides = diffSides(change);
      return [vscode.Uri.file(path.join(repo.root, change.path)), sides.base.empty ? undefined : left, sides.target.empty ? undefined : right];
    });
    log.info('multidiff.open', { root: repo.root, count: resources.length, changes: repo.result.changes });
    await vscode.commands.executeCommand('vscode.changes', `${repo.name}: ${repo.result.base.label} ↔ ${repo.result.target.label}`, resources);
    log.info('multidiff.opened', { root: repo.root, count: resources.length });
  });
  const selectFromGraph = async (side: 'base' | 'target', sourceControl: unknown, item: unknown, selection: unknown[]): Promise<void> => {
    const argumentRoot = provider.rootFromArgument(sourceControl);
    const entry = argumentRoot ? provider.get(argumentRoot) : undefined;
    const gitSourceControl = entry && entry.sourceControl === sourceControl ? entry.parent : sourceControl;
    const commit = graphCommitArgument(gitSourceControl, item, selection);
    const root = graphRepositoryRoot(await realpath(commit.root), manager.repositories.map(repo => repo.root));
    if (!root) { throw new Error('This Git repository is not available in Yadif. Refresh repositories and try again.'); }
    const current = beginEdit(root);
    const endpoint = await resolveEndpoint(root, commit.endpoint);
    if (!current() || endpoint.kind !== 'revision') { return; }
    const repo = manager.get(root)!;
    log.info('graph.endpoint.selected', { root, side, endpoint });
    await manager.setSelection(root, selectEndpoint(repo.selection, side,
      { ...commit.endpoint, ref: endpoint.sha }, workingTree()));
  };
  register('setBaseFromGraph', (sourceControl, item, ...selection) => selectFromGraph('base', sourceControl, item, selection));
  register('setTargetFromGraph', (sourceControl, item, ...selection) => selectFromGraph('target', sourceControl, item, selection));
}
