import * as vscode from 'vscode';
import { ComparisonManager } from './comparison/comparisonManager';
import { registerComparisonCommands } from './comparison/comparisonCommands';
import { ContentProvider } from './git/contentProvider';
import { NativeScmController } from './scm/nativeScmController';
import { OutputLogger } from './logging/outputLogger';
import { errorDetails, silentLogger } from './logging/logger';
import { setGitLogger } from './utils/gitProcess';

export interface YadifExtensionApi {
  manager: ComparisonManager;
  scm: NativeScmController;
  content: ContentProvider;
  log: OutputLogger;
}

export async function activate(context: vscode.ExtensionContext): Promise<YadifExtensionApi> {
  const log = new OutputLogger();
  log.info('extension.activating', { version: context.extension.packageJSON.version, vscode: vscode.version, platform: process.platform });
  setGitLogger(log);
  const manager = new ComparisonManager(context, log);
  const scm = new NativeScmController(manager, context.extensionUri, log);
  let activated = false;
  let scmError: unknown;
  const content = new ContentProvider(root => manager.config(root).get<number>('maxFileSizeMB', 10) * 1024 * 1024, log);
  context.subscriptions.push(manager, scm, content,
    vscode.workspace.registerFileSystemProvider(ContentProvider.scheme, content, { isCaseSensitive: true, isReadonly: true }),
    manager.onDidChange(() => {
      try { scm.refresh(); }
      catch (error) {
        scmError = error;
        if (activated) {
          log.error('scm.failed', errorDetails(error));
          void vscode.window.showErrorMessage(`yadif: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('git.decorations.enabled')) { scm.refresh(); }
    }),
    vscode.commands.registerCommand('yadif.showOutput', () => log.show()),
    new vscode.Disposable(() => setGitLogger(silentLogger)), log,
  );
  registerComparisonCommands(context, manager, scm, content, log);
  try {
    await manager.initialize();
    if (scmError) { throw scmError; }
    activated = true;
    log.info('extension.activated', { outputChannel: log.channel.name, repositories: manager.repositories.map(repo => repo.root) });
  } catch (error) {
    log.error('extension.activation.failed', errorDetails(error));
    void vscode.window.showErrorMessage(`yadif: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
  return { manager, scm, content, log };
}
