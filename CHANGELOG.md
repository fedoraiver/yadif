[English](CHANGELOG.md) | [简体中文](CHANGELOG.zh-CN.md)

# Changelog

## Unreleased

Changes after `1f153c6 — init` are grouped here until they belong to a Git commit. Committed history is grouped by short commit SHA and commit title.

- Add the native `yadif` Output log channel and the **yadif: Show Output** command.
- Display readable English Git, comparison, command, and content-read messages without logging file bodies. VS Code supplies the timestamp and level prefix; timed summary lines end with `[123ms]`, and comparisons include one line per file.
- Keep structured events in the bounded diagnostic history and machine-readable validation reports while matching complete readable native-log lines in order, including repeated events.
- Add real Extension Host validation with isolated profiles, fixture workspaces, result files, and native log artifacts.
- Compare canonical filesystem paths in repository tests and cover directory aliases across platforms.
- Let CI matrix jobs complete independently when another platform fails.
- Move verification and acceptance checklists out of both READMEs into separate bilingual documents.

## 1f153c6 — init

- Add a yadif comparison file view in VS Code's built-in Source Control container.
- Support snapshot comparisons using commits, HEAD, branches, tags, Index, and Working Tree.
- Provide QuickPick endpoint selection, commit search, SHA input, swap, refresh, and clear actions.
- Show added, deleted, modified, renamed, copied, and untracked files with tree / list layouts and file filtering.
- Open individual files in the native Diff Editor and all changes in the native multi-file Changes Editor.
- Preserve binary bytes through read-only virtual files, load content on demand, and enforce file-size limits.
- Support multiple repositories, Git worktrees, per-repository persistence, and debounced automatic refresh.
- Include automated tests, development debug configurations, and VSIX packaging.
- Document the proposed-API limitation of native Graph context menus and provide a complete Command Palette workflow.
