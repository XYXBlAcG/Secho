# vendor

`companion-core-*.tgz` 是共享内核的发布产物，按 [ADR 0004](../docs/adr/0004-vendored-companion-core.md) 的约定 vendored 进本仓库；来源与校验值只维护在 `companion-core.sha256`，CI 通过 `pnpm verify:vendor` 校验。

## 升级

在 companion-core 源码目录核对目标版本，运行对应协议测试、类型检查和构建后执行 `npm pack`。当前 0.3.0 来自 companion-core 源码构建，包含图片、工具及流式工具协议；发布 tag 待补，构建与契约状态见[计划 4.2.3](../docs/plan.md)与[共享内核索引](../packages/contracts/src/index.ts)。

把新 tarball 复制到本目录，更新 `packages/contracts`、`packages/llm` 的 `companion-core` 依赖为 `file:../../vendor/<name>.tgz`，用 `shasum -a 256` 重写 `companion-core.sha256`，然后：

```bash
pnpm install
pnpm verify:vendor
pnpm typecheck
pnpm typecheck:root
```

随后运行改动范围的lint、协议和调用方测试；不默认运行全量测试。

升级需双端验证：桌游侧同样 vendored（见其 `vendor/README.md`），内核公共 API 变更须 semver 并同步升级计划（[计划 4.2.3](../docs/plan.md)）。
