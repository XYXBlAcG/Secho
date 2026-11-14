# ChatBot

以关系为中心的角色系统：属性可塑、关系可长、Telegram 随时在场、多角色舞台、角色可切换到工作 Agent。计划与架构决策的唯一来源是 [docs/plan.md](./docs/plan.md)。

当前进度：M0 地基已交付（2026-11-14），包含 monorepo、Postgres/Drizzle 迁移、Better Auth 登录、内核驱动的流式单角色聊天与重新生成、Prompt 快照、worker、CI 与 Compose。下一步 M1 人格核心。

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
