[English](acceptance.md) | [简体中文](acceptance.zh-CN.md)

# yadif 验证与验收

## 可读日志验证结果：2026-11-12

Windows、VS Code 1.146.0 环境下，**54/54 项单元测试和 12/12 项真实 Extension Host 检查通过**。可读的原生 `yadif.log` 将 **243 个事件输出为 645 行**，全部按顺序及准确的重复次数核对一致。9 次比较均保留端点标签与完整 SHA、文件数量、状态、路径及重命名明细。测试还实际打开了原生 Diff 与 Multi Diff 编辑器，验证只读文件访问，并确认仓库内容、HEAD 和暂存区字节未改变。

每次新运行都会替换 `.vscode-test/validation/latest/result.json`、`log-validation.json` 和 `yadif.log` 所指向的证据。套件日志中的无效提交错误属于故意触发的失败场景，随后会检查恢复。本轮不验证 Linux、macOS，也不检查像素外观。

## 自动化验证

`npm test` 使用临时 Git 仓库验证核心 Git 计算和解析，覆盖提交、HEAD、Index、工作区、特殊文件名及只读行为。测试夹具只会写入自己的临时目录。

本轮验证范围为 Windows，不验证 Linux 或 macOS。现有跨平台 CI 单元测试与构建矩阵保留，其运行结果需单独检查，不能由 Windows 通过推断其他平台也通过。

## 真实 Extension Host 与日志验证

`npm run test:extension` 会启动真实的 VS Code Extension Host 并加载待测扩展，使用隔离的用户数据目录、扩展目录、测试工作区和日志目录，不会将扩展安装到用户平时使用的 VS Code 配置中。

Windows 上，运行器会在独立的隐藏 Windows 桌面中启动 VS Code，不切换用户当前桌面。执行：

```powershell
npm run test:extension
```

设置 `VSCODE_EXECUTABLE_PATH` 时运行器会使用指定的 VS Code；否则通过官方测试工具下载。此验证在隔离桌面中运行真实 Windows Extension Host，不使用 computer-use 自动化。

此验证会将扩展激活、原生 `yadif` 日志通道、比较状态与文件列表数据、Tree View 条目、原生 Diff 命令和只读虚拟文件内容与测试夹具预期核对。它读取实际的可读 `yadif.log`，仅移除原生时间戳与级别前缀，再按顺序和准确的出现次数匹配完整预期事件块。比较检查包含端点标签与完整 SHA、数量、状态、路径和重命名明细；缺行、错序、内容变化或重复次数不符必须失败。内部事件数与实际日志行数分别统计。

套件还会检查比较前后仓库状态不变。使用固定预期文本的格式化器和磁盘校验测试覆盖耗时位置、零耗时、无耗时、错误消息、空比较、状态、特殊路径和损坏日志。轻量日志单元测试通过通道替身检查输出格式与历史容量边界，不能代替真实 Extension Host 运行。机器可读结果报告继续保留内部结构化记录，原生日志则使用可读文本，不再输出 JSON。

每次运行的证据保存在 `.vscode-test/validation/`。`latest/run.json` 指向该次运行的测试夹具、结果和原生 VS Code 日志目录；测试套件生成结果后，`latest/result.json` 保存各项检查结果。运行器失败会单独记录，只有进程和结果检查均成功后才能报告通过。

文件列表数据、Tree View 条目、命令参数、Diff 内容与日志正确，可以确认已覆盖的功能行为；它们不能证明像素布局、图标外观、文本截断、主题对比度或全部交互渲染状态。这些视觉细节不属于仅依赖日志的验证范围。

## 手动验收

在 Extension Development Host 或安装 VSIX 后检查剩余的视觉与交互行为，实际执行检查后再记录结果；自动化数据和日志检查通过，不会自动完成这份清单。

- [ ] 安装 VSIX 后能在命令面板找到 yadif 命令，Source Control 中有比较视图。
- [ ] 任选两个提交，文件列表与 `git diff --name-status -M A B` 一致。
- [ ] 提交与 Working Tree 比较同时包含暂存、未暂存和未跟踪文件。
- [ ] 点击 M/A/D/R 文件，左右版本及重命名路径正确；中文、空格和特殊字符路径可打开。
- [ ] 原生 Git Changes / Staged Changes 不受影响，打开比较前后仓库和文件内容没有变化。
- [ ] 交换方向、过滤文件、树形 / 列表切换、刷新与清除符合预期。
- [ ] Open All Changes 打开原生多文件比较，空比较显示空状态。
- [ ] 多仓库、Detached HEAD 与 Git worktree 的端点和文件列表相互独立。
- [ ] 重新加载窗口能恢复比较；无效提交、缺失文件、大文件和二进制文件有明确反馈。

实现方式与 API 边界见[架构说明](architecture.zh-CN.md)。
