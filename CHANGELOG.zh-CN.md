[English](CHANGELOG.md) | [简体中文](CHANGELOG.zh-CN.md)

# 更新日志

## 未发布（Unreleased）

`1f153c6 — init` 之后尚未提交的修改统一记录在此区段。已提交的历史按短提交 SHA 与提交标题分组。

- 增加原生 `yadif` Output 日志通道和 **yadif: Show Output** 命令。
- 为 Git 查询、比较、命令及内容读取输出易读的英文消息，不记录文件正文。时间戳与级别前缀由 VS Code 提供；有耗时的摘要行以 `[123ms]` 结尾，比较结果逐个文件显示。
- 在有界诊断历史与机器可读验证报告中保留结构化事件，并按顺序及重复次数核对完整的可读原生日志行。
- 增加真实 Extension Host 验证，使用隔离配置、测试工作区、结果文件和原生日志产物。
- 仓库测试改为比较真实文件系统路径，并覆盖跨平台目录链接场景。
- CI 矩阵中的一个平台失败时，允许其他平台独立运行完成。
- 将两个 README 中的验证与验收清单移至独立双语文档。

## 1f153c6 — init

- 在 VS Code 自带 Source Control 容器中提供 yadif 比较文件视图。
- 支持选择 Commit、HEAD、Branch、Tag、Index 与 Working Tree，按快照计算差异。
- 提供 QuickPick 端点选择、提交搜索、SHA 输入、交换、刷新和清除。
- 展示新增、删除、修改、重命名、复制及未跟踪文件，提供树形 / 列表与文件过滤。
- 点击文件打开原生 Diff Editor，支持 Open All Changes 原生多文件比较。
- 使用只读虚拟文件保留二进制字节，按需读取内容并限制大文件大小。
- 支持多仓库、Git worktree、每仓库比较持久化与防抖自动刷新。
- 提供自动化测试、开发调试配置与 VSIX 打包流程。
- 记录原生 Graph 上下文菜单仍需 proposed API 的限制，使用完整命令面板流程。
