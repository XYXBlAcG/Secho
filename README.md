# Secho

以关系为中心的角色系统：属性可塑、关系可长、Telegram 随时在场、多角色舞台、角色可切换到工作 Agent。计划与架构决策的唯一来源是 [docs/plan.md](./docs/plan.md)。

当前进度：M0 地基已交付；M1 人格核心已交付——属性目录/编译器（76 个 curated 属性）、属性工坊 Studio（滑杆/锁/类别预算/试演/版本保存与回滚/版本对比）、自然语言人格编辑、角色卡 CCv2/V3 导入导出、世界书子集、消息树分支切换、角色称呼定制、聊天 Prompt 快照调试、Web 内配置模型 Provider（API Key 加密存储）；真实模型人设盲测 100%（≥80% 目标）。M2 连续性已完成；产品体验批次已交付（会话历史/继续聊天、浅色模式、内置角色八奈见杏菜、角色卡规范与模板、99 属性含细化子属性、AI 调整性格 16 条）。M3 进行中：记忆抽取（Outbox→worker）、混合检索与 Prompt 注入、记忆查看/编辑/删除已交付；关系状态与人格演化、摘要/反思进行中。

## 环境要求

- Node.js >= 24（`brew install node`）
- pnpm 11：**仓库固定 pnpm@11.28.5**。未安装时执行 `npm install -g pnpm@11.28.5`（或 `corepack enable pnpm`）
- PostgreSQL 17 + pgvector（本地开发或 Docker Compose，首次建库见 [docs/dev.md](./docs/dev.md)）

## 本地启动

```bash
# 1. 安装依赖
pnpm install

# 2. 配置环境变量（BETTER_AUTH_SECRET 用 openssl rand -base64 32 生成）
cp .env.example .env.local

# 3. 数据库首次准备后（见 docs/dev.md），迁移并启动
pnpm db:migrate
pnpm dev        # 并行启动 server(3000) / worker / web(5173)，Ctrl+C 停止
```

浏览器打开 <http://localhost:5173> 注册即可聊天；默认 fake 模型可离线体验，接入真实模型在 Web 的「设置」页填写 Provider 与 API Key（加密存储，无需改 .env）。API 健康检查 <http://localhost:3000/health>。

遇到 `pnpm: command not found`、Node 版本或数据库问题，见 [docs/dev.md](./docs/dev.md) 的常见问题。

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
