[English](acceptance.md) | [简体中文](acceptance.zh-CN.md)

# yadif verification and acceptance

## Yadif Tool result: 2026-11-12

The build identified by its Git commit hash is distributed as **`yadif.vsix`** for Windows and VS Code **1.146.0**. All **128 unit tests** and **24 real Extension Host checks** passed. Native-log validation passed with **621 events**, **2,062 lines**, and **23 comparison results**. Validation ran on an uncommitted working tree; packaging appends `.dirty` only when the working tree has uncommitted changes at packaging time.

The host registered independent native Yadif Tool providers and verified their association with the actual built-in Git SourceControl objects. It checked hidden inputs, Changes resource groups, endpoint/Graph menu contributions, isolated letter decorations, and bundled light/dark SVG selection. The native summary command updated its compact endpoint title and full-SHA tooltip without recreating the provider. These are API/data assertions, not visual proof of row order, refresh appearance, summary color, badge appearance, or theme rendering.

Each tool's history bridge exposed its original Git provider's current reference and returned the two expected fixture commits, commit changes, and resolved commit data for both repositories. Graph endpoint commands also accepted the actual Tool SourceControl context and routed to the matching parent repository. This exercises real history data and command handlers; it does not simulate Graph Auto selection, rendering, filtering, or scrolling, and does not establish identical native view state between separate providers.

Real Diff and Multi Diff editors opened successfully. Repeated active Working Tree Target clicks retained the same tab, document versions, and text selection without further virtual-content reads. The editable right side kept its real file URI after comparison refresh; a refreshed Working Tree Base used a new read-only virtual URI. Historical, Index, Base, and missing Target sides stayed read-only. A real editor edit and save changed only the fixture working file, then restored its original bytes. Final fixture contents, HEAD, Git status, and index bytes matched the pre-test snapshot. Non-edit comparison actions remain read-only; saving an editable Working Tree Target intentionally writes the working file.

The suite also checked filename-only tab titles and migration of an existing endpoint-bearing title. That migration closes/reopens the old long-title tab once; normal repeat clicks do not reopen it.

Evidence locations for this update:

- [Host result and structured events](../.vscode-test/validation/latest/result.json)
- [Latest native-log validation](../.vscode-test/validation/latest/log-validation.json)
- [Latest readable yadif.log](../.vscode-test/validation/latest/yadif.log)
- [Latest run paths](../.vscode-test/validation/latest/run.json)

`latest` is replaced by later runs. Invalid revisions, virtual/multiple Graph endpoints, and unresolved SHAs in the log are intentional negative checks; they must leave selection intact, and the suite checks recovery afterward. No Linux validation was performed. The user stopped Computer Use and requested no further UI automation; visual refresh, selection, expansion, and blue-bar checks below remain unchecked. Automated checks verify stable resources during loading and completion, not rendered frames.

## Automated verification

Run `npm test` for temporary-repository tests covering Git computation and NUL parsing, comparison direction, commits/HEAD/Index/Working Tree, rename paths, special filenames, untracked files, detached HEAD, worktrees, read-only snapshot contents, editable Target mapping, and bounded reads. Native SCM tests cover status letters/theme colors, SVG mode, isolated display URIs, decoration invalidation, parent association validation, delayed registration, parent close/reopen behavior, history forwarding and reference initialization, endpoint summaries and safe text, removal of the separate layout setting and endpoint-row dependencies, defaults/restoration, stable file rows and latest command mappings during refresh, refresh failures, multiple repositories, removed resources, and canceled operations. Fixtures write only to their own temporary directories.

Fixed-text formatter and disk-validator tests cover duplicate-field removal, duration placement, zero/absent durations, errors, empty comparisons, statuses, renames, special paths, missing/reordered log lines, and incorrect repetition counts. Channel stubs verify formatting and history bounds; they do not replace real-host validation.

## Real Windows host and native log

Run:

```powershell
npm run test:extension
```

The runner uses `VSCODE_EXECUTABLE_PATH` when supplied; otherwise official test tooling downloads **1.146.0**. It enables `--enable-proposed-api=yadif.yadif` and starts the real host on an isolated hidden Windows desktop without switching the active desktop. Separate user-data, extensions, logs, and generated workspace directories avoid installing into the user's normal VS Code profile. The fixture uses the default repository selection and Explorer settings; endpoint selection does not require a special repository layout.

The host checks cover activation without a repository-layout warning, defaults, real Git parent identity and history forwarding, endpoint-menu contributions, stable resources during refresh, native endpoint summaries, commit results, Changes states, decoration configuration, virtual contents/rename paths, rejected snapshot writes, real Diff/Multi Diff, HEAD/Index/Working Tree results, repeated Diff reuse, refreshed live Base contents, editable Target save/restore, swap/refresh/clear, independent repositories, Git/Tool Graph routing and rejection, error recovery, and final repository restoration.

The disk validator finds the real `yadif.log`, removes only anchored VS Code timestamp/level prefixes, and matches complete formatted event blocks in order and with exact line/repetition counts. Endpoints and individual files are included. Missing, changed, reordered, or incorrectly repeated lines fail validation. Reports retain structured events and count events separately from physical lines.

Evidence is stored under `.vscode-test/validation/`. A runner error is recorded separately. A pass requires both successful process/check results and native-log validation. This delivery validates Windows only; existing CI configuration does not imply that another operating system was run or passed.

## Manual acceptance

Use an Extension Development Host or install `yadif.vsix`, fully exit VS Code, and relaunch with `--enable-proposed-api=yadif.yadif` or the equivalent persistent `argv.json` entry. Automated object/handler/log assertions do not mark these UI checks as passed.

- [ ] The separate comparison view is absent. Repositories shows `Yadif Tool` under its matching original Git repository. Check discovery/name/path sorting, multiple repositories, and worktrees with native sibling order.
- [ ] Startup does not request repository-layout settings. Yadif Tool has no expanded Base/Target rows or inline endpoint edit buttons. Repository context commands open the correct picker and update only the chosen endpoint. Its commit input and commit/stage/discard actions are absent.
- [ ] The right side of the Yadif Tool row shows the compact comparison summary using the native toolbar theme color. Check clipping, full endpoint/SHA tooltip, and endpoint editing from the summary. Changing endpoints updates the text without moving or recreating the tool.
- [ ] Selecting demo shows regular Git Changes; selecting Yadif Tool shows comparison Changes in the same built-in view. Status letters, file type icons, deletion marks, rename tooltips, and light/dark SVG fallback match native Git styling. Original Git/Explorer statuses remain unaffected, and working-file diagnostic counts are not duplicated.
- [ ] Repeatedly refresh the same comparison while a file is selected and folders are expanded. The list, count, decorations, selection, and expansion do not disappear and return; the title stays `Changes` and the existing blue progress display remains. Only changed rows update. Refresh failure keeps the last result with a failure state; changing endpoints or Clear removes the old result.
- [ ] Changes Tree/List switching is shared by Git and Yadif Tool without a separate yadif layout option. Filtering, empty states, and Open Working File behave as expected.
- [ ] Repeated Diff clicks keep the current editor position/selection and the filename-only title. Inspect Diff/Multi Diff presentation with the intended theme and window layout.
- [ ] A non-empty Working Tree Target can be edited and saved in the right Diff pane; the original working file changes. Base, historical/Index Target, and missing Target panes remain read-only. Perform this check in a disposable repository or restore the edited file afterward.
- [ ] One real Graph commit offers Set as Yadif Base/Target under both Git and Yadif Tool, updating the matching repository. Multiple selections and virtual incoming/outgoing nodes cannot be set as endpoints.
- [ ] Keep Graph on Auto, switch between demo and Yadif Tool, and confirm both display the original repository's real commit history without the empty-history message. Repeat after reload and with multiple repositories. Tool history no longer requires a manual repository pin to contain commits.
- [ ] Inspect Graph filters, scrolling, and commit selection when switching providers. Git and Tool retain native per-provider view state; identical repository identity, filter, scroll, and selection across providers are not guaranteed. If a single fixed Graph view is desired, test the optional native repository pin separately.
- [ ] Reload the window and restore saved comparisons. Clearing removes saved endpoints; reopening starts at HEAD → Working Tree.
- [ ] Actual menu visibility, labels, icons, clipping, theme contrast, and error notifications are readable. Because Yadif Tool omits `rootUri` to retain its name, native Tree may include parent folders; native List offers flat file rows.

Native parent placement, refresh appearance and view-state retention, summary/theme appearance, and Graph Auto rendering or view state have **not** been visually verified. The corresponding automated checks establish the API/data contracts described above. See [installation and workflow](../README.md) and [architecture/API boundaries](architecture.md).
