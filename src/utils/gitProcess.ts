import { spawn } from 'node:child_process';
import { errorDetails, Logger, silentLogger } from '../logging/logger';

let executable = 'git';
let gitLogger: Logger = silentLogger;
let querySequence = 0;

export function setGitLogger(logger: Logger): void {
  gitLogger = logger;
}

export function setGitPath(path: string): void {
  executable = path || 'git';
}

export class GitError extends Error {
  constructor(message: string, readonly exitCode?: number, readonly stderr = '') {
    super(message);
    this.name = 'GitError';
  }
}

export function runGit(
  root: string,
  args: readonly string[],
  options: { signal?: AbortSignal; maxBytes?: number; gitPath?: string } = {},
): Promise<Buffer> {
  const logger = gitLogger;
  const queryId = ++querySequence;
  const started = Date.now();
  const details = { queryId, root, args };
  logger.trace('git.started', details);
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      logger.debug('git.cancelled', { ...details, durationMs: Date.now() - started });
      reject(new DOMException('Git query canceled.', 'AbortError'));
      return;
    }
    const child = spawn(options.gitPath ?? executable, ['--no-pager', ...args], {
      cwd: root,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0',
        GIT_NO_LAZY_FETCH: '1',
        LC_ALL: 'C',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let failure: Error | undefined;
    const abort = (): void => {
      failure = new DOMException('Git query canceled.', 'AbortError');
      child.kill();
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > (options.maxBytes ?? 64 * 1024 * 1024)) {
        failure = new GitError('Git output exceeds the size limit. Please narrow the comparison.');
        child.kill();
      } else {
        chunks.push(chunk);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString('utf8');
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      failure = new GitError(error.code === 'ENOENT'
        ? 'Git was not found. Please install Git or check the git.path setting.'
        : `Unable to start Git: ${error.message}`);
    });
    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', abort);
      const completed = { ...details, exitCode: code, bytes: size, durationMs: Date.now() - started };
      if (failure) {
        if (failure.name === 'AbortError') { logger.debug('git.cancelled', completed); }
        else { logger.error('git.failed', { ...completed, ...errorDetails(failure), stderr }); }
        reject(failure);
      } else if (code !== 0) {
        const error = new GitError(`Git query failed: ${stderr.trim() || `exit code ${code}`}`, code ?? undefined, stderr);
        logger.error('git.failed', { ...completed, ...errorDetails(error), stderr });
        reject(error);
      } else {
        logger.debug('git.completed', completed);
        resolve(Buffer.concat(chunks));
      }
    });
  });
}
