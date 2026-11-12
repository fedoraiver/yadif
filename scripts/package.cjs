const { execFileSync } = require('node:child_process');
const path = require('node:path');

function readGitVersion(cwd) {
  const git = (...args) => execFileSync('git', args, {
    cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  let commit;
  let dirty;
  try {
    commit = git('rev-parse', '--verify', 'HEAD');
    dirty = git('status', '--porcelain=v1', '--untracked-files=normal').length > 0;
  } catch (error) {
    throw new Error('Cannot derive the package version. Packaging requires Git and a checkout with a HEAD commit.', { cause: error });
  }
  return { commit, dirty, version: `0.0.0+git.${commit.slice(0, 12)}${dirty ? '.dirty' : ''}` };
}

async function packageExtension(cwd = path.resolve(__dirname, '..')) {
  const { createVSIX } = require('@vscode/vsce');
  const build = readGitVersion(cwd);
  const packagePath = path.join(cwd, 'yadif.vsix');
  console.log(`Git commit: ${build.commit}`);
  console.log(`Working tree: ${build.dirty ? 'dirty' : 'clean'}`);
  console.log(`VSIX version: ${build.version}`);
  await createVSIX({
    cwd, packagePath, version: build.version, updatePackageJson: false, gitTagVersion: false,
    dependencies: false, allowMissingRepository: true, rewriteRelativeLinks: false,
  });
  return { ...build, packagePath };
}

module.exports = { readGitVersion, packageExtension };

if (require.main === module) {
  packageExtension().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
