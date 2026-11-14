# 0001 集成测试直接使用真实 Postgres（暂不引入 Testcontainers）

- 状态：已采纳
- 日期：2026-11-14

## 背景

[计划](../plan.md)的测试矩阵（3.13）以 "Vitest + Testcontainers + Playwright" 为例，但 M0 开发机没有 Docker。

## 决策

集成测试直接连接真实 PostgreSQL 17 + pgvector，连接串由 `TEST_DATABASE_URL` 提供；测试启动时由全局 setup 应用迁移，用例内清理数据。CI 使用 GitHub Actions service container（`pgvector/pgvector:pg17`）提供同一形态的数据库。

## 影响

- 本地与 CI 使用同一套真实数据库行为，迁移与会话级 SQL 都被真实覆盖。
- 测试库必须独立且会被清空，禁止指向开发库；见 [dev.md](../dev.md)。
- Testcontainers 保留为后续可选项：需要 Docker 时再替换启动方式，不改用例语义。
- 本机无 Docker，Docker/Compose/CI 的实际运行仍需在有 Docker 的环境验证。
