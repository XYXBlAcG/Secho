# 开发环境

仓库结构、脚本与变量的唯一来源：[README](../README.md)、[package.json](../package.json)、[.env.example](../.env.example)、[plan.md](./plan.md)（3.2/3.3/3.12）。

## 前置

- Node.js >= 24（见 [package.json](../package.json) 的 `engines`）
- pnpm 11：未安装时执行 `npm install -g pnpm@11.28.5`（或 `corepack enable pnpm`）；版本以 [package.json](../package.json) 的 `packageManager` 为准
- PostgreSQL 17 + pgvector

macOS（Homebrew）：

```bash
brew install postgresql@17 pgvector
brew services start postgresql@17
export PATH="$(brew --prefix postgresql@17)/bin:$PATH"
```

其他系统用 Docker：

```bash
docker run -d --name secho-db -p 5432:5432 \
  -e POSTGRES_USER=secho -e POSTGRES_PASSWORD=secho -e POSTGRES_DB=secho \
  pgvector/pgvector:pg17
```

## 首次建库

macOS 本地：

```bash
psql postgres -c "CREATE ROLE secho LOGIN PASSWORD 'secho'"
createdb -O secho secho
createdb -O secho secho_test
psql -d secho -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;"
psql -d secho_test -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;"
```

扩展需由超级用户预先创建；迁移中的 `CREATE EXTENSION IF NOT EXISTS` 在已存在时为无操作，因此非超级用户的 `secho` 角色可以正常执行迁移。

Docker：

```bash
docker exec secho-db createdb -U secho secho_test
```

扩展也在迁移中声明，见 [packages/db/drizzle](../packages/db/drizzle)。

### 开发库迁移历史修复（0016 记录缺失）

若开发库已存在迁移 0016 创建的三张表与 `messages.proactive_trigger_id`，但 `drizzle.__drizzle_migrations` 中缺少 0016 记录（例如曾手工应用过 0016 的 SQL），`pnpm db:migrate` 会重放 0016 并因 `relation already exists` 失败。先核对：迁移记录数应等于 [迁移文件数](../packages/db/drizzle)，少于它且 `proactive_*` 表已存在即命中。

保留数据的修复步骤（人工执行，先备份）：

1. `pg_dump "$DATABASE_URL" > backup-$(date +%Y%m%d%H%M%S).sql`
2. 清空 0016 创建的三张表并移除消息列：
   ```sql
   truncate proactive_feedback, proactive_triggers, proactive_preferences;
   alter table messages drop column proactive_trigger_id;
   ```
3. `pnpm db:migrate` 重新应用 0016 并补写迁移记录。
4. 校验：迁移记录数等于迁移文件数，`\dt proactive_*` 三表存在。

代价：主动偏好、触发审计与反馈被清空（历史消息保留，但 `proactive_trigger_id` 标记被移除）。不能接受时改为重建开发库（drop/create 后 `pnpm db:migrate`），代价是开发数据全部丢失。

## 配置与启动

```bash
pnpm install
cp .env.example .env.local
openssl rand -base64 32
pnpm db:migrate
pnpm dev
```

- `.env.local` 中填入 `BETTER_AUTH_SECRET`（上一条命令的输出）与 `DATABASE_URL`；完整变量清单见 [.env.example](../.env.example)。
- 加载顺序（`.env.local` 优先于 `.env`）与启动期校验规则见 [packages/config/src/index.ts](../packages/config/src/index.ts)。
- 端口：server 3000（`/health`、`/ready`）、web 5173（dev proxy 到 3000）、worker 无端口。入口见 [apps/server/src/main.ts](../apps/server/src/main.ts)、[apps/web](../apps/web)、[apps/worker/src/main.ts](../apps/worker/src/main.ts)。

## 实例管理员与权限

- 实例管理员由数据库 `users.role = 'admin'` 判定（字段见 [auth schema](../packages/db/src/schema/auth.ts)，注册接口不允许自填）。服务端授权以数据库为准，检查入口是 [session.ts](../apps/server/src/session.ts) 的 `requireAdmin`，非管理员返回 403 `{ code: "forbidden", message: "需要管理员权限" }`。
- 启动引导：`ADMIN_EMAILS`（逗号分隔、可留空、不区分大小写）在 server 启动时把已存在账号提升为 admin，幂等；实现见 [instance-admin.ts](../apps/server/src/instance-admin.ts)。启动后才注册的账号用 `pnpm admin:grant <email>`（[scripts/admin-grant.ts](../scripts/admin-grant.ts)）授权，脚本只回显邮箱与角色。
- 权限边界：全站单例 Telegram Bot Token 的查看/保存/清除仅管理员（[routes/telegram.ts](../apps/server/src/routes/telegram.ts)）；所有用户仍可生成绑定码、查看和解绑自己的 Telegram 链接。单用户自托管时把自己邮箱放进 `ADMIN_EMAILS` 或执行一次 `admin:grant`。

## 测试与质量门禁

```bash
pnpm test               # 单元测试
pnpm test:integration   # 集成测试，需先建好 secho_test 库
pnpm lint
pnpm typecheck
pnpm build
```

集成测试必须显式设置 `TEST_DATABASE_URL`，不会回退 `DATABASE_URL`：连接串协议必须是 `postgres`/`postgresql`、库名以 `_test` 结尾，且不能与 `DATABASE_URL` 指向同一个库（host + port + 库名相同即拒绝）。校验先于迁移与清库执行，缺少或混用连接时直接失败且不连接数据库；规则唯一来源为 [test/database-safety.ts](../test/database-safety.ts)，入口是 [test/global-setup.ts](../test/global-setup.ts) 与各 `*.integration.test.ts`。测试库会被清空，必须独立于开发库。CI 步骤见 [.github/workflows/quality.yml](../.github/workflows/quality.yml)；仓库 <https://github.com/XYXBlAcG/Secho>（private）的 Actions 已跑通同一套门禁。

- `scripts/eval-memory-persona.ts` 写入的临时数据同样只允许测试库，复用上述 guard。
- `scripts/e2e-real-signals.ts` 是真实端到端验收（启动 server、真实模型），沿用开发库 `DATABASE_URL`、不清库，不受 `_test` 约束。
- `scripts/eval-chat-naturalness.ts` 是真实模型评测（不启动 HTTP 服务），复制开发库中 `admin@example.com` 的 Provider 配置到临时用户、结束后删除；沿用开发库 `DATABASE_URL`，不受 `_test` 约束。

## Docker Compose

```bash
cp .env.example .env
docker compose build
docker compose run --rm server node packages/db/src/migrate.ts
docker compose up -d
```

浏览器访问 <http://localhost:3000>：server 同时托管 web 构建产物（`WEB_DIST_DIR=/app/apps/web/dist`）。服务编排见 [docker-compose.yml](../docker-compose.yml)，镜像定义见 [Dockerfile](../Dockerfile)，多阶段构建 web，运行阶段用系统 Node 直接执行 TypeScript 源码。

镜像安装层的输入必须覆盖 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`vendor/` 与全部 workspace 清单，之后才 `COPY . .` 并构建 web（[Dockerfile](../Dockerfile)）。新增 `apps/*`、`packages/*` workspace、`file:` 本地依赖或 `.npmrc` 时，同步登记到安装层 COPY 清单，否则构建在 `pnpm install` 阶段失败；[.dockerignore](../.dockerignore) 只排除构建无关目录，不得排除 `vendor/`。CI 的 `docker` job 在每次 PR 与 push 到 main 时构建镜像，并在容器内加载 server 应用依赖图做冒烟（不连接数据库），见 [quality.yml](../.github/workflows/quality.yml)。

- Compose 会强制容器内 `DATABASE_URL` 为 `postgres://secho:secho@db:5432/secho`；`.env` 中的 `DATABASE_URL` 只对宿主机进程（`pnpm dev`、`pnpm db:migrate`）生效。
- `env_file: .env` 要求 `.env` 已存在，先复制再执行 Compose。
- 数据库未映射到宿主机端口；需要 psql 时用 `docker compose exec db psql -U secho -d secho`。

## 模型 Provider

**推荐在 Web 设置页（/settings）配置**：每个用户可保存多份 Provider 配置（OpenAI 兼容 / OpenCode Go / Ollama / fake）并切换激活项；未配置时回退到服务端环境变量默认值。契约与校验唯一来源：[llm-provider-configs.ts](../packages/contracts/src/llm-provider-configs.ts)、[llm-provider-config-service.ts](../packages/core/src/llm-provider-config-service.ts)；存储为 `llm_provider_configs`（迁移 0017；`(user_id, name)` 唯一、`(user_id, is_active)` 索引，同一用户至多一份激活配置）。

- 多份保存与切换：`GET/POST /api/settings/llm/providers`、`PATCH/DELETE /api/settings/llm/providers/:id`、`POST /api/settings/llm/providers/:id/activate`、`POST /api/settings/llm/providers/:id/test`；名称冲突返回 400 `conflict`，配置不存在或属于他人返回 404 `not_found`。
- 激活语义：首份配置自动激活；切换激活项在单事务内把同用户其它配置置为非激活；删除激活配置后自动激活最近更新的一份，删除最后一份则回退服务端环境默认值。实现见 [llm-provider-config-service.ts](../packages/core/src/llm-provider-config-service.ts) 与 [llm-provider-config-repository.ts](../packages/db/src/llm-provider-config-repository.ts)。
- 旧单配置 API 兼容：`GET/PUT/DELETE /api/settings/llm`、`POST /api/settings/llm/test` 仍可用，映射到当前激活配置（PUT 覆盖激活配置，没有配置时创建「默认配置」；DELETE 删除该用户全部配置；test 不落库）。迁移 0017 把旧表 `llm_provider_settings` 的每行复制为「默认配置」并激活；旧表保留但新逻辑不再写入，Web 设置页迁移到多配置 API 后即可移除该兼容层。
- 运行时解析：server/worker/脚本经 [llm-provider-config-adapter.ts](../packages/core/src/llm-provider-config-adapter.ts) 把激活配置适配为原 `LlmProviderSettingsRepository`，[llm-settings-service.ts](../packages/core/src/llm-settings-service.ts) 的 `resolve` 与 worker 的抽取/摘要/主动生成自动使用当前激活配置。
- 密钥：API Key 用 AES-256-GCM 加密存库（[crypto.ts](../packages/core/src/crypto.ts)），接口只返回 `hasApiKey` 与末 4 位提示，明文永不离开服务端；创建/更新不接受空字符串，更新时显式 `null` 清除（需要 Key 的 Provider 会拒绝清除）。
- 校验：`openai-compatible`/`opencode-go` 必须填 Base URL 与 API Key；`ollama` Base URL 可省略（默认 `http://127.0.0.1:11434/v1`，允许回环地址）；`fake` 无凭据。
- Base URL SSRF 边界（保存、连接测试、每次解析都重新校验，历史数据同样受约束；规则唯一实现在 [llm-base-url.ts](../packages/core/src/llm-base-url.ts)）：只允许 http/https，远程必须 HTTPS；主机名会做 DNS 解析，命中私网、回环、link-local、ULA、多播、`0.0.0.0` 等地址默认拒绝；Provider 请求禁止跟随重定向（[provider.ts](../packages/llm/src/provider.ts)）。
- `LLM_ALLOW_PRIVATE_BASE_URLS=true` 只用于受信的单用户部署：放开全部私网目标（远程仍要求 HTTPS）。开启后等于把服务端网络访问能力交给用户，多用户或公开注册实例不要开启；普通用户默认不可用，见 [.env.example](../.env.example)。
- 加密密钥：生产建议在 `.env.local` 显式配置 `APP_ENCRYPTION_KEY`（`openssl rand -base64 32`）；未配置时从 `BETTER_AUTH_SECRET` 派生并在启动日志告警。更换该密钥会导致已保存的 Key 无法解密，需要重新保存。
- 服务端默认值（可选）：`LLM_PROVIDER`、`LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，未配置 Provider 的用户会使用它；变量与校验规则见 [.env.example](../.env.example) 与 [packages/config](../packages/config)。相关决策见 [ADR 0006](./adr/0006-model-credentials.md)。

## 会话生成锁（跨端一致）

- Web 与 Telegram 共用 `ChatService` 用例级会话锁（DB 表 `conversation_turns`，TTL 120s），同一会同一时刻只能有一个回合生成；并发请求返回 `conversation_busy`（SSE error 事件 / REST 409）。
- 锁在正常完成、异常、取消、客户端断开时释放；HTTP 路由不再维护进程内互斥。实现见 [chat-service.ts](../packages/core/src/chat-service.ts) 与 [conversation-turn-lock.ts](../packages/db/src/conversation-turn-lock.ts)。

## 敏感信息（密钥/Token）约定

- LLM API Key、OpenCode Go Key、Telegram BotFather Token 等敏感凭据一律由**用户本人在 Web 设置页填写/更换/清除**，服务端加密存储（AES-256-GCM，仅回显末四位）。
- 不在对话、文档、日志、URL、代码提交中出现明文凭据；迁移/测试/种子数据不得包含真实 Key。
- Telegram Token 保存后服务端自动启用 long polling；`TELEGRAM_POLLING_ENABLED=false` 可关闭。

## Telegram（M3）

> 从零配置到能聊天的分步指南见 [docs/guides/telegram-setup.md](./guides/telegram-setup.md)。

- 网络受限时的代理：`TELEGRAM_PROXY_URL=http://127.0.0.1:7890`（http/https 代理；未设置时回退 `HTTPS_PROXY`/`HTTP_PROXY`；环境变量修改后需重启）。

- Bot Token 是全站单例配置，仅实例管理员可查看/保存/清除（权限见「[实例管理员与权限](#实例管理员与权限)」）；普通用户只管理自己的绑定。管理员从 BotFather 复制后填入 Web 设置页（`/settings`），不要通过对话、日志或代码传递明文。服务端用 AES-256-GCM 加密存入 `telegram_bot_settings`（单例），接口只返回末 4 位提示，明文不会出现在响应与日志中。实现见 [telegram.ts](../apps/server/src/routes/telegram.ts)、[telegram-settings-service.ts](../packages/core/src/telegram-settings-service.ts)。
- 绑定流程：BotFather 创建 Bot → 复制 Token → Web 设置页保存 → 生成 6 位绑定码（10 分钟有效，未过期未使用的码会复用）→ 在 Telegram 对 Bot 发送 `/start <绑定码>` → Web 查看/解绑。
- 保存 Token 后 server 启动时自动启用 long polling（`TELEGRAM_POLLING_ENABLED=false` 可关闭），无需 Webhook 与公网入口；Token 未配置时网关每 5 秒轮询一次配置，不建立 Bot 客户端。实现见 [telegram-gateway.ts](../apps/server/src/telegram-gateway.ts)。
- Bot 命令：`/start <绑定码>` 绑定、`/help` 查看命令、`/unbind` 解绑、`/characters` 角色列表（标注当前会话角色）、`/chat` 最近会话列表（`/chat <序号>` 切换）、`/new <序号>` 和指定角色开始新对话、`/who` 当前聊天角色；未知命令提示 `/help`。命中角色/会话序号时，序号对应 `/characters` 或 `/chat` 列表的展示顺序。私聊文字消息优先进入 `/chat`、`/new` 选中的活跃会话（`telegram_links.active_conversation_id`，见 [TelegramLinkService](../packages/core/src/telegram-link-service.ts)），该会话不属于当前用户或已不存在时自动清空并回退到最近会话；没有活跃会话时同样回退到最近会话。回复先按表达协议分段与净化，再统一走外发 Outbox（见下一条）。路由逻辑见 [telegram-gateway.ts](../apps/server/src/telegram-gateway.ts) 的 `dispatchMessage`。网关只在 [main.ts](../apps/server/src/main.ts) 启动，`buildApp` 不启动轮询。
- 多段连发与净化：聊天回复经 `splitChatReply(reply, { allowMultiple: true })` 处理——按 `<secho:split>` 分段、移除括号动作与 `<secho:*>` 标记、丢弃空段，空回复不发送；各段依次写入 Outbox，第 i 条的时间戳与可发送时间偏移 `i × segmentDelayMs`（构造选项，默认 400ms；定时器到点触发 drain、`nextAttemptAt` 决定实际可发时间，不阻塞轮询与聊天队列），单段超过 4096 字符仍在段内分片，发送顺序与失败重试沿用 Outbox。分段上限 8 段，超出部分以空行并入最后一段、不额外提示。`<secho:sticker:…>` 贴纸意图的投递见下一条。协议实现见 [chat-native.ts](../packages/contracts/src/chat-native.ts)，投递实现见 [telegram-gateway.ts](../apps/server/src/telegram-gateway.ts) 的 `sendSegments`。
- 贴纸与 typing：回复中的 `<secho:sticker:意图>`（白名单见 [chat-native.ts](../packages/contracts/src/chat-native.ts)）在文本段写入 Outbox 后由贴纸目录解析为 Telegram `file_id`。贴纸包按「角色优先、全局兜底」路由：会话角色 `currentVersion.profile.stickerPacks`（≤3，见 [characters.ts](../packages/contracts/src/characters.ts)）按序在前，非空的 `TELEGRAM_STICKER_PACK`（BotFather 贴纸集短名，见 [.env.example](../.env.example)）追加在后并去重；角色无 profile、无贴纸包或读取失败（只告警）时只用全局包。每包首次使用时调用 `getStickerSet` 拉取并按 emoji 建立映射（同 emoji 取第一个 sticker）后按包名缓存（同名包可跨角色/全局复用），拉取失败只告警、同轮继续尝试后续包并在下次回复重试；每轮最多取前 2 个意图发送、相同 `file_id` 去重，贴纸按 `(文本条数 + 序号) × segmentDelayMs` 排在文本段之后；无可用贴纸包、未知意图或映射缺失只记 debug 并跳过，不影响文本发送。每条文本外发前 best-effort 发送 `sendChatAction(typing)`（失败只记 debug 后继续发送），贴纸不发送 typing。实现见 [telegram-sticker-catalog.ts](../apps/server/src/telegram-sticker-catalog.ts)、[telegram-gateway.ts](../apps/server/src/telegram-gateway.ts) 的 `resolveStickerPacks` / `sendSegments` / `sendOutbound`。
- 入站可靠性：每条 update 先按 `update_id` 写入 `telegram_update_receipts` 去重（群聊、bot、空文本等不可处理 update 同样登记），重复投递只记 debug；该批 update 处理完再把下一 offset 持久化到 `telegram_gateway_state`，启动时从该表恢复，崩溃后未持久化的批次会重投并由回执拦下。实现见 [telegram-gateway.ts](../apps/server/src/telegram-gateway.ts) 的 `run` / `processUpdate`。
- 外发 Outbox：命令与聊天回复统一分片写入 `telegram_outbound_messages` 后立即 drain；发送失败按类型退避（429 尊重 `retry_after`，401/403 固定等待，其他与网络错误指数退避），每轮限量防饥饿，失败原因截断且不含 Token，发送成功标记 `sent`。表与仓储见 [packages/db/src/schema/telegram.ts](../packages/db/src/schema/telegram.ts)、[telegram-gateway-repository.ts](../packages/db/src/telegram-gateway-repository.ts)。
- 每 chat 串行：同一 chat 的消息按到达顺序排队执行，处理间隔不足最小间隔时等待而不是丢弃，不同 chat 互不阻塞；积压超过上限时只发送一次「消息有点多，我慢慢来，你先等我一下」提示（同一积压窗口不重复）。`stop()` 先取消 in-flight getUpdates，再有限等待每 chat 队列处理完当前消息（超时才中断生成）；stop 期间新回复只写入 Outbox 不再发送，重启后由下一轮 drain 补发。
- 多实例部署：网关是单实例组件（long polling offset、入站回执与每 chat 队列都是单租约语义），同一 Bot 只允许一个 server 实例启用 `TELEGRAM_POLLING_ENABLED`；多实例部署前需要增加网关级 advisory lock（尚未实现，见 [plan.md](./plan.md) 4.6）。
- 当前范围：单 Bot 服务所有用户（「角色独立 Bot」为可选能力，决策见 [plan.md](./plan.md) 2.7.1）；未做 Webhook、多 Bot、限流令牌桶与审计，见 [plan.md](./plan.md) 4.6。
- Bot API 客户端：[packages/telegram/src/client.ts](../packages/telegram/src/client.ts)（纯 TypeScript + fetch，可注入 fetch；映射 `ok:false`、HTTP 错误与 429 `retry_after`；错误信息不含 Token；`getUpdates` 的等待预算叠加 `timeoutSeconds`；包含 `getStickerSet` / `sendSticker` / `sendChatAction`）。

## 主动消息偏好（M3 地基）

主动消息策略与数据已就绪，worker 定时生成/投递与 Web 设置 UI 待后续批次；设计、策略公式与投递接入点见 [主动对话引擎计划](./plans/2026-11-16-proactive-companion.md)。

| 方法 | 路径                                            | 说明                                                                                                                            |
| ---- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| GET  | `/api/characters/:id/proactive-preferences`     | 读取偏好；无记录返回默认值（enabled=true、frequency=normal、静默 23:00–08:00、UTC）                                             |
| PUT  | `/api/characters/:id/proactive-preferences`     | 部分更新：`enabled`、`frequency`(low/normal/high)、`quietStart`/`quietEnd`(HH:mm)、`timezone`(IANA)、`pausedUntil`(ISO 或 null) |
| GET  | `/api/characters/:id/proactive-triggers?limit=` | 触发审计，创建时间倒序，limit 1–100（默认 20）                                                                                  |
| POST | `/api/messages/:id/proactive-feedback`          | 反馈 `{ rating: like\|dislike, note? }`；仅限本人主动消息，重复反馈 400                                                         |

- 契约唯一来源：[proactive.ts](../packages/contracts/src/proactive.ts)；数据库：[迁移 0016](../packages/db/drizzle/0016_open_dark_beast.sql) 与 [schema](../packages/db/src/schema/proactive.ts)。
- 主动消息在 `messages.proactive_trigger_id` 标记，消息 DTO 返回 `proactiveTriggerId`（非主动为 null），客户端据此展示反馈入口。
- 频率与最小间隔：low 1 条/24h、normal 2 条/12h、high 3 条/6h；静默时段与暂停只抑制发送，关闭后不再产生新触发。策略实现为纯函数（[proactive-policy.ts](../packages/core/src/proactive-policy.ts)），由 worker 传入时间、消息、记忆与关系上下文后决策。

## 角色卡支持格式

支持 JSON（CCv2 / CCv3）与 PNG（`chara` / `ccv3` 文本块，tEXt / zTXt / iTXt，块内容为 base64 编码的 JSON，也兼容未编码 JSON）导入，导出 CCv2 / CCv3 JSON；入口在 Web 角色页。解析、字段映射与导出骨架的唯一实现见 [character-card.ts](../packages/core/src/character-card.ts)。

| 角色卡字段                                                           | 落库位置                                                                                              |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `name`、`nickname`                                                   | `characters.name`、`characters.nickname`                                                              |
| `description`、`personality`、`scenario`、`first_mes`、`mes_example` | `character_versions.core` 对应字段                                                                    |
| `tags`                                                               | 仅参与导入时的属性权重建议，不单独落库                                                                |
| `extensions.secho.profile`（兼容 `secho.profile`）                   | `character_versions.profile`（深度资料，随版本快照继承）                                              |
| `character_book`                                                     | `lore_entries`（keys / secondary_keys / constant / selective / insertion_order / position / enabled） |
| 其余字段（`extensions`、`assets` 等）                                | `character_versions.source_card` 原样保留                                                             |

导入流程：`POST /api/characters/import` 解析并创建角色（不套用建议权重）→ 响应返回属性权重建议 `suggestedAttributeWeights` 与 `attributePlan` → Web 展示 → Studio 确认后保存为新版本。世界书按最近对话关键词匹配后注入 Prompt；正则关键词与 V3 decorator 忽略并给出警告，见 [lorebook.ts](../packages/core/src/lorebook.ts)。

示例模板：`GET /api/character-cards/template?v=2|3`（需登录）返回可下载的 JSON 附件，字段与导出格式一致、数组为空，填写后可从 Web 角色页导入。

### 深度角色资料（secho.profile）

结构与上限的唯一来源是 [characterProfileSchema](../packages/contracts/src/characters.ts)：`longDescription` ≤20000、`speechStyle` ≤4000、`relationships` ≤4000、`worldSetting` ≤6000、`greetingVariants` ≤5×2000、`quirks` 每条 ≤200、`exampleDialogues` ≤10 组（user ≤2000 / assistant ≤4000）、`stickerPacks` ≤3 个且每个 ≤120；所有字符串合计 ≤30000，超限时创建/更新接口返回 400，导入时忽略该扩展并写入 warning。

- 存储：`character_versions.profile`（jsonb，迁移 0015），属于版本快照——新建版本默认继承当前版本 profile，显式传 `profile` 覆盖、传 `null` 清空；旧版本与未导入 profile 的角色为 `null`。
- 导入导出：导入从 `data.extensions.secho.profile`（也兼容 `data.secho.profile`）读取；导出 V2/V3 时写回 `data.extensions.secho.profile`（无 profile 不写，`extensions` 其他键、`character_book` 等原有字段保持），空资料归一化为 `null`。
- Prompt：composer 注入 `character_profile` 段（模板 chat-v7，priority 72，低于 `adaptive_state`(75)、高于 `memories`(65)/`lore`(55)；maxTokens 2000、minTokens 60、trim `drop`），内容顺序为长描述 → 语言风格 → 关系 → 世界观 → 小习惯；`greetingVariants` 与 `exampleDialogues` 本期不进 Prompt，避免与示例对话重复。实现见 [composer.ts](../packages/llm/src/composer.ts)。
- 精简示例（完整结构以 schema 为准）：

```json
{
  "spec": "chara_card_v3",
  "spec_version": "3.0",
  "data": {
    "name": "示例角色",
    "description": "一句话简介即可开聊。",
    "extensions": {
      "secho": {
        "profile": {
          "speechStyle": "句尾常带「诶」，称呼对方为「你」。",
          "relationships": "与主角是同桌，认识三年。",
          "worldSetting": "海边小城的普通高中。",
          "quirks": ["紧张时会转笔"],
          "greetingVariants": ["你来啦。"]
        }
      }
    }
  }
}
```

## 属性内容维护

属性目录是内容数据，位于 [packages/attributes/src/seed](../packages/attributes/src/seed)（`anime-game.ts` 外观/关系/能力/背景，`general.ts` 性格/语言/习惯），字段与校验以 [packages/contracts/src/attributes.ts](../packages/contracts/src/attributes.ts) 为准，聚合与启动期校验见 [packages/attributes/src/curated.ts](../packages/attributes/src/curated.ts)。

新增/修改属性后运行：

```bash
pnpm --filter @secho/attributes typecheck
pnpm test -- --project unit packages/attributes
```

`curated.test.ts` 会校验 id 唯一、冲突/协同引用存在、hard 冲突双向、五档文案格式；server 启动时也会校验目录，失败即启动失败。属性数量与分类只要求覆盖完整分类、总数不低于 70（后续扩充 300-500 时不需要改测试）。

## 共享内核依赖

`companion-core` 以 vendored tarball 形式放在 [vendor](../vendor/README.md)，安装期不构建；本地与 CI 用 `pnpm verify:vendor` 校验完整性（[ADR 0004](./adr/0004-vendored-companion-core.md)）。升级流程见 [vendor/README.md](../vendor/README.md)。

### OpenCode Go（可选 Provider）

- 在 Web 设置页新增一份 Provider 配置并选择「OpenCode Go」，Base URL 填 `https://opencode.ai/inference/go/openai/v1`，模型填 `deepseek-v4.1-flash`（或 OpenCode Console 中可用的裸模型 id），API Key 用 OpenCode Console 创建的 `oc_sk_...`，由你本人在设置页粘贴保存（服务端加密存储，不回显明文）。
- 网关要求每个请求带 `x-opencode-session` 头：Secho 按会话（聊天/记忆抽取）自动生成稳定 session id；无需手动填写。
- 项目只做 OpenAI 兼容 Provider 接入，不把 Go 当 agent runtime；agent 能力走独立 AgentRuntime（计划 M5）。
- 模型目录与额度以 OpenCode Console 为准；Go 定位 coding agents，角色扮演流量请自行评估风控与额度。

## 记忆（M2）

- 记忆由 worker 异步抽取：助手消息写 Outbox，worker 每分钟分发并抽取（每会话 ≥6 条新消息触发一次），抽取成功后推进会话游标。**需要同时运行 worker**（`pnpm dev` 已包含）。实现见 [packages/memory](../packages/memory) 与 [ADR 0007](./adr/0007-memory-pipeline.md)。
- Web 入口：角色页/Studio 的「记忆」→ `/memory/:characterId`，可查看、编辑内容与重要性、删除；删除后不再进入 Prompt。
- 检索默认关键词（中文 2-gram）+ 重要性 + 时间衰减 + 关系亲和；配置 `EMBEDDING_BASE_URL/API_KEY/MODEL`（OpenAI 兼容 embeddings，维度固定 1536）后启用向量混合检索。
- 聊天详情抽屉可查看每条回复实际使用的记忆（PromptSnapshot.memoryIds）。
- 敏感（sensitive/secret）记忆不会被自动注入；边界（boundary）记忆会以「必须遵守」分组注入。

## 内置预设角色

- 角色页「内置角色」可一键实例化预设；预设内容在 `apps/server/src/presets/`（当前：八奈见杏菜，默认称呼「温水」；深层 profile 含语言风格、人物关系、世界观、小习惯、开场白与示例对话）。
- 预设人设更新后，用 `PRESET_REFRESH_EMAIL=you@example.com pnpm preset:refresh` 刷新该用户已实例化的预设角色（更新当前版本 core/profile/权重并覆盖默认称呼；已有会话仍按原绑定版本，需新建会话生效）；不指定邮箱则刷新全部用户。

## Web 入口速览

- 角色页：角色卡（继续聊天/新对话）、「对话」历史、内置角色（八奈见杏菜一键添加）、导入格式说明与示例模板下载。
- `/conversations`：全部对话按最近活动倒序，可切换/新建。
- 页头主题按钮：跟随系统 / 浅色 / 深色（localStorage 记忆）。
- `/studio/:characterId` 人设工坊；`/memory/:characterId` 记忆与每周审阅；`/persona/:characterId` 关系与人格时间线；`/settings` 模型与密钥。

## 关系与人格（M2-B）

- Web 入口：角色页/Studio 的「关系」→ `/persona/:characterId`：查看关系阶段、四项指标与关系意图，查看人格变更时间线并逐条或整体回滚到基础人格。
- 关系指标每轮互动 +熟悉度并尝试升级阶段；人格证据与偏移由 worker 在记忆抽取时一并产生（m2-v2），偏移上限 ±25、locked 属性不漂移、硬冲突会被拒绝，变更全部追加式可回滚；每日 03:00 UTC 自动向基础人格缓慢回落。
- 实现见 [relationship-service.ts](../packages/core/src/relationship-service.ts)、[persona-evolution-service.ts](../packages/core/src/persona-evolution-service.ts)。

## 主动消息 worker（M3）

- 调度：worker 注册 pg-boss 队列 `proactive.tick`，`*/5 * * * *`（UTC）执行一次 `runProactiveTick`；每 tick 扫描最近活跃的 200 个 (用户, 角色) 组合、最多处理 20 对，单对异常不阻塞其他对。实现见 [proactive-tick.ts](../apps/worker/src/proactive-tick.ts)，接线见 [apps/worker/src/main.ts](../apps/worker/src/main.ts)。
- 候选与评分：纯策略唯一来源 [proactive-policy.ts](../packages/core/src/proactive-policy.ts)；输入为会话活跃分支最后用户/助手消息、episode/promise 记忆（`memory.updatedAt` 近似来源时间）、关系状态、`proactive_triggers` 的 24h 已发计数与上次发送时间。`relationshipFit` 与未回复惩罚、0.5 阈值、静默/暂停/日上限/最小间隔均按策略执行。
- 生成：[ProactiveMessageService](../packages/core/src/proactive-message-service.ts) 无用户消息、复用与 ChatService 相同的人格/记忆/关系/称呼/世界书上下文；固定 temperature 0.95、maxOutputTokens 200，`splitChatReply(allowMultiple:false)` 净化后写入会话 assistant 消息（`promptSnapshotId=null`、`proactiveTriggerId=触发记录`）并推进 active leaf。
- 投递：消息始终落 Web 会话；用户存在 active Telegram 绑定时额外经 `splitChatReply(allowMultiple:true)` 分段写入 Telegram 外发 Outbox（每段间隔 400ms，由网关外发队列发送）；无绑定则只出现在 Web。
- 审计与关闭：接受写 `pending`，成功后 `sent`（关联 `message_id`/`sent_at`），生成或投递失败 `failed`；策略拒绝写 `skipped`（`reason` 即可读原因，同 kind 6 小时内不重复写）。关闭/暂停/静默/频率上限都进入 skipped 审计，关闭不删除历史审计与反馈。
- 反馈降频：每 tick 读取近 14 天该用户×角色的反馈（`ProactiveFeedbackRepository.listRecentRatings`，join `proactive_triggers` 取 kind、按 `created_at` 倒序、上限 100 条），按 kind 累计 dislike 数传入 [selectCandidate](../packages/core/src/proactive-policy.ts)；每个 dislike 减 0.15，最多按 3 次计（-0.45），在基础评分与未回复惩罚之后、clamp 0..1 之前扣减。接受时 reason 追加「偏好调整」说明；若该减分使原本达标的候选跌破 0.5 阈值，拒绝 reason 为「近期同类主动消息反馈不佳，已降频」。阈值、频率、静默与暂停规则不变。
- 模型：worker 复用服务端默认 LLM 配置与用户 Web 设置里保存的 Provider；server 与 worker 需相同的 `APP_ENCRYPTION_KEY`（或 `BETTER_AUTH_SECRET`）才能解密用户密钥。
- 测试：策略与生成单测，[tick 单测](../apps/worker/src/proactive-tick.test.ts) 覆盖关闭/暂停/静默、频率上限与最小间隔、接受、生成失败、单对异常、Telegram Outbox 分段与跳过审计去重、反馈降频与 14 天窗口；真实 E2E 与 7 天策略仿真见下。

## 评测（人设盲测）

```bash
pnpm eval:persona
```

- 使用 **Web 设置页里已保存的 Provider**（真实模型）运行三组属性权重 × 5 场景的盲测，由同一模型的独立调用做匿名分类；结果写入 [docs/eval](./eval)，准确率 <80% 时退出码为 1。
- 默认取第一个配置了 Provider 的用户；可用 `EVAL_USER_EMAIL=you@example.com` 指定。
- 该脚本会产生少量真实模型调用费用；未配置 Provider 或仍是 fake provider 时会直接退出并提示。
- 实现见 [scripts/eval-persona-blind-test.ts](../scripts/eval-persona-blind-test.ts)。

## 评测（聊天原生化真人感）

```bash
pnpm eval:naturalness
```

- 复用 `admin@example.com` 在 Web 设置页保存的 Provider：脚本创建临时用户并复制该 Provider 配置行，直接 `createAppContext` + `ChatService.send`（不经过 HTTP）为 Web / Telegram 分别生成 6 个场景的回复，再由同一 Provider 的独立评审调用给自然度与 OOC 打分；程序化统计展示文本括号动作、Telegram 分段分布、贴纸意图与 emoji。
- 约 12 次生成 + 2 次评审调用，会产生少量真实模型费用；要求 `DATABASE_URL` 可连接且 admin 已配置非 fake Provider，运行结束后临时用户级联删除。
- 平均自然度 <4.0、OOC >1/6、展示文本括号动作率 >0 或 Telegram 平均分段 <1.2 时退出码为 1；报告写入 [docs/eval/2026-11-16-chat-native-eval.md](./eval/2026-11-16-chat-native-eval.md)，复跑覆盖本报告的对应小节。
- 实现见 [scripts/eval-chat-naturalness.ts](../scripts/eval-chat-naturalness.ts)。

## 评测（主动消息真实 E2E）

```bash
pnpm eval:proactive
```

- 直接调用生产 repositories / [ProactiveMessageService](../packages/core/src/proactive-message-service.ts) / [runProactiveTick](../apps/worker/src/proactive-tick.ts)（不启动 server 与 worker）：临时用户 3 天前会话 + 2 天前 episode 记忆命中 `memory_followup`/`reconnect`，断言主动消息落库（`proactive_trigger_id`）、trigger `sent`、内容净化，再覆盖关闭/静默的 skipped 审计与解除静默后的恢复发送。
- 使用 `DATABASE_URL`（开发库）并复制 `admin@example.com` 已保存的非 fake Provider；脚本自建临时用户并在结束时级联删除，候选发现限定临时用户以免触碰开发库历史账号。
- 约 2 次真实模型调用；报告写入 [docs/eval/2026-11-16-proactive-e2e.md](./eval/2026-11-16-proactive-e2e.md)，实现见 [scripts/e2e-proactive.ts](../scripts/e2e-proactive.ts)。

## 评测（主动消息策略 7 天仿真）

```bash
pnpm eval:proactive-policy
```

- 纯确定性仿真：不连接数据库、不调用模型，直接调用 [buildTriggerCandidates / selectCandidate](../packages/core/src/proactive-policy.ts)，从周一 00:00 UTC 起以 15 分钟步长连续模拟 7 天共 672 个 tick；默认偏好 enabled/normal/静默 23:00–08:00/UTC，`relationshipFit=0.76`，用户不回复主动消息。
- 场景与断言：基准 7 天、暂停窗口（周三 00:00–周四 00:00 UTC）、关闭（enabled=false）、greeting dislike=2 反馈对照；断言每天 ≤2 条、相邻发送 ≥12 小时、静默时段 0 条、7 天总发送 >0 且 ≤14、同 tick 不重复、暂停窗口 0、关闭 0、反馈降频生效、所有决策 reason 非空，任一失败退出码 1。
- 报告写入 [docs/eval/2026-11-16-proactive-policy-simulation.md](./eval/2026-11-16-proactive-policy-simulation.md)，实现见 [scripts/eval-proactive-policy.ts](../scripts/eval-proactive-policy.ts)。

## 常见问题

- **pgvector 扩展创建失败**：迁移中的 `CREATE EXTENSION vector` 需要库 owner 或超级用户权限；确认 `pgvector` 已安装且与 PostgreSQL 17 匹配，或改用官方 `pgvector/pgvector:pg17` 镜像。
- **`pnpm: command not found`**：用 `npm install -g pnpm@11.28.5` 安装（Homebrew 的 Node 会把全局 bin 放到 `/opt/homebrew/bin`，确认它在 `PATH` 中）；也可以 `corepack enable pnpm` 后由 `packageManager` 字段自动选择版本。
- **Node 版本过低**：`node -v` 需要 >= 24；用 `brew install node` 或 nvm 升级后重新 `pnpm install`。
- **端口占用**：3000、5173、5432 被占用时，用 `lsof -i :3000` 定位并停止旧进程；PostgreSQL 未启动时迁移会报连接失败。
- **worker 日志**：结构化 JSON 输出到 stdout，级别由 `LOG_LEVEL` 控制，队列 schema 为 `pgboss`。
