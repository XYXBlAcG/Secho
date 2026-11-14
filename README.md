# Secho

以关系为中心的角色系统：属性可塑、关系可长、Telegram 随时在场、多角色舞台、角色可切换到工作 Agent。计划与架构决策的唯一来源是 [docs/plan.md](./docs/plan.md)。

当前进度：M0 地基已交付；M1 人格核心主要能力已交付——属性目录/编译器（76 个 curated 属性）、属性工坊 Studio、版本保存与回滚、角色卡 CCv2/V3 导入导出、世界书子集、聊天 Prompt 快照调试、Web 内配置模型 Provider（API Key 加密存储）。剩余：自然语言编辑、版本对比、消息树分支、真实模型盲测。

## 环境要求

- Node.js >= 24
- pnpm 11
- PostgreSQL 17 + pgvector（本地开发或 Docker Compose）

## 本地启动

```bash
pnpm install
cp .env.example .env.local
pnpm dev        # 迁移数据库后并行启动 server / worker / web
```

Web：<http://localhost:5173>，API：<http://localhost:3000>。

## 质量门禁

```bash
pnpm typecheck
pnpm lint
pnpm test               # 单元测试
pnpm test:integration   # 集成测试（需要真实 Postgres）
pnpm build              # 类型检查 + Web 构建
```

## 文档

- [计划](./docs/plan.md)
- [文档索引](./docs/README.md)
