import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Endpoint, RepositoryComparison, ResolvedEndpoint } from '../comparison/types';
import { buildFileNodes, ComparisonNode, filterChanges, statusNames } from './comparisonTreeModel';

export type { ComparisonNode } from './comparisonTreeModel';

function endpointLabel(endpoint: Endpoint | ResolvedEndpoint | undefined): string {
  if (!endpoint) {
    return 'Select…';
  }
  if (endpoint.kind === 'revision' && 'sha' in endpoint) {
    const short = endpoint.sha.slice(0, 8);
    return endpoint.label === short || endpoint.label === endpoint.sha ? short : `${endpoint.label} (${short})`;
  }
  return endpoint.label;
}

export class ComparisonTreeProvider implements vscode.TreeDataProvider<ComparisonNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<ComparisonNode | undefined | void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(
    private readonly getRepositories: () => readonly RepositoryComparison[],
    private readonly getLayout: () => 'tree' | 'list',
    private readonly getFilter: () => string,
  ) {}

  refresh(): void {
    this.changed.fire();
  }

  dispose(): void {
    this.changed.dispose();
  }

  getChildren(node?: ComparisonNode): ComparisonNode[] {
    if (!node) {
      return this.getRepositories().map(repository => ({ kind: 'repository', root: repository.root }));
    }
    const repository = this.repository(node.root);
    if (!repository) {
      return [];
    }
    if (node.kind === 'repository') {
      const children: ComparisonNode[] = [
        { kind: 'endpoint', root: node.root, side: 'base' },
        { kind: 'endpoint', root: node.root, side: 'target' },
      ];
      if (repository.loading) {
        children.push({ kind: 'message', root: node.root, text: 'Comparing…' });
      }
      if (repository.error) {
        children.push({ kind: 'message', root: node.root, text: repository.error });
      } else if (repository.result) {
        children.push({ kind: 'changes', root: node.root });
      } else if (!repository.loading) {
        children.push({ kind: 'message', root: node.root, text: 'Select a base and target to compare.' });
      }
      return children;
    }
    if (node.kind !== 'changes' && node.kind !== 'folder') {
      return [];
    }
    const changes = filterChanges(repository.result?.changes ?? [], this.getFilter());
    if (node.kind === 'changes' && changes.length === 0) {
      return [{
        kind: 'message',
        root: node.root,
        text: this.getFilter().trim() ? 'No changes match the filter.' : 'No differences between these snapshots.',
      }];
    }
    return buildFileNodes(node.root, changes, this.getLayout(), node.kind === 'folder' ? node.path : '');
  }

  getTreeItem(node: ComparisonNode): vscode.TreeItem {
    const repository = this.repository(node.root);
    if (node.kind === 'repository') {
      const item = new vscode.TreeItem(repository?.name ?? path.basename(node.root), vscode.TreeItemCollapsibleState.Expanded);
      item.id = `repository:${node.root}`;
      item.description = node.root;
      item.tooltip = node.root;
      item.iconPath = new vscode.ThemeIcon('repo');
      item.contextValue = 'yadifRepository';
      return item;
    }
    if (node.kind === 'endpoint') {
      const endpoint = repository?.result?.[node.side] ?? repository?.selection?.[node.side];
      const item = new vscode.TreeItem(`${node.side === 'base' ? 'Base' : 'Target'}: ${endpointLabel(endpoint)}`);
      item.id = `endpoint:${node.root}:${node.side}`;
      item.contextValue = 'yadifEndpoint';
      item.iconPath = new vscode.ThemeIcon(node.side === 'base' ? 'circle-outline' : 'git-compare');
      item.tooltip = endpoint?.kind === 'revision'
        ? `${node.side === 'base' ? 'Base' : 'Target'}: ${endpoint.ref}${'sha' in endpoint ? `\n${endpoint.sha}` : ''}\nClick to change`
        : `${endpointLabel(endpoint)}\nClick to change`;
      item.command = {
        command: node.side === 'base' ? 'yadif.selectBase' : 'yadif.selectTarget',
        title: node.side === 'base' ? 'Select Base' : 'Select Target',
        arguments: [node],
      };
      return item;
    }
    if (node.kind === 'changes') {
      const all = repository?.result?.changes ?? [];
      const count = filterChanges(all, this.getFilter()).length;
      const item = new vscode.TreeItem(`Changes (${count})`, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `changes:${node.root}`;
      item.contextValue = 'yadifChanges';
      item.iconPath = new vscode.ThemeIcon('diff');
      item.description = count !== all.length ? `${all.length} total` : undefined;
      item.tooltip = this.getFilter().trim() ? `Filter: ${this.getFilter()}\n${count} of ${all.length} changes` : `${all.length} changed files`;
      return item;
    }
    if (node.kind === 'folder') {
      const item = new vscode.TreeItem(path.posix.basename(node.path), vscode.TreeItemCollapsibleState.Expanded);
      item.id = `folder:${node.root}:${node.path}`;
      item.resourceUri = vscode.Uri.file(path.join(node.root, ...node.path.split('/')));
      item.iconPath = vscode.ThemeIcon.Folder;
      item.tooltip = path.join(node.root, ...node.path.split('/'));
      item.contextValue = 'yadifFolder';
      return item;
    }
    if (node.kind === 'file') {
      const change = node.change;
      const item = new vscode.TreeItem(path.posix.basename(change.path));
      const directory = path.posix.dirname(change.path);
      const location = change.oldPath ? `${change.oldPath} → ${change.path}` : this.getLayout() === 'list' && directory !== '.' ? directory : '';
      item.id = `file:${node.root}:${change.status}:${change.oldPath ?? ''}:${change.path}`;
      item.resourceUri = vscode.Uri.file(path.join(node.root, ...change.path.split('/')));
      item.iconPath = vscode.ThemeIcon.File;
      item.description = `${change.status}${location ? `  ${location}` : ''}`;
      item.tooltip = `${statusNames[change.status]} (${change.status})\n${path.join(node.root, ...change.path.split('/'))}${change.oldPath ? `\nFrom: ${change.oldPath}${change.score === undefined ? '' : `\nSimilarity: ${change.score}%`}` : ''}`;
      item.contextValue = 'yadifFile';
      item.command = { command: 'yadif.openDiff', title: 'Open Diff', arguments: [node] };
      return item;
    }
    const item = new vscode.TreeItem(node.text);
    item.id = `message:${node.root}:${node.text}`;
    item.tooltip = node.text;
    item.iconPath = new vscode.ThemeIcon(repository?.error ? 'warning' : repository?.loading ? 'loading~spin' : 'info');
    return item;
  }

  private repository(root: string): RepositoryComparison | undefined {
    return this.getRepositories().find(repository => repository.root === root);
  }
}
