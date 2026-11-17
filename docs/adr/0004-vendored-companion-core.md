# 0004 共享内核以 vendored tarball 分发并做 CI 校验

- 状态：已采纳
- 日期：2026-11-14

## 背景

[计划 4.2.3](../plan.md) 首选 GitHub 仓库 + git tag 分发。实际接入后，CI 上 `companion-core` git 依赖的 `prepare` 构建产出的 `dist/index.d.ts` 只有 180B（本地为 8.35KB），导致 CI 的类型解析失败（lint 报大量 error-typed value）。该构建依赖 CI 环境，行为不可复现，且每次安装都要重新构建。

## 决策

ChatBot 以 vendored tarball（`vendor/companion-core-0.3.0.tgz`，内含已构建的 `dist`）作为依赖来源；`vendor/companion-core.sha256` 记录校验值，CI 通过 `pnpm verify:vendor` 校验。内核发布以GitHub tag为目标；当前工作版本的构建状态见vendor索引；升级流程见 [vendor/README.md](../../vendor/README.md)。

## 影响

- 安装确定、无需安装期构建脚本，CI 与本地一致；内核代码仍是单一来源，不复制源码。
- 与桌游侧同样的 vendored 方式保持一致，双端升级在联合阶段按 [计划 4.2.3](../plan.md) 执行。
- 代价：升级内核需要手工替换 tarball、更新 sha256 并走完整质量门禁；由 CI 校验防止 tarball 被误改。
