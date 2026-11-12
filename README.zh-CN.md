[English](README.md) | [简体中文](README.zh-CN.md)

# yadif

在 VS Code 原生 Source Control 界面中比较 Git 快照。端点可以是提交、分支、Tag、HEAD、Index 或 Working Tree；单文件使用原生 Diff Editor，Open All Changes 使用原生 Multi Diff。

比较语义为 `git diff A B`：Base 在左，Target 在右。Working Tree 包含已跟踪文件的暂存、未暂存修改，并按配置加入未跟踪文件。比较引擎只读取仓库与磁盘文件。

## 安装实验版 VSIX

构建以 Git 提交 hash 标识，以 **VS Code 1.146.0** 为兼容基线，需要 Git。它使用实验性 SCM API，以个人 VSIX 分发。[官方 Proposed API 说明](https://code.visualstudio.com/api/advanced-topics/using-proposed-api)建议使用 Insiders 开发提案接口；本安装包需要显式启用接口，不作为普通 Marketplace 版本发布。

1. 在扩展面板选择 **… → Install from VSIX…**，安装 `yadif.vsix`。
2. 完全退出所有 VS Code 窗口，再用所需参数打开仓库：

   ```powershell
   code --enable-proposed-api=yadif.yadif "C:\path\to\repository"
   ```

若希望以后默认启用，运行 **Preferences: Configure Runtime Arguments（首选项：配置运行时参数）**，在现有 `argv.json` 对象中加入 `"enable-proposed-api": ["yadif.yadif"]`，保存后完全退出 VS Code，再正常启动。仅重载窗口无法补加缺少的启动参数。未启用实验接口时，扩展会给出配置方法。yadif 不修改全局设置，也不会在业务仓库中创建配置文件。

## 使用原生 Source Control

新仓库默认比较 **HEAD → Working Tree**；开启持久化时恢复已有端点。

```text
Repositories
└── demo
    └── Yadif Tool  HEAD → Working Tree
Changes
└── Changes (N)
    └── 变更文件
Graph
└── demo 的原生 Git 历史
```

选择 **demo** 显示原 Git 变更；选择 **Yadif Tool** 在同一个内置 Changes 视图显示比较结果。Yadif Tool 自动关联对应原 Git 仓库，在仓库列表中显示为其子行；已有 worktree 子项沿用原生顺序。多仓库分别使用 `Yadif Tool · 仓库标识` 名称。

工具仓库行显示 **HEAD → Working Tree** 等比较摘要，悬停提示保留端点标签与解析后的完整提交 SHA。点击摘要，先选择 Base 或 Target，再选择端点。摘要使用原生文字样式，颜色由 VS Code 当前主题决定。右键工具仓库也可选择 **Select Base** 或 **Select Target**。支持按提交信息或 SHA 搜索、选择分支与 Tag，以及直接输入引用。

在原生 Graph 中右键一个真实提交，选择 **Set as Yadif Base** 或 **Set as Yadif Target**。命令更新对应 Git 仓库的比较，并保留另一端点。多选和 incoming/outgoing 等虚拟节点不能用作端点。

Graph 自动选中 **Yadif Tool** 时，现在会通过转发桥接显示对应 Git 仓库的历史。查询、引用与历史变化事件均来自原 Git 提供者，无需手动固定也能看到提交。Tool 仍有自己的原生提供者身份，因此在 Git 与 Tool 间切换时，Graph 的筛选、滚动或选择状态可能变化。若希望 Graph 始终使用原提供者身份，可在每个窗口会话的原生状态栏仓库选择器中明确选择 demo；这是可选固定，重载后需要重新选择。

点击比较文件打开 Diff。重复点击同一比较文件会复用已打开的 Diff 标签，标签标题仅显示文件名。重命名左侧使用旧路径，右侧使用新路径；新增、删除的缺失侧为空。状态包括 `M` 修改、`A` 新增、`D` 删除、`R` 重命名、`C` 复制（Git 检测到时）、`U` 未跟踪、`T` 类型变化与 `!` 冲突。

刷新同一比较时，上次成功的文件列表、数量和装饰会保留到新结果就绪。未变化的文件行保持身份，标题保持 `Changes`，沿用现有原生进度显示。刷新失败时保留上次结果，并将分组标记为 `Changes (Comparison failed)`；首次加载失败则没有文件列表。切换比较端点或清除比较会移除旧结果。

Changes 使用原生 Git 状态字母和主题色，保留通常的文件类型图标。关闭 `git.decorations.enabled` 时改用 Git 的 light/dark SVG 状态图标。比较装饰与原 Git Changes、Explorer 隔离；Git 状态旁的 `1` 等工作文件诊断数量不复制到历史比较行。

提供者菜单、Changes 菜单、文件右键菜单及命令面板提供以下操作：

| 操作 | 用途 |
| --- | --- |
| Edit Comparison Endpoints | 从工具行摘要选择 Base 或 Target |
| Select Base / Select Target | 直接编辑比较端点 |
| Compare with Working Tree / Compare with HEAD | 快速选择 Target |
| Swap Sides / Refresh | 交换方向或重新计算 |
| Clear Comparison | 清除比较及保存端点；重新打开时使用 HEAD → Working Tree |
| Open All Changes | 打开原生 Multi Diff |
| Filter Files | 按路径或状态过滤比较文件 |
| Toggle Tree / List | 选择原生 View as Tree / View as List |
| Open Working File | 打开通常的工作区文件 |
| Show Output | 打开 yadif 日志通道 |

命令使用所操作的 SCM 提供者或文件资源，缺少上下文时提示选择仓库。Git worktree 独立保存比较。Yadif Tool 隐藏提交输入框，不提供提交、暂存或丢弃操作。

## Output 日志

打开 **View → Output（查看 → 输出）**，选择 **yadif**，或运行 **yadif: Show Output**。扩展激活时创建日志通道。

易读英文日志保留仓库路径、端点标签与完整 SHA、文件状态、重命名路径、命令结果和读取字节数。时间戳与级别由 VS Code 提供；有耗时的摘要行以 `[123ms]` 结尾，也支持 `[0ms]`。路径中的控制字符会转义；不记录文件正文或虚拟 URI 中的 JSON 查询。内部结构化历史最多保留 1,000 条诊断事件。

运行 **Developer: Set Log Level... → yadif → Debug / Trace** 可查看更详细的 Git 查询和读取信息。

## 设置

| 设置 | 含义 |
| --- | --- |
| `yadif.includeUntracked` | 加入未跟踪且未被忽略的文件，默认 `true` |
| `yadif.detectRenames` | 让 Git 检测重命名，默认 `true` |
| `yadif.autoRefresh` | 文件或 Git 状态变化后防抖刷新，默认 `true` |
| `yadif.defaultTarget` | 清除后手动创建比较时使用的 Target：`workingTree`、`HEAD` 或 `index` |
| `yadif.persistComparison` | 恢复各仓库端点，默认 `true` |
| `yadif.maxFileSizeMB` | 虚拟快照按需读取大小上限，默认 10 MiB |
| `scm.defaultViewMode` | 原生 `tree` 或 `list` 初始偏好；当前视图使用原生展示操作切换 |

布局沿用 Changes 原生 Tree/List 模式，与其他 SCM 提供者共享。不再提供独立的 yadif 布局设置；已有配置中的过时 `yadif.layout` 条目可以删除。

## 编辑行为与边界

- Base 始终通过只读虚拟快照打开，包括 Working Tree Base。存在的 Working Tree Target 打开真实可编辑工作文件，普通编辑及 Save 会更新该文件；Index、提交和缺失 Target 侧保持只读。Multi Diff 使用同一规则。
- 比较文件列表读取磁盘状态；可编辑 Working Tree Target 使用原生文档，可以显示未保存的缓冲区。保存后再刷新文件列表。
- 文件列表不预加载正文。虚拟快照读取受 `yadif.maxFileSizeMB` 限制，可编辑 Working Tree Target 使用 VS Code 原生文件及大文件处理。
- 二进制保持原始字节。非 UTF-8 文本可使用 **Reopen with Encoding**。
- Git LFS 显示存储的指针，不获取对象；Submodule Gitlink 需打开对应子仓库。
- 引用失效以及 Git、文件读取失败时会提示重新选择或刷新。
- 实验性 SCM API 可能变化；类型与提案声明固定为 1.146.0。
- 自动定位通过只读适配器接入 1.146.0 的内置 Git 实现。此内部集成变化时，yadif 会提示兼容性问题并延后显示工具，不将其放在错误仓库下。升级 VS Code 后需要重新检查兼容性。
- 为保留仓库行名称 Yadif Tool，提供者不设置 `rootUri`。原生 Tree 视图因此可能包含文件系统上层目录；若不希望出现这些分组，可选择原生 List 视图。

## 开发

源码构建需要 Node.js 22 或以上以运行 vsce 4，无需 GitLens 或第三方 Git Graph。

```sh
npm install
npm test
npm run package
```

安装包以 `yadif.vsix` 文件名生成于项目根目录。打包时从 Git HEAD 生成构建标识：VSIX 必填的内部版本为 `0.0.0+git.<12位 hash>`，含未提交改动时追加 `.dirty`。源码清单只保留固定的 `0.0.0` 占位；打包不回写清单，也不创建提交或 Tag。该元数据用于识别构建，不提供递增升级序号。更新已有安装时，请自行安装该 VSIX。按 **F5** 调试时，启动配置已启用 `yadif.yadif` 实验接口。真实宿主测试使用 Windows 隔离桌面、独立配置目录与相同参数。随包的 Git 状态 SVG 来自 VS Code 1.146.0，遵循 [Microsoft MIT 授权](resources/git-status/LICENSE.txt)。实现说明见[架构文档](docs/architecture.zh-CN.md)，验证结果见[独立验收记录](docs/acceptance.zh-CN.md)。
