[English](architecture.md) | [简体中文](architecture.zh-CN.md)

# yadif 架构与公开 API 调研

## 范围与比较语义

yadif 为 VS Code 1.95 及以上版本提供 Git 快照比较。Base 是左侧，Target 是右侧，语义对应 `git diff A B`，不计算 merge base，不进行 checkout、reset、暂存或提交。

端点包括提交、HEAD、分支、Tag、Index 和 Working Tree。提交引用先验证并解析为确定的提交 ID。工作区采用磁盘上的文件内容，已跟踪文件包含暂存和未暂存修改；未跟踪文件另外通过 `git ls-files --others --exclude-standard -z` 发现。交换方向时文件状态和左右路径同时变化。

Git 查询使用 `child_process.spawn` 等参数化调用，在对应仓库根目录执行；不使用 shell 拼接。文件状态用 NUL 分隔解析，支持空格、中文、制表符等合法路径字符。重命名与复制保留源、目标两个路径。

## Source Control 集成方案

| 方案 | 原生集成 | 交互限制与维护成本 |
| --- | --- | --- |
| `scm.createSourceControl` + `SourceControlResourceGroup` | 原生 SCM 文件列表、状态装饰和树形 / 列表行为 | 会成为额外 SCM provider，带来输入框、提交相关语义及仓库选择项；公开 API 对组展开控制有限 |
| 内置 `scm` 容器中的 `TreeDataProvider` | 同处 Source Control 侧边栏，使用原生 Tree View、文件图标和菜单 | 需要自行组织文件树、端点节点及状态说明；可精确控制初始展开和只读交互 |

选用第二种方案：通过 `contributes.views.scm` 注册比较视图，用稳定 Tree View API 展示仓库、Base、Target、Changes 和文件。扩展无需提交输入框、额外 SCM provider 或 gutter 功能。原生 Git provider 的 Changes 和 Staged Changes 由 VS Code 原样管理。

相关公开文档：[SCM Provider Guide](https://code.visualstudio.com/api/extension-guides/scm-provider)、[Tree View API](https://code.visualstudio.com/api/extension-guides/tree-view)、[贡献点](https://code.visualstudio.com/api/references/contribution-points#contributes.views)、[VS Code API](https://code.visualstudio.com/api/references/vscode-api)。

## 原生 Graph 菜单的边界

已核查 VS Code 1.95.0 和调研时的官方主分支：`scm/historyItem/context` 都标记为 `contribSourceControlHistoryItemMenu` 提案。历史项类型 `SourceControlHistoryItem` 也仍在 proposed 声明中，不能作为稳定扩展的依赖。

因此当前不注册 Graph Commit 右键菜单，不读取其内部传参，也不启用 proposed API。命令面板和 QuickPick 提供完整的选择流程，支持搜索提交及直接输入 SHA。这是需求中约定的替代方案。

证据：[1.95.0 菜单定义](https://github.com/microsoft/vscode/blob/1.95.0/src/vs/workbench/services/actions/common/menusExtensionPoint.ts#L180-L185)、[主分支菜单定义](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/actions/common/menusExtensionPoint.ts#L201-L206)、[SCM History proposed 类型](https://github.com/microsoft/vscode/blob/main/src/vscode-dts/vscode.proposed.scmHistoryProvider.d.ts)、[官方 Proposed API 说明](https://code.visualstudio.com/api/advanced-topics/using-proposed-api)。

## 原生 Diff Editor 与只读内容

单文件使用公开命令 `vscode.diff(leftUri, rightUri, title)`；Open All Changes 使用公开命令 `vscode.changes(title, resourceList)`。后者的列表条目为 `[labelUri, originalUri, modifiedUri]`，新增、删除允许相应侧为 `undefined`。无须调用 `_workbench.*` 内部命令。

来源：[官方命令文档](https://code.visualstudio.com/api/references/commands)、[`vscode.changes` 参数校验实现](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/api/common/extHostApiCommands.ts#L459-L480)、[1.95.0 的 API 命令实现](https://github.com/microsoft/vscode/blob/1.95.0/src/vs/workbench/api/common/extHostApiCommands.ts)。

文件内容由注册为只读的 `FileSystemProvider` 提供。相较于只返回字符串的 `TextDocumentContentProvider`，文件系统接口可以保留原始字节，让 VS Code 处理二进制识别和文本编码。Commit、Index、Working Tree 都使用只读虚拟 URI，比较操作不会通过 Diff Editor 写回真实文件。

- Commit 内容通过 Git 对象读取，使用该侧的路径。
- Index 内容从暂存区读取，不 checkout。
- Working Tree 内容从磁盘按需读取，不使用未保存的编辑缓冲区。
- 新增、删除的缺失侧提供空内容；重命名左右使用各自路径。
- 读取前检查大小，上限由 `yadif.maxFileSizeMB` 控制，默认 10 MiB；历史内容使用有界缓存。
- 二进制保留字节，由原生编辑器选择查看方式。非 UTF-8 文本可在原生编辑器重新选择编码。
- Git LFS 指针按原样显示，不联网获取 LFS 对象；Submodule Gitlink 不冒充普通文件，给出明确提示。

接口文档：[FileSystemProvider](https://code.visualstudio.com/api/references/vscode-api#FileSystemProvider)、[registerFileSystemProvider](https://code.visualstudio.com/api/references/vscode-api#workspace.registerFileSystemProvider)。

## 状态、性能与仓库发现

每个仓库有独立比较状态，根路径用于区分同名仓库和 linked worktree。VS Code 内置 Git 扩展的公开导出 API 可辅助发现仓库及监听状态变化；Git CLI 执行比较和对象读取。相关接口以 [内置 Git 扩展 API 声明](https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts) 为依据，不读取私有字段。

选择的 Base、Target 可写入 Workspace 状态，清除时同步移除。恢复时验证所选提交是否仍存在，失效则提示重新选择。文件列表只查询状态，不提前读取全部文件内容；自动刷新防抖，切换比较时取消或忽略过期异步结果。历史内容缓存有容量边界，工作区与暂存区的变化不会被永久缓存掩盖。

树形 / 列表、文件过滤和排序作用于当前比较结果；每个仓库的操作保持明确归属。文件节点提供状态、相对路径、完整路径提示和定位工作区文件的入口。

## 现有扩展调研

**Diff Chooser** 在内置 SCM 容器中注册独立 Tree View，以每仓库状态管理工作树比较。其额外 SCM provider 服务于 gutter 功能，yadif 不需要复制这部分；其分支默认 merge-base 语义也不用于 yadif。[项目 README](https://github.com/pprg1996/diff-chooser#readme)、[视图贡献](https://github.com/pprg1996/diff-chooser/blob/HEAD/package.json)、[TreeDataProvider](https://github.com/pprg1996/diff-chooser/blob/HEAD/src/comparison-view.ts)。

**Git Tree Compare** 提供树形 / 列表、每仓库状态、自动刷新与原生多文件比较。可借鉴其文件节点组织和 `vscode.changes` 使用方式。它还包含 Discard、PR fetch 和 checkout 等功能，超出 yadif 的只读比较范围。[项目 README](https://github.com/letmaik/vscode-git-tree-compare#readme)、[Open All Changes 实现](https://github.com/letmaik/vscode-git-tree-compare/blob/master/src/treeProvider.ts#L2173-L2200)。

本项目独立实现上述流程，调研仅用于确认公开 API 能力与设计取舍。

## 验证范围

自动化测试使用临时 Git 仓库验证 NUL 状态解析、快照方向、内容读取、特殊路径、未跟踪文件、Detached HEAD 与 Git worktree 等核心行为，并检查比较和内容读取不改动仓库状态。

Windows 命令行测试用于本次开发验证；Linux、macOS 由 CI 矩阵验证。本次开发未打开 VS Code，也未验证界面操作。界面验收需要用户在 Extension Development Host 或安装 VSIX 后完成，清单见 [README](../README.zh-CN.md)。界面操作或其他操作系统尚未运行时，不将其表述为已验证通过。
