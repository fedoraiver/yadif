[English](CHANGELOG.md) | [简体中文](CHANGELOG.zh-CN.md)

# 更新日志

## 0.1.0

- 在 VS Code 自带 Source Control 容器中提供 yadif 比较文件视图。
- 支持选择 Commit、HEAD、Branch、Tag、Index 与 Working Tree，按快照计算差异。
- 提供 QuickPick 端点选择、提交搜索、SHA 输入、交换、刷新和清除。
- 展示新增、删除、修改、重命名、复制及未跟踪文件，提供树形 / 列表与文件过滤。
- 点击文件打开原生 Diff Editor，支持 Open All Changes 原生多文件比较。
- 使用只读虚拟文件保留二进制字节，按需读取内容并限制大文件大小。
- 支持多仓库、Git worktree、每仓库比较持久化与防抖自动刷新。
- 提供自动化测试、开发调试配置与 VSIX 打包流程。
- 记录原生 Graph 上下文菜单仍需 proposed API 的限制，使用完整命令面板流程。
