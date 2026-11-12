[English](architecture.md) | [简体中文](architecture.zh-CN.md)

# yadif architecture and public API research

## Scope and comparison semantics

yadif provides Git snapshot comparisons for VS Code 1.95 and later. Base is the left side and Target is the right side, following `git diff A B`. It does not calculate a merge base or perform checkout, reset, staging, or commit operations.

Endpoints include commits, HEAD, branches, tags, Index, and Working Tree. Commit references are validated and resolved to a specific commit ID. Working Tree uses file contents on disk, including staged and unstaged changes to tracked files. Untracked files are discovered separately with `git ls-files --others --exclude-standard -z`. Swapping sides reverses file statuses and paths together.

Git queries use parameterized calls such as `child_process.spawn` in the repository root, without shell concatenation. Status output is parsed with NUL delimiters to support valid path characters including spaces, Chinese characters, and tabs. Renames and copies retain both source and destination paths.

## Source Control integration

| Approach | Native integration | Interaction limits and maintenance |
| --- | --- | --- |
| `scm.createSourceControl` + `SourceControlResourceGroup` | Native SCM resource lists, decorations, and tree / list behavior | Adds another SCM provider, including input, commit-related semantics, and repository selection; public control over group expansion is limited |
| `TreeDataProvider` in the built-in `scm` container | Shares the Source Control sidebar and uses native Tree View, file icons, and menus | Requires file tree, endpoint nodes, and status presentation to be implemented; provides control over initial expansion and read-only interactions |

yadif uses the second approach. `contributes.views.scm` registers a comparison view, and stable Tree View APIs display repository, Base, Target, Changes, and file nodes. The extension does not need a commit input, an additional SCM provider, or gutter functionality. VS Code continues to manage the built-in Git provider's Changes and Staged Changes.

Public documentation: [SCM Provider Guide](https://code.visualstudio.com/api/extension-guides/scm-provider), [Tree View API](https://code.visualstudio.com/api/extension-guides/tree-view), [contribution points](https://code.visualstudio.com/api/references/contribution-points#contributes.views), and [VS Code API](https://code.visualstudio.com/api/references/vscode-api).

## Native Graph menu limitations

Both VS Code 1.95.0 and the official main branch at the time of research mark `scm/historyItem/context` as the `contribSourceControlHistoryItemMenu` proposal. The `SourceControlHistoryItem` type also remains in a proposed declaration and is unsuitable as a stable extension dependency.

yadif therefore does not register Graph commit context menus, consume their internal arguments, or enable proposed API. The Command Palette and QuickPick provide the complete selection workflow, including commit search and direct SHA input. This is the fallback specified in the requirements.

Evidence: [1.95.0 menu definition](https://github.com/microsoft/vscode/blob/1.95.0/src/vs/workbench/services/actions/common/menusExtensionPoint.ts#L180-L185), [main-branch menu definition](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/actions/common/menusExtensionPoint.ts#L201-L206), [SCM History proposed types](https://github.com/microsoft/vscode/blob/main/src/vscode-dts/vscode.proposed.scmHistoryProvider.d.ts), and [official Proposed API guide](https://code.visualstudio.com/api/advanced-topics/using-proposed-api).

## Native Diff Editor and read-only content

Single-file comparisons use the public `vscode.diff(leftUri, rightUri, title)` command. Open All Changes uses the public `vscode.changes(title, resourceList)` command. Each resource list entry is `[labelUri, originalUri, modifiedUri]`, with `undefined` allowed for the missing side of additions and deletions. No internal `_workbench.*` commands are needed.

Sources: [official command documentation](https://code.visualstudio.com/api/references/commands), [`vscode.changes` argument validation](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/api/common/extHostApiCommands.ts#L459-L480), and [API command implementation in 1.95.0](https://github.com/microsoft/vscode/blob/1.95.0/src/vs/workbench/api/common/extHostApiCommands.ts).

A `FileSystemProvider` registered as read-only supplies file contents. Unlike a string-returning `TextDocumentContentProvider`, this interface preserves original bytes and lets VS Code handle binary detection and text encoding. Commit, Index, and Working Tree contents all use read-only virtual URIs, preventing comparisons from writing real files through the Diff Editor.

- Commit contents are read from Git objects using the path for that side.
- Index contents are read from staging without checkout.
- Working Tree contents are read on demand from disk, excluding unsaved editor buffers.
- A missing addition or deletion side has empty content; rename sides use their respective paths.
- Size is checked before reading. `yadif.maxFileSizeMB` sets the limit, defaulting to 10 MiB. Historical content uses a bounded cache.
- Binary content retains its bytes for the native editor to choose a viewer. Non-UTF-8 text can be reopened with the appropriate encoding.
- Git LFS pointers are displayed as stored without fetching LFS objects. Submodule gitlinks produce a clear message rather than being treated as ordinary files.

Interface documentation: [FileSystemProvider](https://code.visualstudio.com/api/references/vscode-api#FileSystemProvider) and [registerFileSystemProvider](https://code.visualstudio.com/api/references/vscode-api#workspace.registerFileSystemProvider).

## State, performance, and repository discovery

Each repository has independent comparison state. Repository roots distinguish repositories with the same name and linked worktrees. The built-in Git extension's publicly exported API can assist with repository discovery and state-change events; Git CLI computes comparisons and reads objects. Integration follows the [built-in Git extension API declaration](https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts), without reading private fields.

Selected Base and Target values can be stored in workspace state and removed when clearing a comparison. Restoration validates that selected commits still exist and prompts for reselection when invalid. File list computation queries statuses without preloading all contents. Automatic refresh is debounced, and changing comparisons cancels or ignores stale asynchronous results. Historical caches are bounded; Working Tree and Index changes are not hidden by permanent caching.

Tree / list layout, file filtering, and sorting operate on comparison results. Actions retain their repository association. File nodes expose status, relative paths, full-path tooltips, and an action to open the working file.

## Existing extension research

**Diff Chooser** registers a separate Tree View in the built-in SCM container and manages comparisons per repository. Its extra SCM provider serves gutter functionality, which yadif does not need. Its default merge-base semantics for branches are also not used here. See its [README](https://github.com/pprg1996/diff-chooser#readme), [view contribution](https://github.com/pprg1996/diff-chooser/blob/HEAD/package.json), and [TreeDataProvider](https://github.com/pprg1996/diff-chooser/blob/HEAD/src/comparison-view.ts).

**Git Tree Compare** provides tree / list layouts, per-repository state, automatic refresh, and native multi-file comparison. Its node organization and use of `vscode.changes` informed the API research. It also offers Discard, PR fetch, and checkout actions, which are outside yadif's read-only comparison scope. See its [README](https://github.com/letmaik/vscode-git-tree-compare#readme) and [Open All Changes implementation](https://github.com/letmaik/vscode-git-tree-compare/blob/master/src/treeProvider.ts#L2173-L2200).

yadif implements its own workflow; this research establishes public API capabilities and design tradeoffs.

## Verification scope

Automated tests use temporary Git repositories to verify core behaviors including NUL status parsing, comparison direction, content reads, special paths, untracked files, detached HEAD, and Git worktrees. They also check that comparisons and content reads preserve repository state.

Windows command-line tests are used for development verification, with Linux and macOS covered by the CI matrix. **VS Code has not been opened for UI testing during this development run, and UI behavior has not been verified.** The user should perform UI acceptance in an Extension Development Host or after installing the VSIX; see the [README checklist](../README.md). UI actions and other operating systems must not be reported as passing until those checks have run.
