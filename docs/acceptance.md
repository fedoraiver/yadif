[English](acceptance.md) | [简体中文](acceptance.zh-CN.md)

# yadif verification and acceptance

## Readable-log result: 2026-11-12

Windows with VS Code 1.146.0 passed **54/54 unit tests and 12/12 real Extension Host checks**. The readable native `yadif.log` contained **243 events rendered as 645 lines**, all matched in order and with exact repetition counts. All 9 comparison results retained their endpoint labels and full SHAs, file counts, statuses, paths, and rename details. The suite also opened native Diff and Multi Diff editors, verified read-only file access, and confirmed that repository contents, HEAD, and index bytes were unchanged.

Each new run replaces the evidence referenced by `.vscode-test/validation/latest/result.json`, `log-validation.json`, and `yadif.log`. The invalid-revision errors produced by the suite are intentional negative-test evidence, followed by a recovery check. Linux and macOS are outside this validation run. Pixel appearance is not inspected.

## Automated verification

`npm test` uses temporary Git repositories to verify core Git computation and parsing, including commits, HEAD, Index, Working Tree, special filenames, and read-only behavior. Test fixtures write only to their own temporary directories.

The current validation scope is Windows. Linux and macOS are not being validated in this run. The existing cross-platform CI unit-test and build matrix remains configured; its results must be assessed separately and are not implied by a Windows pass.

## Real Extension Host and log validation

`npm run test:extension` launches a real VS Code Extension Host with the extension under test. It uses an isolated user-data directory, extension directory, fixture workspace, and log directory. It does not install the extension into the user's normal VS Code profile.

On Windows, the runner starts VS Code on a separate hidden Windows desktop without switching the user's active desktop. Run:

```powershell
npm run test:extension
```

The runner uses `VSCODE_EXECUTABLE_PATH` when supplied; otherwise it downloads VS Code through the official test tooling. This validation runs the real Windows Extension Host on the isolated desktop without using computer-use automation.

This validation checks extension activation, the native `yadif` log channel, comparison state and file-list data, Tree View items, native diff commands, and read-only virtual file contents against fixture expectations. It reads the actual readable `yadif.log`, removes only the native timestamp/level prefix, and matches complete expected event blocks in order and with their exact occurrence counts. The comparison checks include endpoint labels and full SHAs, counts, statuses, paths, and rename details. Missing lines, reordered lines, changed contents, and incorrect repeat counts must fail. Internal event counts and physical log-line counts are reported separately.

The suite also checks that comparisons preserve repository state. Fixed-text formatter and disk-validator tests cover duration placement, zero or absent durations, error messages, empty comparisons, statuses, special paths, and malformed logs. Lightweight logger tests use a channel stub to check output formatting and bounded history; those tests do not replace the real Extension Host run. Internal structured records remain in the machine-readable result report, while the native log is readable text rather than JSON.

Each run stores evidence under `.vscode-test/validation/`. The `latest/run.json` file points to that run's fixture, result, and native VS Code log directories; `latest/result.json` contains the check results when the test suite produced a result. A runner failure is recorded separately. Report a pass only after the process and recorded checks succeed.

Correct file-list data, Tree View items, command arguments, diff contents, and logs establish the tested functional behavior. They do not prove pixel layout, icon appearance, clipping, theme contrast, or every interactive rendering state. Those visual details remain outside log-only validation.

## Manual acceptance

Use an Extension Development Host or the installed VSIX to check remaining visual and interactive behavior. Record results only after running each check; passing automated data and log checks does not automatically complete this checklist.

- [ ] After installing the VSIX, yadif commands appear in the Command Palette and its comparison view appears in Source Control.
- [ ] Comparing any two commits produces the same file list as `git diff --name-status -M A B`.
- [ ] A commit-to-Working-Tree comparison includes staged, unstaged, and untracked files.
- [ ] M/A/D/R files open with the correct left and right contents and rename paths; Chinese characters, spaces, and special characters in paths work.
- [ ] Native Git Changes / Staged Changes remain unaffected, and repository state and file contents are unchanged after opening diffs.
- [ ] Swapping sides, filtering files, toggling tree / list, refreshing, and clearing work as expected.
- [ ] Open All Changes opens the native multi-file comparison, and an empty comparison shows an empty state.
- [ ] Multiple repositories, detached HEAD, and Git worktrees keep independent endpoints and file lists.
- [ ] Reloading the window restores comparisons; invalid commits, missing files, large files, and binary files receive appropriate feedback.

See the [architecture notes](architecture.md) for implementation and API limitations.
