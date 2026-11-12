import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { createValidationFixture } from './extensionFixture';
import type { LogEntry } from '../src/logging/logger';
import { validateNativeLog } from './logValidation';

async function logFiles(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    const descendants = await Promise.all(entries.map(entry => entry.isDirectory()
      ? logFiles(path.join(directory, entry.name))
      : Promise.resolve(entry.isFile() && entry.name === 'yadif.log' ? [path.join(directory, entry.name)] : [])));
    return descendants.flat();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') { return []; }
    throw error;
  }
}

async function validateNativeLogs(runDirectory: string, latestDirectory: string, expected: readonly LogEntry[]): Promise<void> {
  let channelFiles: string[] = [];
  const validationPath = path.join(latestDirectory, 'log-validation.json');
  try {
    channelFiles = await logFiles(path.join(runDirectory, 'logs'));
    assert.equal(channelFiles.length, 1, 'Expected exactly one native yadif.log from the isolated VS Code host.');
    const contents = await readFile(channelFiles[0], 'utf8');
    await writeFile(path.join(latestDirectory, 'yadif.log'), contents);
    for (const event of ['extension.activated', 'comparison.completed', 'content.read.completed', 'diff.opened', 'multidiff.opened', 'validation.completed']) {
      assert.ok(expected.some(entry => entry.event === event), `The validation did not exercise ${event}.`);
    }
    const result = validateNativeLog(contents, expected);
    assert.ok(result.comparisons >= 8, 'The validation did not exercise enough comparison results.');
    await writeFile(validationPath, JSON.stringify({
      passed: true, runDirectory, channelFiles, ...result,
      checked: ['all events in order', 'exact line and duplicate counts', 'comparison endpoints', 'counts', 'statuses', 'paths', 'content reads', 'native diff', 'native multi-diff'],
    }, null, 2));
    console.log(`Native yadif log validated: ${result.events} events, ${result.lines} lines, ${result.comparisons} comparison results.`);
  } catch (error) {
    await writeFile(validationPath, JSON.stringify({
      passed: false, status: 'failed', runDirectory, channelFiles,
      error: error instanceof Error ? error.message : String(error),
    }, null, 2));
    throw error;
  }
}

async function hiddenWindowsRun(executable: string, args: string[], environment: NodeJS.ProcessEnv): Promise<void> {
  const helper = path.resolve(__dirname, '../../scripts/run-on-hidden-desktop.ps1');
  const helperArgs = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper,
    '-Executable', executable, '-ArgumentsJson', JSON.stringify(args), '-TimeoutSeconds', '180'];
  await new Promise<void>((resolve, reject) => {
    const child = spawn('powershell.exe', helperArgs, { env: environment, windowsHide: true, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Hidden VS Code validation exited with code ${code}.`)));
  });
}

async function posixRun(executable: string, args: string[], environment: NodeJS.ProcessEnv): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, { env: environment, stdio: 'inherit', detached: true });
    const timeout = setTimeout(() => {
      if (child.pid) { process.kill(-child.pid, 'SIGKILL'); }
      reject(new Error('VS Code validation exceeded 180 seconds.'));
    }, 180_000);
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.on('exit', code => {
      clearTimeout(timeout);
      code === 0 ? resolve() : reject(new Error(`VS Code validation exited with code ${code}.`));
    });
  });
}

async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, '../..');
  const runId = new Date().toISOString().replace(/[:.]/g, '-') + `-${process.pid}`;
  const validationRoot = path.join(extensionDevelopmentPath, '.vscode-test', 'validation');
  const runDirectory = path.join(validationRoot, runId);
  const latestDirectory = path.join(validationRoot, 'latest');
  await mkdir(runDirectory, { recursive: true });
  await mkdir(latestDirectory, { recursive: true });
  await unlink(path.join(latestDirectory, 'runner-error.json')).catch(error => {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
  });
  const fixture = await createValidationFixture(runDirectory);
  const fixturePath = path.join(runDirectory, 'fixture.json');
  const resultPath = path.join(runDirectory, 'result.json');
  const logsPath = path.join(runDirectory, 'logs');
  await writeFile(fixturePath, JSON.stringify(fixture, null, 2));
  const environment: NodeJS.ProcessEnv = { ...process.env, YADIF_VALIDATION_FIXTURE: fixturePath, YADIF_VALIDATION_RESULT_PATH: resultPath };
  delete environment.ELECTRON_RUN_AS_NODE;
  const executable = process.env.VSCODE_EXECUTABLE_PATH || await downloadAndUnzipVSCode(process.env.VSCODE_VERSION || '1.146.0');
  const extensionTestsPath = path.join(__dirname, 'extension', 'index.js');
  const launchArgs = [fixture.workspace, '--new-window', '--disable-gpu', '--disable-workspace-trust',
    '--skip-welcome', '--skip-release-notes', '--skip-add-to-recently-opened', '--disable-updates', '--disable-telemetry',
    '--enable-proposed-api=yadif.yadif',
    '--log', 'trace', '--user-data-dir', path.join(runDirectory, 'user-data'),
    '--extensions-dir', path.join(runDirectory, 'extensions'), '--logsPath', logsPath];
  await writeFile(path.join(latestDirectory, 'run.json'), JSON.stringify({ runDirectory, resultPath, logsPath, fixturePath, executable }, null, 2));
  await writeFile(path.join(latestDirectory, 'result.json'), JSON.stringify({ passed: false, status: 'running', runDirectory, checks: [] }, null, 2));
  await writeFile(path.join(latestDirectory, 'log-validation.json'), JSON.stringify({ passed: false, status: 'running', runDirectory }, null, 2));
  await writeFile(path.join(latestDirectory, 'yadif.log'), '');
  console.log(`Validating real VS Code Extension Host. Artifacts: ${runDirectory}`);
  let failure: unknown;
  let nativeLogValidationStarted = false;
  try {
    if (process.platform === 'win32') {
      await hiddenWindowsRun(executable, [...launchArgs,
        `--extensionDevelopmentPath=${extensionDevelopmentPath}`, `--extensionTestsPath=${extensionTestsPath}`], environment);
    } else {
      await posixRun(executable, [...launchArgs,
        `--extensionDevelopmentPath=${extensionDevelopmentPath}`, `--extensionTestsPath=${extensionTestsPath}`], environment);
    }
  } catch (error) { failure = error; }
  try {
    const result = JSON.parse(await readFile(resultPath, 'utf8')) as { passed: boolean; checks: unknown[]; logEntries: LogEntry[] };
    await copyFile(resultPath, path.join(latestDirectory, 'result.json'));
    console.log(`Validation result: ${result.passed ? 'PASS' : 'FAIL'}; ${result.checks.length} checks; ${resultPath}`);
    if (!result.passed) { throw new Error('Extension Host validation reported a failure.'); }
    nativeLogValidationStarted = true;
    await validateNativeLogs(runDirectory, latestDirectory, result.logEntries);
  } catch (error) {
    failure ??= error;
    if (!nativeLogValidationStarted) {
      await writeFile(path.join(latestDirectory, 'log-validation.json'), JSON.stringify({
        passed: false, status: 'failed', runDirectory,
        error: failure instanceof Error ? failure.message : String(failure),
      }, null, 2));
    }
    await writeFile(path.join(latestDirectory, 'runner-error.json'), JSON.stringify({
      runDirectory, message: failure instanceof Error ? failure.message : String(failure),
    }, null, 2));
  }
  if (failure) { throw failure; }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
