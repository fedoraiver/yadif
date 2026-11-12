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

## Output 日志与诊断

扩展激活时通过 `window.createOutputChannel('yadif', { log: true })` 创建名为 `yadif` 的原生 `LogOutputChannel`，命令 **yadif: Show Output** 用于打开该通道。日志级别使用 VS Code 原生控件选择 Info、Debug 或 Trace，无需新增扩展设置。

内部结构化事件串联扩展激活、仓库发现、端点选择、比较结果、Git 查询、原生 Diff 命令和文件读取。纯函数 `formatLogEntry(entry): string[]` 将事件转换为原生通道中的易读英文日志行。时间戳与级别前缀由 VS Code 提供，正文不重复这些字段；有耗时的摘要行以 `[123ms]` 结尾，也支持 `[0ms]`。

比较摘要之后逐个文件显示明细，保留端点标签与完整 SHA、仓库路径、状态以及重命名的新旧路径。读取事件包含字节数，Git 查询事件包含结果与退出码，错误保留消息及可用的调用栈。控制字符会被转义，消息不会倾倒虚拟 URI 中的 JSON 查询参数，也不记录文件正文或环境变量。

日志器最多在内存中保留 1,000 条最近结构化记录，验证报告保留机器可读记录，可读的原生日志输出由 VS Code 管理。扩展内部的 `extension.exports` 服务对象将 manager、tree provider、content provider、logger 和 view 提供给 Extension Host 测试，这是诊断测试入口，不是新增的用户操作流程，也不承诺为公共 API。

原生日志验证读取实际的 `yadif.log`，仅移除行首严格匹配的 VS Code 时间戳与级别前缀，再按顺序和准确的出现次数核对完整的格式化事件块，包括端点与逐文件明细。缺行、错序、内容变化或重复次数不符均会失败，不再将 Output 日志行解析为 JSON。比较事件可能输出多行，因此报告分别统计内部事件数与实际日志行数。

真实宿主验证使用独立的用户数据目录、扩展目录和生成的测试工作区。本轮仅验证 Windows，使用独立隐藏桌面，不切换当前桌面；Linux、macOS 不在本轮范围内，现有跨平台 CI 单元测试与构建矩阵保留。测试进程和原生日志可作为扩展激活、Tree View 数据、命令路由及真实 Diff 内容的证据，但不能证明像素级外观。运行方式、证据位置及剩余视觉检查见[验证与验收文档](acceptance.zh-CN.md)。

## 现有扩展调研

**Diff Chooser** 在内置 SCM 容器中注册独立 Tree View，以每仓库状态管理工作树比较。其额外 SCM provider 服务于 gutter 功能，yadif 不需要复制这部分；其分支默认 merge-base 语义也不用于 yadif。[项目 README](https://github.com/pprg1996/diff-chooser#readme)、[视图贡献](https://github.com/pprg1996/diff-chooser/blob/HEAD/package.json)、[TreeDataProvider](https://github.com/pprg1996/diff-chooser/blob/HEAD/src/comparison-view.ts)。

**Git Tree Compare** 提供树形 / 列表、每仓库状态、自动刷新与原生多文件比较。可借鉴其文件节点组织和 `vscode.changes` 使用方式。它还包含 Discard、PR fetch 和 checkout 等功能，超出 yadif 的只读比较范围。[项目 README](https://github.com/letmaik/vscode-git-tree-compare#readme)、[Open All Changes 实现](https://github.com/letmaik/vscode-git-tree-compare/blob/master/src/treeProvider.ts#L2173-L2200)。

本项目独立实现上述流程，调研仅用于确认公开 API 能力与设计取舍。

## 验证范围

自动化测试使用临时 Git 仓库验证 NUL 状态解析、快照方向、内容读取、特殊路径、未跟踪文件、Detached HEAD 与 Git worktree 等核心行为，并检查比较和内容读取不改动仓库状态。

单元测试和真实 Extension Host 检查各有验证范围，各操作系统与测试模式的结果应在实际运行后记录。手动视觉检查可在 Extension Development Host 或安装 VSIX 后进行，清单见[独立验收文档](acceptance.zh-CN.md)。日志和功能断言通过，不会自动将视觉检查项标记为通过。
