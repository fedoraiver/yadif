import * as path from 'node:path';
import type { ChangeStatus, FileChange, RepositoryComparison } from '../comparison/types';
import { filterChanges, statusNames } from './changeFilter';

export interface ScmResourceModel {
  change: FileChange;
  absolutePath: string;
  tooltip: string;
  badge: string;
  statusIcon: string;
  color: string;
  strikeThrough: boolean;
}

const statusDecorations: Record<ChangeStatus, { badge: string; statusIcon: string; color: string }> = {
  M: { badge: 'M', statusIcon: 'status-modified.svg', color: 'gitDecoration.modifiedResourceForeground' },
  A: { badge: 'A', statusIcon: 'status-added.svg', color: 'gitDecoration.addedResourceForeground' },
  D: { badge: 'D', statusIcon: 'status-deleted.svg', color: 'gitDecoration.deletedResourceForeground' },
  R: { badge: 'R', statusIcon: 'status-renamed.svg', color: 'gitDecoration.renamedResourceForeground' },
  C: { badge: 'C', statusIcon: 'status-copied.svg', color: 'gitDecoration.renamedResourceForeground' },
  U: { badge: 'U', statusIcon: 'status-untracked.svg', color: 'gitDecoration.untrackedResourceForeground' },
  T: { badge: 'T', statusIcon: 'status-type-changed.svg', color: 'gitDecoration.modifiedResourceForeground' },
  X: { badge: '!', statusIcon: 'status-conflict.svg', color: 'gitDecoration.conflictingResourceForeground' },
};

function visibleText(value: string): string {
  return value.replace(/[\x00-\x1f\x7f]/g, character => {
    if (character === '\n') { return '\\n'; }
    if (character === '\r') { return '\\r'; }
    if (character === '\t') { return '\\t'; }
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
}

export function scmResourceModels(repository: RepositoryComparison, filter: string): ScmResourceModel[] {
  return filterChanges(repository.result?.changes ?? [], filter).map(change => ({
    change,
    absolutePath: path.join(repository.root, ...change.path.split('/')),
    tooltip: `${statusNames[change.status]} (${change.status})\n${visibleText(change.path)}` +
      (change.oldPath === undefined ? '' : `\nFrom: ${visibleText(change.oldPath)}`) +
      (change.score === undefined ? '' : `\nSimilarity: ${change.score}%`),
    ...statusDecorations[change.status],
    strikeThrough: change.status === 'D',
  }));
}

export function scmProviderLabels(repositories: readonly RepositoryComparison[]): Map<string, string> {
  if (repositories.length === 1) { return new Map([[repositories[0].root, 'Yadif Tool']]); }
  const counts = new Map<string, number>();
  for (const repository of repositories) {
    counts.set(repository.name, (counts.get(repository.name) ?? 0) + 1);
  }
  return new Map(repositories.map(repository => [repository.root,
    `Yadif Tool · ${repository.name}${counts.get(repository.name)! > 1 ? ` (${repository.root})` : ''}`,
  ]));
}
