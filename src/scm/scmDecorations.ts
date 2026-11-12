import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import type { ScmResourceModel } from './scmModel';

export interface ScmDecorationResource {
  uri: vscode.Uri;
  model: ScmResourceModel;
}

export class ScmDecorations implements vscode.FileDecorationProvider, vscode.Disposable {
  static readonly scheme = 'yadif-scm';
  private readonly changed = new vscode.EventEmitter<vscode.Uri[]>();
  readonly onDidChangeFileDecorations = this.changed.event;
  private resources = new Map<string, ScmDecorationResource>();
  private enabled = true;

  constructor(private readonly extensionUri: vscode.Uri) {}

  displayUri(root: string, absolutePath: string): vscode.Uri {
    const repositoryId = createHash('sha256').update(root).digest('hex');
    return vscode.Uri.file(absolutePath).with({ scheme: ScmDecorations.scheme, query: `repo=${repositoryId}` });
  }

  resourceDecorations(model: ScmResourceModel, enabled: boolean): vscode.SourceControlResourceDecorations {
    return {
      tooltip: model.tooltip,
      strikeThrough: model.strikeThrough,
      ...(enabled ? {} : {
        light: { iconPath: vscode.Uri.joinPath(this.extensionUri, 'resources', 'git-status', 'light', model.statusIcon) },
        dark: { iconPath: vscode.Uri.joinPath(this.extensionUri, 'resources', 'git-status', 'dark', model.statusIcon) },
      }),
    };
  }

  update(resources: readonly ScmDecorationResource[], enabled: boolean): void {
    const next = new Map(resources.map(resource => [resource.uri.toString(), resource]));
    const changed = new Map<string, vscode.Uri>();
    for (const [key, previous] of this.resources) {
      const current = next.get(key);
      if (this.enabled !== enabled || !current || previous.model.badge !== current.model.badge ||
        previous.model.color !== current.model.color || previous.model.tooltip !== current.model.tooltip) {
        changed.set(key, previous.uri);
      }
    }
    for (const [key, current] of next) {
      if (!this.resources.has(key)) { changed.set(key, current.uri); }
    }
    this.resources = next;
    this.enabled = enabled;
    if (changed.size) { this.changed.fire([...changed.values()]); }
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    if (!this.enabled || uri.scheme !== ScmDecorations.scheme) { return; }
    const model = this.resources.get(uri.toString())?.model;
    if (!model) { return; }
    const decoration = new vscode.FileDecoration(model.badge, model.tooltip, new vscode.ThemeColor(model.color));
    decoration.propagate = model.change.status !== 'D';
    return decoration;
  }

  dispose(): void {
    this.resources.clear();
    this.changed.dispose();
  }
}
