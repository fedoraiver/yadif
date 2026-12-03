[English](architecture.md) | [简体中文](architecture.zh-CN.md)

# yadif architecture

## Comparison engine

Base is the left endpoint and Target the right endpoint, following `git diff A B`. Endpoints include commits, HEAD, branches, tags, Index, and Working Tree. References resolve to actual commit IDs before use. No merge base, checkout, reset, staging, or commit operation is performed.

Git CLI queries use parameterized process arguments without a shell. NUL-delimited status and path output preserves spaces, Unicode, tabs, and other valid path characters. Rename/copy records retain both paths. Working Tree reads disk contents, including staged and unstaged tracked changes; untracked files are queried separately with `git ls-files --others --exclude-standard -z`. Ignore rules apply.

## Native SCM providers

`scm.createSourceControl` creates one independent tool provider per repository. The `scmProviderOptions` proposal associates it with the original Git provider. VS Code 1.149.0 removed the `isHidden` parameter, so registration uses the host function's arity to pass the parent in the fifth or sixth position. Each tool owns its `Changes` resource group. The native SCM selection determines which provider's Changes are visible.

The native tool replaces the original `yadif.comparison` Tree View.

The input box is hidden and disabled. No commit, stage, or discard operations are contributed. Native resource states preserve rename tooltips, working-file mappings, and `yadif.openDiff` commands. Native SCM supplies the shared folder/list mode. `yadif.toggleLayout` retains its command ID and invokes native View as Tree/List actions; `scm.defaultViewMode` is only the initial preference. The separate `yadif.layout` property has been removed.

The single-repository label is `Yadif Tool`; multiple repositories add repository identifiers and disambiguate identical names with paths. Providers omit `rootUri` so the row displays that label. Native Changes Tree grouping can include filesystem parent folders; native List view avoids that grouping.

The native parent relationship keeps each tool under its corresponding Git repository independently of name/path/discovery sorting. The repository list nests the tool as a child. Existing worktree children retain native sibling ordering. A read-only adapter reads the built-in Git extension's internal `model.repositories[].sourceControl` export. It accepts the native control exposed directly in VS Code 1.146.0 and inside a Git wrapper in 1.149.0. It validates provider identity and canonical repository roots.

Registration waits for the original Git provider. An unavailable or incompatible association produces explicit diagnostics and no unrelated standalone tool. Closing or reopening the original repository disposes or rebuilds the tool association while comparison persistence remains per root. No VS Code installation files, native sorting state, or Git resource groups are modified.

The provider's native `statusBarCommands` contains a comparison summary such as HEAD → Working Tree with full endpoint labels and resolved SHAs in its tooltip. It invokes `yadif.editEndpoints`, which chooses Base or Target before routing to the corresponding existing picker. Updating the summary does not recreate the provider; text styling follows the native theme. Provider, resource-group, and resource menus expose the existing commands; their IDs remain unchanged.

Endpoint selection is available through the tool-row summary, repository context menu, and Command Palette. No repository-layout setting is required, and activation does not prompt for one. The extension does not change global settings or repository configuration files.

[SCM Provider Guide](https://code.visualstudio.com/api/extension-guides/scm-provider), [1.146.0 parent proposal](https://github.com/microsoft/vscode/blob/1.146.0/src/vscode-dts/vscode.proposed.scmProviderOptions.d.ts), [1.149.0 parent proposal](https://github.com/microsoft/vscode/blob/1.149.0/src/vscode-dts/vscode.proposed.scmProviderOptions.d.ts), [native parent positioning](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/contrib/scm/browser/scmRepositoriesViewPane.ts), [internal Git model export](https://github.com/microsoft/vscode/blob/1.146.0/extensions/git/src/api/extension.ts), and [1.149.0 Git wrapper](https://github.com/microsoft/vscode/blob/1.149.0/extensions/git/src/sourceControl.ts).

## Git-compatible Changes decorations

The SCM renderer suppresses file-decoration badges when a resource supplies `decorations.iconPath`. Badge mode therefore omits SCM status icons and uses one `FileDecorationProvider` for `M/A/D/R/C/U/T/!` with native Git theme colors. Copies share the rename color; deletions retain their strike-through and do not propagate folder decorations. Native SCM controls filename coloring and file type icons.

Display resources use the `yadif-scm` scheme, the original absolute path, and a stable SHA-256 repository identifier in the query. The decoration provider answers only for exact active display URIs, so a historical status cannot replace the working file's Git or Explorer decoration. These URIs are labels and command identities, not another filesystem provider. Commands retain real root/change mappings. Virtual snapshots use the read-only `yadif` scheme; a present Working Tree Target uses its actual `file:` URI. Working-file diagnostic counts are not duplicated onto comparison rows.

With `git.decorations.enabled=true`, the provider supplies the letter, tooltip, and ThemeColor. With it disabled, file decorations are suppressed and resource `light`/`dark` icon paths select the original status SVGs vendored from VS Code 1.146.0. All 16 assets retain upstream bytes and the [Microsoft MIT license](../resources/git-status/LICENSE.txt). Resources and decoration invalidation update together on refresh, filtering, clear, configuration changes, and repository removal. Registration occurs after built-in Git activation.

Sources: [SCM renderer](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/contrib/scm/browser/scmViewPane.ts), [Git resource styles](https://github.com/microsoft/vscode/blob/1.146.0/extensions/git/src/repository.ts), and [Git decoration provider](https://github.com/microsoft/vscode/blob/1.146.0/extensions/git/src/decorationProvider.ts).

## Graph history and endpoint commands

The Tool now exposes a thin `GitHistoryBridge` through the `scmHistoryProvider` proposal. The bridge delegates queries, current references, changes, and history events to the corresponding original Git history provider. It implements no second history computation engine and never changes Graph's private state. Once attached, it emits an initial current-reference event because VS Code 1.146.0 subscribes only to later events when a history provider is assigned. Disposal removes the bridge's own listeners without disposing the borrowed Git provider. Pending or replaced parent providers are handled with the native Tool lifecycle.

Graph Auto can therefore display real commits when Yadif Tool becomes active, without requiring a manual repository pin. The native Tool and Git repository identities remain distinct: Graph stores per-provider state and may reset its filter, scroll, or selection when switching between them. An optional original-repository pin through the native status-bar selector keeps the original identity selected for that window session; pinning and exact visual state preservation remain manual acceptance items.

`scm/historyItem/context`, enabled by `contribSourceControlHistoryItemMenu`, contributes Set as Yadif Base/Target for a Git provider or a registered Tool provider. A Tool context is normalized to its actual parent only when it is the exact registered SourceControl object; arbitrary Yadif-shaped objects and resource contexts are rejected. The handler then validates the canonical repository, single real commit SHA, and actual Git resolution. It rejects multiple selections and virtual nodes, preserves the opposite endpoint, and ignores superseded operations. No Git commit, stage, discard, or checkout actions are added to the Tool.

Sources: [1.146.0 history proposal](https://github.com/microsoft/vscode/blob/1.146.0/src/vscode-dts/vscode.proposed.scmHistoryProvider.d.ts), [history provider event bridge](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/api/common/extHostSCM.ts), and [native Graph model and provider state](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/contrib/scm/browser/scmHistoryViewPane.ts).

## Experimental compatibility

The personal package `yadif.vsix` is identified by its Git commit hash and supports VS Code **1.146.0** and **1.149.0**. The engine declaration starts at `^1.146.0`. Stable types and vendored proposal declarations are pinned to **1.146.0**. Enabled proposals are `scmProviderOptions`, `scmHistoryProvider`, and `contribSourceControlHistoryItemMenu`. Automatic parent association uses the internal Git adapter described above and requires compatibility checks when VS Code is upgraded.

Development launch, isolated host validation, and installed use require `--enable-proposed-api=yadif.yadif` or the equivalent `"enable-proposed-api": ["yadif.yadif"]` entry in `argv.json`. Installing the VSIX alone does not enable proposals: fully exit VS Code and restart after changing runtime arguments. Missing proposal support produces explicit setup guidance; the old separate view is not used as a fallback. Proposed APIs are unstable, and the [official guide](https://code.visualstudio.com/api/advanced-topics/using-proposed-api) recommends Insiders for development and excludes normal Marketplace publication of extensions using them.

## Native editors and editable Working Tree targets

Single-file comparisons use public `vscode.diff(leftUri, rightUri, title)`. Open All Changes uses public `vscode.changes(title, resourceList)` with `[labelUri, originalUri, modifiedUri]` entries and missing addition/deletion sides represented by `undefined`. See [official command documentation](https://code.visualstudio.com/api/references/commands) and the [1.146.0 command adapters](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/api/common/extHostApiCommands.ts).

Base always uses the read-only virtual filesystem, including a Working Tree Base. A present Working Tree Target uses its actual file URI and native editable document, including unsaved edits. Save writes that working file only through the user's normal editor action. Revision, Index, and missing Target sides remain read-only; renamed sides retain their old/new paths. Multi Diff follows the same URI rule. Commands do not write repository files while constructing or opening comparisons.

Stable left/right URIs let repeated clicks reuse an existing Diff tab with a filename-only title and preserve its editor state. A Working Tree Target URI stays stable across comparison refreshes because its native document tracks the file and buffer. Live virtual Base snapshots receive a new generation after the comparison changes; historical virtual URIs remain stable. An old endpoint-bearing tab title is migrated once by closing and reopening that matching tab with the same URIs, since the native editor does not relabel an existing identical input.

The read-only `FileSystemProvider` preserves snapshot bytes and rejects every mutation method. File lists and virtual Working Tree snapshots read disk state; the editable Target can display unsaved content until Save. Lists do not preload file bodies. `yadif.maxFileSizeMB` applies to virtual snapshot reads, with bounded historical caches; native editable files use VS Code's own large-file handling. Native editors handle binary detection and encoding. Git LFS pointers remain as stored, and submodule gitlinks produce an unsupported-content message. Open Working File also opens the normal editable file.

## Discovery, persistence, and cancellation

The built-in Git extension's [public API](https://github.com/microsoft/vscode/blob/1.146.0/extensions/git/src/api/git.d.ts) assists discovery and state-change subscriptions. CLI discovery also covers workspace folders; canonical roots distinguish repositories and linked worktrees. The only internal Git access is the read-only parent-provider adapter described above.

New repositories compare HEAD → Working Tree. Valid stored selections take precedence and persist independently in workspace state. Saved references are resolved during comparison; unavailable references produce an error with reselection guidance. Clear removes the saved selection, so a future reopen starts at HEAD → Working Tree. Disabling persistence also uses that default on reopening.

Automatic refresh is debounced. Refreshing the same selection retains the last successful result until the current task succeeds. Its rows, count, and decorations stay visible while loading; a failure retains that result and marks the group `Changes (Comparison failed)`. Initial loading or failure has no previous result. Changing endpoints or clearing the selection removes the old result.

SCM resources are reused per repository and file path when their visible properties are unchanged, including across newly computed equivalent results. Their command arguments remain stable, while resource-to-change mappings advance to the latest result. Only actual row changes update `resourceStates`; loading events and another repository's refresh do not replace unchanged rows. The group title remains `Changes` while loading and the existing native progress display is retained.

Changed selections cancel active Git work, and generation checks discard stale discovery, comparison, and Graph endpoint results. Disposing or removing a provider releases its resource group, watchers, and active jobs. Filters apply to Yadif Tool resources without changing the underlying comparison result.

## Logs and verification boundaries

Activation creates the native `LogOutputChannel` named `yadif`. The pure `formatLogEntry(entry): string[]` renders structured events as readable English lines. VS Code supplies timestamp and level prefixes; any duration ends the summary as `[123ms]`, including `[0ms]`. Endpoint labels/full SHAs, repository paths, statuses, rename paths, byte counts, query outcomes, and errors remain available. Control characters are escaped; file bodies, environment variables, and virtual-URI JSON query dumps are excluded.

The in-memory history retains at most 1,000 events. The internal diagnostic export exposes manager, native SCM provider/resource objects, content provider, and logger to Extension Host tests. It is not a promised public extension API.

Native-log validation reads the actual `yadif.log`, strips only anchored VS Code prefixes, and compares complete expected event blocks in order with exact line and repetition counts. Reports retain machine-readable events and separately count events and physical lines.

Real-host validation uses a generated fixture workspace, separate profiles, and an isolated hidden Windows desktop. It verifies provider registration, hidden input, endpoint menus, stable refresh resources, command handlers, resource states, real Diff/Multi Diff editors, readable logs, read-only virtual snapshots, and explicit Working Tree editing. Menu contribution/handler assertions do not simulate clicking the Graph menu or prove Graph pinning, filtering, scrolling, or selection persistence. Linux validation is outside this delivery. Commands, recorded results, and manual checks belong in the separate [acceptance document](acceptance.md).
