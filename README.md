[English](README.md) | [简体中文](README.zh-CN.md)

# yadif

Compare Git snapshots in VS Code's native Source Control interface. Choose commits, branches, tags, HEAD, Index, or Working Tree; open files in the native Diff Editor or use Open All Changes for Multi Diff.

Comparisons follow `git diff A B`: Base is on the left and Target on the right. Working Tree includes staged and unstaged tracked changes, plus untracked files when enabled. The comparison engine only reads the repository and files on disk.

## Install the experimental VSIX

The build is identified by its Git commit hash, targets **VS Code 1.146.0**, and requires Git. It uses experimental SCM APIs and is distributed as a personal VSIX. The [official Proposed API guide](https://code.visualstudio.com/api/advanced-topics/using-proposed-api) recommends Insiders for proposed API development; this package requires explicit API enablement and is not a normal Marketplace release.

1. In Extensions, choose **… → Install from VSIX…** and select `yadif.vsix`.
2. Fully exit all VS Code windows, then launch the repository with the required flag:

   ```powershell
   code --enable-proposed-api=yadif.yadif "C:\path\to\repository"
   ```

For persistent API enablement, run **Preferences: Configure Runtime Arguments** and add `"enable-proposed-api": ["yadif.yadif"]` to the existing `argv.json` object. Save, fully exit VS Code, and restart normally. A window reload alone does not apply missing launch arguments. Missing experimental APIs produce setup guidance. yadif does not change global settings or create configuration files in your repository.

## Use native Source Control

New repositories start at **HEAD → Working Tree**. Saved endpoints are restored when persistence is enabled.

```text
Repositories
└── demo
    └── Yadif Tool  HEAD → Working Tree
Changes
└── Changes (N)
    └── changed files
Graph
└── demo's native Git history
```

Select **demo** for its regular Git changes; select **Yadif Tool** for comparison results in the same built-in Changes view. Yadif Tool is automatically associated with its original Git repository and appears as its child in the repository list. Existing worktree children retain their native ordering. Multiple repositories receive separate tools named `Yadif Tool · repository`.

The tool row shows a comparison summary such as **HEAD → Working Tree**. Its tooltip retains endpoint labels and full resolved commit SHAs. Click the summary to choose Base or Target, then select the endpoint. VS Code controls its native text styling through the active theme. Its repository context menu also provides **Select Base** and **Select Target**. Search commits by message or SHA, choose a branch/tag, or enter a revision directly.

In the native Graph, right-click one real commit and choose **Set as Yadif Base** or **Set as Yadif Target**. The command updates the Yadif comparison for that Git repository and preserves the other endpoint. Multiple selections and virtual incoming/outgoing nodes are not valid endpoints.

When Graph automatically selects **Yadif Tool**, it now displays the corresponding Git repository's history through a forwarding bridge. Queries, references, and history events come from the original Git provider; manual pinning is no longer required to see commits. The Tool keeps its own native provider identity, so switching between Git and Tool can change Graph filters, scroll position, or selection. If you prefer Graph to stay on the original provider identity, explicitly choose demo in the native status-bar repository selector once per window session. That optional pin must be repeated after reloading.

Click a comparison file for Diff. Repeated clicks on the same comparison file reuse its existing Diff tab; the tab title is the filename. Renames use the old path on the left and the new path on the right; added/deleted files have an empty missing side. Statuses include `M` modified, `A` added, `D` deleted, `R` renamed, `C` copied when Git detects it, `U` untracked, `T` type changed, and `!` conflicted.

Refreshing the same comparison keeps the last successful file list, counts, and decorations visible until the new result is ready. Unchanged rows keep their identity and the title stays `Changes`, using the existing native progress display. A failed refresh keeps the last result and marks the group `Changes (Comparison failed)`; an initial failure has no file list. Selecting different endpoints or clearing the comparison removes the previous result.

Changes uses native Git status letters and theme colors alongside the normal file type icons. Turning off `git.decorations.enabled` uses Git's light/dark SVG status icons instead. Comparison decorations are isolated from the original Git Changes and Explorer. Working-file diagnostic counts, such as the `1` beside a Git status, are not copied onto historical comparison rows.

Provider and Changes menus, file context menus, and the Command Palette expose these actions:

| Action | Purpose |
| --- | --- |
| Edit Comparison Endpoints | Choose Base or Target from the tool-row summary |
| Select Base / Select Target | Edit endpoints directly |
| Compare with Working Tree / Compare with HEAD | Choose a Target quickly |
| Swap Sides / Refresh | Reverse or recalculate the comparison |
| Clear Comparison | Clear this comparison and remove its saved endpoints; reopening starts at HEAD → Working Tree |
| Open All Changes | Open native Multi Diff |
| Filter Files | Filter comparison resources by path or status |
| Toggle Tree / List | Choose native View as Tree / View as List |
| Open Working File | Open the normal workspace file |
| Show Output | Open the yadif log channel |

Commands use the SCM provider/resource being acted on, or ask which repository to use. Worktrees keep independent comparisons. Yadif Tool hides its commit input and provides no commit, stage, or discard actions.

## Output logs

Open **View → Output** and select **yadif**, or run **yadif: Show Output**. The channel is created on activation.

Readable English logs retain repository paths, endpoint labels and full SHAs, file statuses, rename paths, command results, and read byte counts. VS Code supplies timestamps and levels; timed summary lines end with `[123ms]`, including `[0ms]`. Control characters in paths are escaped. File contents and virtual-URI JSON queries are excluded. Internal structured history retains up to 1,000 events for diagnostics.

Use **Developer: Set Log Level... → yadif → Debug / Trace** for additional Git queries and reads.

## Settings

| Setting | Meaning |
| --- | --- |
| `yadif.includeUntracked` | Include untracked, non-ignored files; default `true` |
| `yadif.detectRenames` | Ask Git to detect renames; default `true` |
| `yadif.autoRefresh` | Refresh after debounced file/Git changes; default `true` |
| `yadif.defaultTarget` | Target used when manually creating a selection after clearing: `workingTree`, `HEAD`, or `index` |
| `yadif.persistComparison` | Restore each repository's endpoints; default `true` |
| `yadif.maxFileSizeMB` | On-demand virtual snapshot read limit; default 10 MiB |
| `scm.defaultViewMode` | Initial native `tree` or `list` preference; use native display actions to change the current view |

Layout follows the native Changes Tree/List mode, shared with the other SCM providers. There is no separate yadif layout setting; obsolete `yadif.layout` entries can be removed from existing configuration.

## Editing and limitations

- Base always opens as a read-only virtual snapshot, including a Working Tree Base. A present Working Tree Target opens the real editable workspace file; normal editor edits and Save update that file. Index, revision, and missing Target sides remain read-only. Multi Diff uses the same rule.
- Comparison file lists read disk state. The editable Working Tree Target uses the native document and can display unsaved buffers; save before refreshing the file list.
- File lists do not preload file bodies. Virtual snapshot reads enforce `yadif.maxFileSizeMB`; editable Working Tree targets use VS Code's native file and large-file handling.
- Binary content retains its bytes. Non-UTF-8 text can use **Reopen with Encoding**.
- Git LFS pointers are shown as stored; no objects are fetched. Submodule gitlinks require opening the submodule repository.
- Missing revisions and Git/read failures produce errors for reselection or refresh.
- Experimental SCM APIs can change. The extension's types and proposal declarations are pinned to 1.146.0.
- Automatic placement uses a read-only adapter to the built-in Git integration in 1.146.0. If that integration changes, yadif reports the incompatibility and defers the tool instead of placing it under an unrelated repository. VS Code upgrades require a compatibility check.
- To keep the repository row named Yadif Tool, its provider has no `rootUri`. Native Tree view can therefore include filesystem parent folders; choose native List view if you prefer file rows without that grouping.

## Development

Source builds require Node.js 22 or later for vsce 4. GitLens and third-party Git Graph extensions are not required.

```sh
npm install
npm test
npm run package
```

The package is generated as `yadif.vsix` in the project root. Packaging derives its build identity from Git HEAD: the required VSIX version is `0.0.0+git.<12-character hash>`, with `.dirty` appended for uncommitted changes. Source manifests retain the fixed `0.0.0` placeholder; packaging never rewrites them or creates commits or tags. This metadata identifies builds and does not provide a sequential upgrade number. Install this VSIX yourself to update an existing installation. Press **F5** to debug; the launch configuration already enables `yadif.yadif` proposed APIs. Real-host testing uses an isolated Windows desktop and separate profiles with the same flag. The bundled Git status SVGs come from VS Code 1.146.0 under the [Microsoft MIT license](resources/git-status/LICENSE.txt). See [architecture](docs/architecture.md) and the separate [verification record](docs/acceptance.md).
