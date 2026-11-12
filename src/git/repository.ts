import * as path from 'node:path';
import { GitError, runGit } from '../utils/gitProcess';

export async function discoverRepository(folder: string): Promise<string | undefined> {
  try {
    const output = await runGit(folder, ['rev-parse', '--show-toplevel']);
    return path.resolve(output.toString('utf8').replace(/[\r\n]+$/, ''));
  } catch (error) {
    if (error instanceof GitError && /not a git repository|not a repository/i.test(error.stderr)) return undefined;
    throw error;
  }
}
