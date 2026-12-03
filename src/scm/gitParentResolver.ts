import { realpath } from 'node:fs/promises';
import * as path from 'node:path';
import type * as vscode from 'vscode';

interface RepositoryRoot {
  readonly rootUri: Pick<vscode.Uri, 'scheme' | 'fsPath'>;
}

export interface GitParentResolution {
  readonly parents: ReadonlyMap<string, vscode.SourceControl>;
  readonly error?: string;
}

const unsupportedMessage = 'Yadif Tool cannot associate its repository with the built-in Git provider. The internal Git interface could not be validated. Update Yadif for your VS Code version.';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function localRoot(value: unknown): value is RepositoryRoot['rootUri'] {
  return record(value) && value.scheme === 'file' && typeof value.fsPath === 'string' && value.fsPath.length > 0;
}

function sourceControl(value: unknown): value is vscode.SourceControl {
  return record(value) && value.id === 'git' && typeof value.label === 'string' && localRoot(value.rootUri) &&
    typeof value.createResourceGroup === 'function' && typeof value.dispose === 'function';
}

export function gitParentKey(root: string, platform = process.platform): string {
  return platform === 'win32' ? path.win32.normalize(root).toLowerCase() : path.normalize(root);
}

/** Reads the Git internals needed for native SCM parent association. */
export async function resolveGitParents(
  extension: unknown,
  repositories: readonly RepositoryRoot[],
  resolveRoot: (root: string) => Promise<string> = realpath,
  platform = process.platform,
): Promise<GitParentResolution> {
  const parents = new Map<string, vscode.SourceControl>();
  try {
    if (!record(extension) || !('model' in extension)) { return { parents, error: unsupportedMessage }; }
    const model: unknown = extension.model;
    if (model === undefined && repositories.length === 0) { return { parents }; }
    if (!record(model) || !Array.isArray(model.repositories)) { return { parents, error: unsupportedMessage }; }

    const roots = new Map<string, Promise<string>>();
    const canonical = (root: string): Promise<string> => {
      let pending = roots.get(root);
      if (!pending) {
        pending = resolveRoot(root).then(value => gitParentKey(value, platform));
        roots.set(root, pending);
      }
      return pending;
    };
    const openResults = await Promise.allSettled(repositories.map(async repository => {
      if (!localRoot(repository.rootUri)) { throw new Error('Git repository is not a local filesystem repository.'); }
      return canonical(repository.rootUri.fsPath);
    }));
    const openRoots = new Set(openResults.flatMap(result => result.status === 'fulfilled' ? [result.value] : []));
    let invalid = openResults.some(result => result.status === 'rejected');
    const ambiguous = new Set<string>();
    for (const repository of model.repositories as unknown[]) {
      if (!record(repository) || typeof repository.root !== 'string') { invalid = true; continue; }
      try {
        const root = await canonical(repository.root);
        if (!openRoots.has(root) || ambiguous.has(root)) { continue; }
        // VS Code 1.149 wraps the native SourceControl in its own Git object.
        const control = repository.sourceControl;
        const parent = record(control) && 'sourceControl' in control ? control.sourceControl : control;
        if (!sourceControl(parent) || await canonical(parent.rootUri!.fsPath) !== root) {
          invalid = true;
          continue;
        }
        if (parents.has(root) && parents.get(root) !== parent) {
          parents.delete(root);
          ambiguous.add(root);
          invalid = true;
          continue;
        }
        parents.set(root, parent);
      } catch {
        invalid = true;
      }
    }
    return { parents, ...(invalid ? { error: unsupportedMessage } : {}) };
  } catch {
    return { parents: new Map(), error: unsupportedMessage };
  }
}
