[English](architecture.md) | [简体中文](architecture.zh-CN.md)

# yadif 架构

## 比较引擎

Base 为左端点，Target 为右端点，语义对应 `git diff A B`。端点包括提交、HEAD、分支、Tag、Index 和 Working Tree；引用使用前先解析为实际提交 ID。不计算 merge base，不执行 checkout、reset、暂存或提交。

Git CLI 使用参数化进程调用，不拼接 shell。状态及路径输出按 NUL 分隔解析，保留空格、Unicode、制表符等合法路径字符；重命名、复制保留两侧路径。Working Tree 读取磁盘，已跟踪文件包含暂存和未暂存修改；未跟踪文件另外通过 `git ls-files --others --exclude-standard -z` 查询，并遵守忽略规则。

## 原生 SCM 提供者

`scm.createSourceControl` 为每个仓库创建独立的工具提供者，通过 `scmProviderOptions` 提案关联到原 Git 提供者。VS Code 1.149.0 移除了 `isHidden` 参数，注册时根据宿主函数的参数数量，将父提供者传入第五或第六个位置。各工具拥有自己的 `Changes` 资源组。原生 SCM 选择决定显示哪个提供者的 Changes。

原生工具取代了原有的 `yadif.comparison` Tree View。

输入框隐藏且禁用，不贡献提交、暂存或丢弃操作。原生资源状态保留重命名提示、工作文件映射与 `yadif.openDiff` 命令。文件夹与列表使用原生 SCM 共享模式。`yadif.toggleLayout` 保留命令 ID 并调用原生 View as Tree/List 操作；`scm.defaultViewMode` 只是初始偏好。独立的 `yadif.layout` 配置项已移除。

单仓库名称为 `Yadif Tool`；多仓库加入仓库标识，同名时使用路径区分。提供者不设置 `rootUri`，让仓库行使用该名称。Changes 原生 Tree 分组可能包含文件系统上层目录，可使用原生 List 视图避免此分组。

原生父子关联让各工具位于对应 Git 仓库下方，不依赖名称、路径或发现时间排序。仓库列表将工具显示为父仓库的子行。已有 worktree 子项沿用原生同级顺序。只读适配器读取内置 Git 的内部导出 `model.repositories[].sourceControl`，支持 VS Code 1.146.0 直接提供的原生控件，以及 1.149.0 包装在 Git 对象内的原生控件。适配器会校验提供者身份及规范仓库根路径。

原 Git 提供者未就绪时等待注册；关联不可用或接口不兼容时明确诊断，不创建无关联的独立工具。原仓库关闭、重新打开时释放或重建工具关联，比较仍按根路径持久化。不修改 VS Code 安装文件、原生排序状态或 Git 资源组。

提供者的原生 `statusBarCommands` 显示 HEAD → Working Tree 等摘要，提示保留完整端点标签与解析后的 SHA。点击调用 `yadif.editEndpoints`，先选 Base 或 Target，再进入已有选择器。摘要更新不重建提供者，文字样式由原生主题决定。提供者、资源组和文件菜单提供已有操作，命令 ID 保持不变。

可通过工具行摘要、仓库右键菜单或命令面板选择端点，不要求特定仓库布局设置，激活时也不再弹出相关配置提醒。扩展不修改全局设置或业务仓库配置文件。

[SCM Provider Guide](https://code.visualstudio.com/api/extension-guides/scm-provider)、[1.146.0 父关联提案](https://github.com/microsoft/vscode/blob/1.146.0/src/vscode-dts/vscode.proposed.scmProviderOptions.d.ts)、[1.149.0 父关联提案](https://github.com/microsoft/vscode/blob/1.149.0/src/vscode-dts/vscode.proposed.scmProviderOptions.d.ts)、[原生父子定位](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/contrib/scm/browser/scmRepositoriesViewPane.ts)、[内部 Git model 导出](https://github.com/microsoft/vscode/blob/1.146.0/extensions/git/src/api/extension.ts)及 [1.149.0 Git 包装对象](https://github.com/microsoft/vscode/blob/1.149.0/extensions/git/src/sourceControl.ts)。

## 与 Git 一致的 Changes 装饰

SCM 渲染器检测到资源的 `decorations.iconPath` 时会关闭文件装饰徽标。因此字母模式不设置 SCM 状态图标，统一通过 `FileDecorationProvider` 输出 `M/A/D/R/C/U/T/!` 与原生 Git 主题色。复制与重命名使用同一颜色；删除保留删除线，且不向文件夹传播装饰。文件名着色和文件类型图标由原生 SCM 控制。

显示资源使用 `yadif-scm` scheme、真实绝对路径及查询中的稳定仓库 SHA-256 标识。装饰提供者仅响应当前映射中的完整显示 URI，历史状态不会覆盖工作文件的 Git 或 Explorer 装饰。这些 URI 用于标签和命令身份，不是另一套文件系统。命令仍保存真实 root/change 映射；虚拟快照使用只读 `yadif` scheme，存在的 Working Tree Target 使用实际 `file:` URI。工作文件的诊断计数不复制到比较行。

`git.decorations.enabled=true` 时提供字母、提示和 ThemeColor；关闭时停止文件装饰，通过资源的 `light`/`dark` 图标路径选择随包保存的 VS Code 1.146.0 状态 SVG。16 个资源保留上游原始字节及 [Microsoft MIT 授权](../resources/git-status/LICENSE.txt)。刷新、过滤、清除、配置变化和仓库移除时同步更新资源与装饰失效事件。装饰提供者在内置 Git 激活后注册。

来源：[SCM 渲染器](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/contrib/scm/browser/scmViewPane.ts)、[Git 资源样式](https://github.com/microsoft/vscode/blob/1.146.0/extensions/git/src/repository.ts)、[Git 装饰提供者](https://github.com/microsoft/vscode/blob/1.146.0/extensions/git/src/decorationProvider.ts)。

## Graph 历史与端点命令

Tool 通过 `scmHistoryProvider` 提案提供薄层 `GitHistoryBridge`，将查询、当前引用、文件变化及历史事件转发给对应原 Git 历史提供者，不另写历史计算引擎，也不改写 Graph 私有状态。挂接后主动发出一次当前引用事件，因为 VS Code 1.146.0 在赋值历史提供者时仅订阅未来事件。销毁时只移除桥接自己的监听器，不销毁借用的 Git 提供者；父提供者等待、替换及关闭沿用 Tool 生命周期处理。

Graph Auto 在 Yadif Tool 活动时也能显示真实提交，无需为查看历史手动固定仓库。Tool 与 Git 仍是不同的原生提供者身份；Graph 按提供者保存状态，在两者间切换可能重置筛选、滚动或选择。若希望始终使用原 Git 身份，可在原生状态栏仓库选择器中为该窗口会话固定原仓库。可选固定及准确界面状态保持仍需人工验收。

`contribSourceControlHistoryItemMenu` 启用的 `scm/historyItem/context` 为 Git 或已注册 Tool 提供者显示 Set as Yadif Base/Target。只有传入对象恰好是当前注册的 Tool SourceControl 时，才归一化到实际父提供者；伪造的 Yadif 形状对象和文件资源上下文被拒绝。随后校验规范仓库、单个真实提交 SHA 及 Git 实际解析结果；拒绝多选与虚拟节点，保留另一端点并忽略过期操作。不为 Tool 增加 Git 提交、暂存、丢弃或 checkout 操作。

来源：[1.146.0 历史提案](https://github.com/microsoft/vscode/blob/1.146.0/src/vscode-dts/vscode.proposed.scmHistoryProvider.d.ts)、[历史提供者事件桥接](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/api/common/extHostSCM.ts)、[原生 Graph 模型与提供者状态](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/contrib/scm/browser/scmHistoryViewPane.ts)。

## 实验版兼容性

个人安装包 `yadif.vsix` 使用 Git 提交 hash 标识构建，支持 VS Code **1.146.0** 和 **1.149.0**。打包时从 Git 自动生成构建标识，不维护手动版本号。引擎声明从 `^1.146.0` 开始，稳定类型依赖和随仓库保存的提案声明固定为 **1.146.0**。启用 `scmProviderOptions`、`scmHistoryProvider`、`contribSourceControlHistoryItemMenu` 三项提案。自动父关联也依赖上述内部 Git 适配器，升级后需重新检查兼容性。

开发启动、隔离宿主测试与安装后使用均需要 `--enable-proposed-api=yadif.yadif`，或在 `argv.json` 加入等效的 `"enable-proposed-api": ["yadif.yadif"]`。仅安装 VSIX 不会启用提案；改变运行时参数后需完全退出 VS Code 并重启。缺少提案支持时明确提示配置方法，不恢复旧的独立视图。提案接口不稳定，[官方文档](https://code.visualstudio.com/api/advanced-topics/using-proposed-api)建议使用 Insiders 开发，并说明使用提案的扩展不应作为普通 Marketplace 扩展发布。

## 原生编辑器与可编辑 Working Tree Target

单文件使用公开的 `vscode.diff(leftUri, rightUri, title)`；Open All Changes 使用公开的 `vscode.changes(title, resourceList)`，列表项为 `[labelUri, originalUri, modifiedUri]`，新增、删除的缺失侧使用 `undefined`。来源：[官方命令文档](https://code.visualstudio.com/api/references/commands)、[1.146.0 命令适配实现](https://github.com/microsoft/vscode/blob/1.146.0/src/vs/workbench/api/common/extHostApiCommands.ts)。

Base 始终使用只读虚拟文件系统，包括 Working Tree Base。存在的 Working Tree Target 使用真实文件 URI 和原生可编辑文档，包含未保存编辑；只有用户普通编辑器 Save 才写入工作文件。提交、Index 及缺失 Target 侧保持只读；重命名使用两侧新旧路径。Multi Diff 遵循同一 URI 规则。构造和打开比较的命令不会写入仓库文件。

稳定的左右 URI 使重复点击能够复用仅文件名标题的已有 Diff，并保留编辑器状态。Working Tree Target 使用原生文档跟踪磁盘及缓冲区，比较刷新后其 URI 仍不变；实时虚拟 Base 快照在比较变化后生成新代次，历史虚拟 URI 保持稳定。已有含端点的长标题标签迁移时，会以相同 URI 关闭重开一次，因为原生编辑器不会为相同输入直接更新标签。

只读 `FileSystemProvider` 保留快照原始字节，拒绝所有修改方法。文件列表与虚拟 Working Tree 快照读取磁盘状态；可编辑 Target 可以显示尚未 Save 的内容。列表不预加载正文。`yadif.maxFileSizeMB` 仅限制虚拟快照读取，历史缓存有容量边界；原生可编辑文件使用 VS Code 自身的大文件处理。原生编辑器处理二进制检测与编码。Git LFS 按存储内容显示指针，Submodule Gitlink 提示不支持。Open Working File 也打开通常可编辑的工作文件。

## 发现、持久化与取消

内置 Git 扩展的[公开 API](https://github.com/microsoft/vscode/blob/1.146.0/extensions/git/src/api/git.d.ts)辅助发现仓库及订阅状态变化，CLI 发现也覆盖工作区文件夹；规范根路径区分仓库和 linked worktree。内部 Git 访问仅限上述只读父提供者适配器。

新仓库使用 HEAD → Working Tree；有效的保存端点优先，各仓库独立存入工作区状态。恢复的引用在比较时解析，失效则显示错误并提示重新选择。Clear 移除保存端点，未来重开时回到 HEAD → Working Tree；关闭持久化也在重开时使用此默认值。

自动刷新防抖。同一端点刷新时保留上次成功结果，直到当前任务成功后替换。加载期间保留文件行、数量及装饰；失败则保留原结果，并标记 `Changes (Comparison failed)`。首次加载或失败时没有旧结果。切换端点或清除选择会移除旧结果。

SCM 按仓库及文件路径复用可见属性未变化的资源对象，包括新计算但内容相同的结果。命令参数保持稳定，资源对应的变更映射更新到最新结果。只有文件行实际变化才更新 `resourceStates`；加载事件或其他仓库刷新不替换未变化的行。加载期间分组标题保持 `Changes`，沿用现有原生进度显示。

改变端点会取消进行中的 Git 任务，代次检查丢弃过期的发现、比较和 Graph 端点结果。移除或销毁提供者时释放资源组、监听器及活动任务。过滤只影响 Yadif Tool 资源，不改变底层比较结果。

## 日志与验证边界

激活时创建名为 `yadif` 的原生 `LogOutputChannel`。纯函数 `formatLogEntry(entry): string[]` 将结构化事件转为易读英文。时间戳与级别由 VS Code 提供；耗时置于摘要末尾，格式为 `[123ms]`，包括 `[0ms]`。端点标签与完整 SHA、仓库路径、状态、重命名路径、字节数、查询结果和错误仍可诊断；控制字符转义，不记录文件正文、环境变量或虚拟 URI 的 JSON 查询。

内存历史最多保留 1,000 条事件。内部诊断导出将 manager、原生 SCM 提供者/资源、content provider 和 logger 提供给 Extension Host 测试，不承诺为公开扩展 API。

原生日志验证读取实际 `yadif.log`，只移除行首 VS Code 前缀，再按顺序、准确行数与重复次数核对完整预期事件块。报告保留机器可读事件，并分别统计事件数与实际日志行数。

真实宿主验证使用生成的测试工作区、独立配置目录与 Windows 隔离隐藏桌面，核对提供者注册、输入框隐藏、端点菜单、刷新资源稳定性、命令处理、资源状态、真实 Diff/Multi Diff、易读日志、只读虚拟快照与显式 Working Tree 编辑。菜单贡献与处理函数断言不模拟点击 Graph 菜单，也不证明 Graph 固定、筛选、滚动或选择保持。本次不验证 Linux。运行方法、结果与人工检查放在[独立验收文档](acceptance.zh-CN.md)。
