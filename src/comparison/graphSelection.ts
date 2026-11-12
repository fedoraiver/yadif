import * as path from 'node:path';
import type { Endpoint } from './types';

export interface GraphCommit {
  root: string;
  endpoint: Endpoint & { kind: 'revision' };
}

export function graphCommitArgument(provider: unknown, item: unknown, selection: readonly unknown[] = []): GraphCommit {
  if (selection.length || Array.isArray(item)) {
    throw new Error('Select a single Git commit to set a Yadif endpoint.');
  }
  if (!provider || typeof provider !== 'object' || !('id' in provider) || provider.id !== 'git' ||
    !('rootUri' in provider) || !provider.rootUri || typeof provider.rootUri !== 'object' ||
    !('scheme' in provider.rootUri) || provider.rootUri.scheme !== 'file' ||
    !('fsPath' in provider.rootUri) || typeof provider.rootUri.fsPath !== 'string' || !provider.rootUri.fsPath) {
    throw new Error('Choose a commit from a local Git repository in Graph.');
  }
  if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' ||
    ![40, 64].includes(item.id.length) || !/^[a-f0-9]+$/i.test(item.id)) {
    throw new Error('Choose a real Git commit. Incoming, outgoing, and other virtual nodes are not supported.');
  }
  const sha = item.id.toLowerCase();
  const subject = 'subject' in item && typeof item.subject === 'string' ? item.subject.trim() : '';
  return {
    root: provider.rootUri.fsPath,
    endpoint: { kind: 'revision', ref: sha, label: subject ? `${sha.slice(0, 8)} ${subject}` : sha.slice(0, 8) },
  };
}

export function graphRepositoryRoot(root: string, roots: readonly string[], platform = process.platform): string | undefined {
  const normalize = (value: string): string => platform === 'win32'
    ? path.win32.normalize(value).toLowerCase() : path.normalize(value);
  const candidate = normalize(root);
  return roots.find(value => normalize(value) === candidate);
}
