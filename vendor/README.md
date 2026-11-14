# vendor

`companion-core-*.tgz` 是共享内核的发布产物，按 [ADR 0004](../docs/adr/0004-vendored-companion-core.md) 的约定 vendored 进本仓库；来源与校验值只维护在 `companion-core.sha256`，CI 通过 `pnpm verify:vendor` 校验。

## 升级

在 companion-core 仓库检出目标 tag 并构建打包：

```bash
git checkout v0.2.0
npm install
npm run build
npm pack
```

把新 tarball 复制到本目录，更新 `packages/contracts`、`packages/llm` 的 `companion-core` 依赖为 `file:../../vendor/<name>.tgz`，用 `shasum -a 256` 重写 `companion-core.sha256`，然后：

```bash
pnpm install
pnpm verify:vendor
pnpm typecheck && pnpm lint && pnpm test && pnpm test:integration
```

升级需双端验证：桌游侧同样 vendored（见其 `vendor/README.md`），内核公共 API 变更须 semver 并同步升级计划（[计划 4.2.3](../docs/plan.md)）。
