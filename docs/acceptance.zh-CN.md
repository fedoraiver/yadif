[English](acceptance.md) | [简体中文](acceptance.zh-CN.md)

# yadif 验证与验收

## Yadif Tool 验证结果：2026-11-12

本次构建由 Git 提交 hash 标识，安装包文件名为 **`yadif.vsix`**，面向 Windows、VS Code **1.146.0**。**128 项单元测试**、**24 项真实 Extension Host 检查**全部通过。原生日志验证通过，包含 **621 个事件、2,062 行及 23 次比较结果**。验收基于未提交的工作树进行；只有打包时仍有未提交改动，才在 Git 构建标识后追加 `.dirty`。

宿主注册独立原生 Yadif Tool 提供者，验证它们关联实际的内置 Git SourceControl 对象，核对输入框隐藏、Changes 资源组、端点/Graph 菜单贡献、隔离字母装饰及随包 light/dark SVG 选择。原生摘要命令在不重建提供者的情况下更新简洁端点标题与完整 SHA 提示。这些属于接口和数据断言，不证明实际行顺序、刷新外观、摘要颜色、徽标外观或主题渲染。

两个工具的历史桥接均暴露对应原 Git 的当前引用，并返回夹具中预期的两个提交、提交变更和解析后的提交数据。Graph 端点命令也接受真实 Tool SourceControl 上下文，并路由到对应父仓库。这验证实际历史数据与处理函数，不模拟 Graph Auto 选择、渲染、筛选或滚动，也不证明两个提供者具有相同的原生视图状态。

真实 Diff、Multi Diff 均成功打开。重复点击活动 Working Tree Target 后保持同一标签、文档版本及文本选择，不额外读取虚拟内容正文。比较刷新后，可编辑右侧保留真实文件 URI；Working Tree Base 刷新后使用新的只读虚拟 URI。历史、Index、Base 和缺失 Target 侧仍为只读。实际编辑并保存只改变夹具工作文件，随后恢复原始字节；最终夹具内容、HEAD、Git 状态及暂存区字节与测试前快照一致。非编辑比较操作保持只读；保存可编辑 Working Tree Target 会按用户操作写入工作文件。

测试也检查仅文件名的标签标题，以及已有端点长标题的迁移：该迁移只对旧长标题标签关闭重开一次，正常重复点击不会重开。

本次证据位置：

- [宿主结果与结构化事件](../.vscode-test/validation/latest/result.json)
- [最近一次原生日志验证](../.vscode-test/validation/latest/log-validation.json)
- [最近一次可读 yadif.log](../.vscode-test/validation/latest/yadif.log)
- [最近一次运行路径](../.vscode-test/validation/latest/run.json)

后续运行会替换 `latest`。日志中的无效引用、虚拟/多选 Graph 端点与无法解析的 SHA 为故意触发的失败检查，应保留原选择，随后还检查恢复。本次未验证 Linux。用户停止 computer-use 并要求不再操作界面，因此下方刷新外观、选中项、展开状态与蓝条的视觉检查保持未勾选；自动化检查已验证加载中及完成后的资源稳定性，不能替代逐帧视觉验证。

## 自动化验证

`npm test` 使用临时仓库覆盖 Git 计算与 NUL 解析、比较方向、提交/HEAD/Index/Working Tree、重命名、特殊文件名、未跟踪文件、Detached HEAD、worktree、只读快照内容、可编辑 Target 映射和读取上限。原生 SCM 测试覆盖状态字母和主题色、SVG 模式、隔离显示 URI、装饰失效、父关联校验、延后注册、父仓库关闭重开、历史转发与引用初始化、端点摘要和安全文本、独立布局设置与端点行依赖移除、默认与恢复、刷新期间文件行与最新命令映射稳定、刷新失败、多仓库、移除资源及任务取消。测试只写入自身临时目录。

固定文本格式化器和磁盘校验测试覆盖重复字段移除、耗时位置、零耗时/无耗时、错误、空比较、状态、重命名、特殊路径、日志缺行/错序和重复次数错误。通道替身检查格式与历史容量，不能替代真实宿主。

## 真实 Windows 宿主与原生日志

执行：

```powershell
npm run test:extension
```

运行器在设置 `VSCODE_EXECUTABLE_PATH` 时使用指定程序，否则通过官方测试工具下载 **1.146.0**。它加入 `--enable-proposed-api=yadif.yadif`，在隔离隐藏 Windows 桌面中启动真实宿主，不切换当前桌面。独立的用户数据、扩展、日志及生成工作区目录避免安装到用户日常 VS Code 配置。夹具使用仓库选择与 Explorer 的默认设置，端点选择不要求特定仓库布局。

宿主检查包括无仓库布局提醒的激活与 Output、默认比较、真实 Git 父对象身份与历史转发、端点菜单贡献、刷新资源稳定性、原生端点摘要、提交结果、Changes 资源、装饰配置、虚拟内容与重命名路径、拒绝快照写入、真实 Diff/Multi Diff、HEAD/Index/Working Tree、重复 Diff 复用、实时 Base 刷新、可编辑 Target 保存和恢复、交换/刷新/清除、多仓库、Git/Tool Graph 路由与非法参数、错误恢复及最终仓库恢复。

磁盘验证定位真实 `yadif.log`，仅移除行首严格匹配的 VS Code 时间戳与级别前缀，再按顺序、准确行数和重复次数匹配完整格式化事件块，包含端点和逐文件行。缺行、内容变化、错序或重复次数错误均会失败。报告保留结构化事件，并分别统计事件数与实际日志行数。

证据保存在 `.vscode-test/validation/`，运行器失败单独记录。只有进程/检查结果与原生日志验证均成功才报告通过。本次仅验证 Windows，现有 CI 配置不代表已经运行或通过其他操作系统。

## 人工验收

使用 Extension Development Host，或安装 `yadif.vsix`后完全退出 VS Code，再以 `--enable-proposed-api=yadif.yadif` 或等效 `argv.json` 持久配置重启。自动化对象、处理函数与日志断言不会将以下界面项标记为已通过。

- [ ] 独立比较视图已消失；Repositories 的 `Yadif Tool` 位于对应原 Git 仓库下方。检查发现时间/名称/路径排序、多仓库和 worktree，并沿用原生同级顺序。
- [ ] 启动时没有仓库布局设置提醒。Yadif Tool 不再展开显示 Base、Target 行或行内编辑按钮；仓库右键命令打开正确选择器且只更新对应端点，没有提交输入框或提交/暂存/丢弃操作。
- [ ] Yadif Tool 行右侧按原生工具栏主题色显示简洁比较摘要；检查截断、完整端点/SHA 提示和点击摘要编辑端点。改变端点只更新文本，不移动或重建工具提供者。
- [ ] 选择 demo 显示普通 Git Changes，选择 Yadif Tool 在同一内置视图显示比较 Changes；状态字母、文件类型图标、删除标记、重命名提示和 light/dark SVG 模式与原生 Git 样式一致。原 Git/Explorer 状态不受影响，不重复工作文件诊断数量。
- [ ] 选中文件并展开目录后连续刷新同一比较，列表、数量、装饰、选中项和展开状态不会先消失再出现；标题保持 `Changes`，现有蓝色进度显示保留，只更新有变化的文件行。刷新失败保留上次结果并标记失败；切换端点和 Clear 则清除旧结果。
- [ ] Changes Tree/List 在 Git 与 Yadif Tool 间共享，没有独立 yadif 布局选项。过滤、空状态及 Open Working File 符合预期。
- [ ] 重复点击 Diff 保持当前编辑器位置、选择及仅文件名的标题；在所用主题和窗口布局下检查 Diff/Multi Diff 展示。
- [ ] 非空 Working Tree Target 可在 Diff 右侧编辑和保存，并写入原工作文件；Base、历史/Index Target、缺失 Target 侧仍只读。使用可丢弃仓库验收，或在结束后恢复编辑过的文件。
- [ ] Git 和 Yadif Tool 的真实 Graph 单提交右键均提供 Set as Yadif Base/Target，并更新对应仓库；多选与 incoming/outgoing 虚拟节点不能设为端点。
- [ ] Graph 保持 Auto，切换 demo/Yadif Tool，两者均显示原仓库真实提交历史，不出现历史为空的提示。重载后及多仓库时重复检查；Tool 图中有提交不再需要手动固定仓库。
- [ ] 检查切换提供者时的 Graph 筛选、滚动和提交选择。Git 与 Tool 使用原生的每提供者视图状态，不保证跨提供者具有相同仓库身份、筛选、滚动或选择。需要单一固定 Graph 视图时，另行检查可选的原生仓库固定功能。
- [ ] 重载窗口后恢复保存比较；Clear 移除保存端点，重开后回到 HEAD → Working Tree。
- [ ] 实际菜单可见性、标签、图标、截断、主题对比度和错误通知可读。为保留 Yadif Tool 名称而省略 `rootUri`，原生 Tree 可能包含上层目录；原生 List 可显示扁平文件行。

原生父子位置、刷新外观与视图状态保持、摘要/主题外观，以及 Graph Auto 渲染和视图状态**尚未视觉验证**。相应自动化检查确认的是上述接口与数据约定。安装与使用见 [README](../README.zh-CN.md)，接口边界见[架构文档](architecture.zh-CN.md)。
