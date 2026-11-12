import { execFile } from 'node:child_process';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export interface ValidationRepository {
  root: string;
  base: string;
  target: string;
  specialPath: string;
}

export interface ValidationFixture {
  runDirectory: string;
  workspace: string;
  repositories: ValidationRepository[];
}

export async function createValidationFixture(runDirectory: string): Promise<ValidationFixture> {
  const repositories: ValidationRepository[] = [];
  for (const name of ['first-repository', 'second-repository']) {
    const root = path.join(runDirectory, 'fixtures', name);
    await mkdir(root, { recursive: true });
    const git = async (...args: string[]): Promise<string> => (await execute('git', args, {
      cwd: root, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' },
    })).stdout.trim();
    const write = async (file: string, content: string): Promise<void> => {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), content);
    };
    await git('init', '--initial-branch=main');
    await git('config', 'user.name', 'yadif validation');
    await git('config', 'user.email', 'validation@example.invalid');
    await git('config', 'core.autocrlf', 'false');
    await git('config', 'commit.gpgsign', 'false');
    const specialPath = 'nested/\u4e2d\u6587 space & $().txt';
    await write('modify.txt', 'base content\n');
    await write('delete.txt', 'deleted content\n');
    await write('old name.txt', 'A distinctive unchanged rename fixture with enough content for exact rename detection.\n');
    await write('stable.txt', 'unchanged content\n');
    await write(specialPath, 'base unicode path\n');
    await write('.gitignore', '*.ignored\n');
    await git('add', '--all');
    await git('-c', 'core.hooksPath=', 'commit', '-m', 'Base snapshot');
    const base = await git('rev-parse', 'HEAD');
    await write('modify.txt', 'target content\n');
    await write('added.txt', 'added content\n');
    await write(specialPath, 'target unicode path\n');
    await rm(path.join(root, 'delete.txt'));
    await rename(path.join(root, 'old name.txt'), path.join(root, 'new name.txt'));
    await git('add', '--all');
    await git('-c', 'core.hooksPath=', 'commit', '-m', 'Target snapshot');
    const target = await git('rev-parse', 'HEAD');
    await write('modify.txt', 'staged content\n');
    await write('staged-added.txt', 'staged addition\n');
    await git('add', '--', 'modify.txt', 'staged-added.txt');
    await write('modify.txt', 'working content\n');
    await write('loose.txt', 'untracked content\n');
    await write('excluded.ignored', 'ignored content\n');
    repositories.push({ root, base, target, specialPath });
  }
  const workspace = path.join(runDirectory, 'validation.code-workspace');
  await writeFile(workspace, JSON.stringify({
    folders: repositories.map(repository => ({ path: repository.root })),
    settings: {
      'yadif.autoRefresh': false,
      'yadif.persistComparison': true,
      'scm.defaultViewMode': 'tree',
      'git.autorefresh': false,
      'git.enableSmartCommit': false,
      'extensions.ignoreRecommendations': true,
      'telemetry.telemetryLevel': 'off',
      'workbench.startupEditor': 'none',
      'window.restoreWindows': 'none',
    },
  }, null, 2));
  return { runDirectory, workspace, repositories };
}
