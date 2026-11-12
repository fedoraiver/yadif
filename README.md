[English](README.md) | [简体中文](README.zh-CN.md)

# yadif

A lightweight VS Code extension for comparing Git snapshots. Select commits, branches, tags, HEAD, the Index, or the Working Tree, then browse changed files in VS Code's built-in **Source Control** sidebar. Click a file to open the native Diff Editor.

Comparisons follow `git diff A B`: Base is on the left and Target is on the right. Working Tree comparisons include staged and unstaged changes to tracked files, plus untracked files when enabled. The extension only reads the repository and files on disk.

## Installation and debugging

Installing the VSIX requires **VS Code 1.95 or later** and Git available from the command line. Building from source additionally requires **Node.js 22 or later** for the VSIX packaging tool, vsce 4.

To install a packaged release:

1. In VS Code's Extensions view, select **… → Install from VSIX…**.
2. Choose `yadif-0.1.1.vsix`.
3. Open a Git repository and run `yadif: Select Base` from the Command Palette.

To build from source:

```sh
npm install
npm run compile
npm test
npm run package
```

The installation package is generated in the project root. To debug from source, open this project in VS Code, run `npm install`, and press **F5** to start an Extension Development Host. Open the repository you want to compare in the new window.

## Usage

1. Run `yadif: Select Base` and choose a commit, branch, tag, HEAD, Index, or Working Tree in QuickPick. Search by commit message, short SHA, or branch name, or enter a full or abbreviated SHA directly.
2. Run `yadif: Select Target` to choose the right endpoint. The first Base selection uses the configured default Target.
3. Open the yadif comparison view in Source Control. Each repository node contains Base, Target, and changed files.
4. Click a file to compare its versions. Use its context menu to open the working file.

`Compare with Working Tree` and `Compare with HEAD` select a Target quickly. `Swap Sides` reverses the comparison, `Refresh` recalculates it, and `Clear Comparison` removes the selected repository's comparison and saved selection.

Statuses include `M` modified, `A` added, `D` deleted, `R` renamed, `C` copied when detected by Git, and `U` untracked. Renames use the old path on the left and the new path on the right. The missing side of an addition or deletion is empty.

The view title bar provides refresh, swap, and clear actions. Additional actions are available from the Command Palette or view menus:

| Action | Purpose |
| --- | --- |
| Select Base / Select Target | Choose comparison endpoints |
| Compare with Working Tree / Compare with HEAD | Select a Target quickly |
| Swap Sides | Exchange Base and Target |
| Refresh | Read Git state and disk contents again |
| Clear Comparison | Remove the comparison |
| Open All Changes | Open the native multi-file Changes Editor |
| Filter Files | Filter the comparison list by file path |
| Toggle Tree / List | Organize files in folders or show a flat list |
| Show Output | Open the yadif log channel |

In a multi-repository workspace, each repository keeps independent endpoints and results. Commands use the repository node being acted on or prompt for a repository. Full repository paths distinguish repositories with the same name. Git worktrees are treated as separate repositories.

## Output logs

Open **View → Output** and select **yadif** from the channel dropdown, or run **yadif: Show Output** from the Command Palette. The channel is created when the extension activates.

Log messages use readable English rather than JSON. VS Code supplies the timestamp and log-level prefix, so the message body does not repeat them. Timed summary lines end with a bracketed duration such as `[123ms]`; comparisons show a summary followed by one line per changed file. Endpoints retain their labels and full commit SHAs, and renamed files include both paths. Control characters in paths are escaped so they cannot create misleading log lines.

Logs include read byte counts, Git query results, and error details, but exclude file contents. Structured events remain in the internal diagnostic history and validation reports. Run **Developer: Set Log Level...**, choose **yadif**, and select **Debug** or **Trace** for additional Git and file-read details.

## Settings

Search for `yadif` in VS Code Settings or edit your user settings:

```json
{
  "yadif.includeUntracked": true,
  "yadif.detectRenames": true,
  "yadif.autoRefresh": true,
  "yadif.defaultTarget": "workingTree",
  "yadif.persistComparison": true,
  "yadif.layout": "tree",
  "yadif.maxFileSizeMB": 10
}
```

| Setting | Meaning |
| --- | --- |
| `includeUntracked` | Include untracked files in Working Tree comparisons, respecting Git ignore rules |
| `detectRenames` | Ask Git to detect renames; disable for less computation on large comparisons |
| `autoRefresh` | Refresh after debounced file or Git state changes |
| `defaultTarget` | Initial Target: `workingTree`, `HEAD`, or `index` |
| `persistComparison` | Remember each repository's endpoints in workspace state |
| `layout` | Folder `tree` or flat `list` |
| `maxFileSizeMB` | Maximum file size loaded on demand; defaults to 10 MiB |

## Read-only behavior and limitations

- The comparison view provides no Stage, Unstage, Discard, or commit actions. Historical, Index, and Working Tree comparison contents open through read-only virtual files. Opening a working file opens the normal file in your workspace.
- Working Tree means files on disk. Unsaved editor changes do not participate; save them before refreshing.
- Computing the file list does not preload file contents. Contents are read when opened, and files larger than the configured limit produce a clear message.
- Binary data retains its original bytes so VS Code can choose a suitable viewer. Non-UTF-8 text can be reopened with its actual encoding using **Reopen with Encoding** in the editor status bar.
- Git LFS files display the pointer stored in the Git object. The extension does not fetch LFS objects automatically.
- Submodule gitlinks are not ordinary file contents. They produce an unsupported-content message; open the submodule repository to compare its files.
- Missing saved commits, externally deleted files, and Git failures produce an error message so you can reselect an endpoint or refresh.
- Native Source Control Graph commit context menus still require proposed API. This release uses the Command Palette for endpoint selection. See the [architecture notes](docs/architecture.md) for API research and design decisions.

## Development

The project uses TypeScript, Git CLI, and stable VS Code extension APIs. Source builds require Node.js 22 or later because packaging uses vsce 4; installing the packaged extension only requires VS Code and Git. GitLens and third-party Git Graph extensions are not required. Debug configurations and build tasks are in `.vscode`. See [docs/architecture.md](docs/architecture.md) for implementation details.
