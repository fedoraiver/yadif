[English](README.md) | [简体中文](README.zh-CN.md)

# yadif

轻量级 VS Code Git 快照比较扩展。选择两个提交、分支、Tag、HEAD、暂存区（Index）或工作区（Working Tree），在 VS Code 自带的 **Source Control** 侧边栏中浏览变更，点击文件打开原生 Diff Editor。

比较语义是 `git diff A B`：左侧为 Base，右侧为 Target。工作区比较包含已跟踪文件的暂存、未暂存修改，并按配置加入未跟踪文件。扩展只读取仓库与磁盘文件。

## 安装与调试

安装 VSIX 需要 **VS Code 1.95 或更高版本**，并能在命令行运行 Git。从源码构建还需要 **Node.js 22 或更高版本**，以运行 VSIX 打包工具 vsce 4。

安装已打包版本：

1. 在 VS Code 扩展面板选择 **… → Install from VSIX…**。
2. 选择 `yadif-0.1.1.vsix`。
3. 打开 Git 仓库，从命令面板运行 `yadif: Select Base`。

从源码构建：

```sh
npm install
npm run compile
npm test
npm run package
```

生成的安装包位于项目根目录。使用源码调试时，在 VS Code 打开本项目，完成 `npm install` 后按 **F5** 启动 Extension Development Host；在新窗口中打开用于比较的 Git 仓库。

## 使用

1. 运行 `yadif: Select Base`，在 QuickPick 中选择提交、分支、Tag、HEAD、Index 或 Working Tree。可以按提交信息、短 SHA、分支名筛选，也可以直接输入完整或缩写 SHA。
2. 运行 `yadif: Select Target` 选择右侧端点；首次选择 Base 时使用配置的默认 Target。
3. 打开 Source Control 中的 yadif 比较视图。仓库节点下显示 Base、Target 和变更文件。
4. 点击文件查看比较；文件右键菜单可定位工作区文件。

`Compare with Working Tree` 和 `Compare with HEAD` 可快速切换 Target。`Swap Sides` 交换左右方向，`Refresh` 重新计算，`Clear Comparison` 清除所选仓库的比较及其保存状态。

变更包含 `M` 修改、`A` 新增、`D` 删除、`R` 重命名、`C` 复制（Git 检测到时）、`U` 未跟踪。重命名比较使用旧路径作为左侧、新路径作为右侧。新增和删除的缺失侧为空。

视图标题栏提供刷新、交换、清除操作；更多操作可从命令面板或视图菜单执行：

| 操作 | 用途 |
| --- | --- |
| Select Base / Select Target | 选择比较端点 |
| Compare with Working Tree / Compare with HEAD | 快速选择 Target |
| Swap Sides | 交换 Base 和 Target |
| Refresh | 重新读取 Git 状态和磁盘内容 |
| Clear Comparison | 清除比较 |
| Open All Changes | 在原生多文件 Changes Editor 中打开比较 |
| Filter Files | 按文件路径筛选比较列表 |
| Toggle Tree / List | 按文件夹组织或显示扁平文件列表 |
| Show Output | 打开 yadif 日志通道 |

在多仓库 Workspace 中，每个仓库独立保存端点和比较结果。命令会使用所操作的仓库节点，或要求选择仓库；完整仓库路径用于区分同名仓库。Git worktree 也作为独立仓库处理。

## Output 日志

打开 **View → Output（查看 → 输出）**，在通道下拉列表中选择 **yadif**，或从命令面板运行 **yadif: Show Output**。扩展激活时会创建该日志通道。

日志采用易读的英文消息，不再直接输出 JSON。时间戳与日志级别前缀由 VS Code 提供，消息正文不会重复添加。有耗时的摘要行以 `[123ms]` 这样的方括号耗时结尾；比较结果先显示摘要，再逐个文件显示明细。端点保留标签与完整提交 SHA，重命名文件显示新旧路径；路径中的控制字符会转义，避免生成误导性的日志行。

日志包含读取字节数、Git 查询结果及错误详情，不记录文件正文。结构化事件仍保留在内部诊断历史与验证报告中。运行 **Developer: Set Log Level...**，选择 **yadif**，再选择 **Debug** 或 **Trace**，可查看更详细的 Git 查询和文件读取信息。

## 设置

在 VS Code 设置中搜索 `yadif`，或编辑用户设置：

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

| 设置 | 含义 |
| --- | --- |
| `includeUntracked` | 工作区比较加入未跟踪文件，遵循 Git 忽略规则 |
| `detectRenames` | 让 Git 检测重命名；大型比较可关闭以减少计算 |
| `autoRefresh` | 文件或 Git 状态变化后防抖刷新 |
| `defaultTarget` | 首次比较的默认 Target：`workingTree`、`HEAD` 或 `index` |
| `persistComparison` | 在 Workspace 状态中记住各仓库的比较端点 |
| `layout` | `tree` 文件树或 `list` 扁平列表 |
| `maxFileSizeMB` | 单文件按需读取上限，默认 10 MiB |

## 只读行为与边界

- 比较视图不提供 Stage、Unstage、Discard 或提交操作。历史版本、Index 和 Working Tree 的比较内容均通过只读虚拟文件打开；定位工作区文件会打开通常的工作文件。
- Working Tree 取磁盘内容。编辑器中尚未保存的修改不参与比较，请先保存再刷新。
- 文件列表计算不预先加载文件全文。文件打开时才读取内容；超出配置大小的文件会显示明确提示。
- 二进制内容保持原始字节，由 VS Code 决定可用的查看方式，不强行转换为 UTF-8。非 UTF-8 文本可使用编辑器状态栏的 **Reopen with Encoding** 选择实际编码。
- Git LFS 文件显示 Git 对象中的指针内容，扩展不会自动获取 LFS 对象。
- Submodule 的 Gitlink 不是普通文件内容；遇到此类条目会提示不支持，需打开相应子仓库比较。
- 已保存的提交失效、文件被外部删除或 Git 命令失败时，会给出错误提示并要求重新选择或刷新。
- 原生 Source Control Graph 的 Commit 右键菜单仍需 proposed API，当前版本使用命令面板完成选择。公开 API 调研与取舍见 [架构说明](docs/architecture.zh-CN.md)。

## 开发

项目使用 TypeScript、Git CLI 与 VS Code 稳定扩展 API。源码构建使用 vsce 4 打包，需要 Node.js 22 或更高版本；安装打包后的扩展仅需 VS Code 和 Git。无需安装 GitLens 或第三方 Git Graph。调试配置和构建任务位于 `.vscode` 目录。实现说明见 [docs/architecture.zh-CN.md](docs/architecture.zh-CN.md)。
