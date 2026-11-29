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
- `scripts/eval-chat-naturalness.ts` 的阶段、模型限制与调用方式见[双角色语言评测](./eval/character-dialogue/README.md)及[执行入口](../scripts/eval-chat-naturalness.ts)；基线和语言实验只读当前 Provider 配置，服务验证通过 `TEST_DATABASE_URL` 隔离。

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

## 媒体生成（ComfyUI）

P0/P1a 后端：Secho 通过 HTTP 调用局域网里 Windows 上的 ComfyUI 生成角色图片，并保存角色视觉档案与参考图；P1a 起角色可在聊天里显式或经 `generate_image` 工具发图。异步 worker、Web 内联与 Telegram 投递在 P1b/P2。总计划见[角色图片/视频生成](./plans/2026-11-30-generated-media.md)，ComfyUI 安装与局域网放行见[Windows 安装指南](./guides/comfyui-windows.md)。

- 数据：迁移 0029 新增 `media_provider_configs`、`character_visual_profiles`、`character_reference_images`、`media_assets`，字段与索引唯一来源见 [schema/media.ts](../packages/db/src/schema/media.ts)。
- 契约：[contracts/media.ts](../packages/contracts/src/media.ts)。
- 核心服务：[MediaProviderConfigService](../packages/core/src/media-provider-config-service.ts)、[CharacterVisualProfileService](../packages/core/src/character-visual-profile-service.ts)、[MediaGenerationService](../packages/core/src/media-generation-service.ts)。
- ComfyUI 适配器：[comfyui-media.ts](../packages/llm/src/comfyui-media.ts)（`/system_stats` 测试连接；`/prompt` → `/history/{prompt_id}` 每秒轮询 → `/view` 取图；默认超时 120s；fetch 可注入；错误信息不含 Token）。

### 配置步骤

1. Windows 上按[指南](./guides/comfyui-windows.md)启动 ComfyUI 并让 Mac 能访问，例如 `http://192.168.1.50:8188`（`/system_stats` 有返回即连通）。
2. 在 ComfyUI 网页里搭好 `Load Checkpoint → 正/负向 CLIP Text Encode → Empty Latent Image → KSampler → VAE Decode → SaveImage` 工作流；开启 Dev Mode 后 **Save (API Format)** 导出 `workflow_api.json`。
3. 新建媒体 Provider：`POST /api/settings/media/providers`。`baseUrl` 填 `http://<局域网IP>:8188`；`workflow` 粘贴 API 格式 JSON；`mapping` 填节点 id 与 input 名（正向/负向文本、seed、宽、高）；ComfyUI 配了鉴权时填 `apiKey`。
4. `POST /api/settings/media/providers/:id/test` 测试连接，返回 `{ ok, message }`。首份 Provider 自动激活；多份用 `POST /api/settings/media/providers/:id/activate` 切换（同用户仅一份激活）。
5. 配置角色视觉档案：`PUT /api/characters/:id/visual-profile`（`appearancePrompt`、`style`、`negativePrompt`、`seedLock`、角色专用 `providerId`）；`appearancePrompt` 为空时生成用角色当前版本 `core.description`（截 400 字）与 `core.personality`（截 200 字）编译外观 Prompt。
6. 上传参考图（P1 一致性使用）：`POST /api/characters/:id/reference-images`，`Content-Type` 为 `image/jpeg|image/png|image/webp`，body 为图片字节；最多 8 张，服务端统一处理为 PNG、按 sha256 去重；列表/读取/删除见 `GET /api/characters/:id/reference-images`、`GET /api/characters/:id/reference-images/:imageId`、`DELETE /api/characters/:id/reference-images/:imageId`。
7. 生成图片：`POST /api/characters/:id/media-images`，body `{ "scene": "...", "style": "...", "kind": "image" }`（`scene` ≤500、`style` ≤200），返回 `generatedImage`；图片字节走 `GET /api/media/:id`（仅本人可读）。默认 832×1216；seed 取视觉档案 `seedLock`，未设置则随机 32 位。

- 凭据与 LLM Provider 一致：`apiKey` 用 AES-256-GCM 加密存储、接口只回显末四位，更新时不传保持、传 `null` 清除。
- ComfyUI 通常部署在局域网/回环，媒体 Provider 的 Base URL 只校验 http/https 与主机名（不套用 LLM Provider 的私网 SSRF 限制）；服务端请求不跟随重定向。
- 错误映射：未配置/未激活 Provider、未配置工作流、视觉档案绑定的 Provider 不存在为 400 `bad_request`；ComfyUI 请求失败或返回不可处理的图片为 502 `bad_gateway`；跨用户访问为 404。
- 同步生成：生成在请求内联执行，结果落 `media_assets`；聊天内触发见下节 P1a，异步队列、Web 内联与 Telegram 投递见[计划 P1](./plans/2026-11-30-generated-media.md)。

### 聊天内角色发图（P1a）

- 显式触发：`POST /api/conversations/:id/media-images`，body `{ "scene"?: ≤300, "style"?: ≤200 }`。服务端生成图片，用会话绑定角色版本的资料写一句自然配文（≤40 字、不写动作/旁白、不提 AI；失败或为空回退「给你看看。」），在同一事务里插入 `senderType=character` 的 assistant 消息、关联图片并把会话 active leaf 指向它；返回 201 的 `MessageDto`（含 `media`），图片字节仍走 `GET /api/media/:id`。
- 工具触发：模型在正常聊天回合中调用 `generate_image`（参数 `{ "scene": ≤300 字 }`）；用户配置了媒体 Provider 时该工具才出现在工具列表。生成结果关联到本回合 assistant 消息，`ChatService` 在提交消息的同一事务写入 `message_media`，模型随后自然写配文（实现见 [ChatGenerationService](../packages/core/src/chat-generation.ts)、[ChatService](../packages/core/src/chat-service.ts)、[MediaImageTool](../packages/core/src/media-image-tool.ts)、[ChatToolRegistry](../packages/core/src/chat-tools.ts)）。
- 消息契约：`MessageDto.media?: GeneratedImageDto[]`（[messages.ts](../packages/contracts/src/messages.ts)、[media.ts](../packages/contracts/src/media.ts)）；存储 `message_media`（迁移 0030，PK `(message_id, asset_id)`、`position` 保留顺序、消息与图片删除级联），读消息时批量联查，实现唯一来源见 [schema/media.ts](../packages/db/src/schema/media.ts) 与 [repositories.ts](../packages/db/src/repositories.ts)。
- 服务与归属：[MediaMessageService](../packages/core/src/media-message-service.ts) 负责显式生成、配文与消息落库，其 `attachToMessage` 校验消息与图片均属于本人且同一角色后幂等关联；server 接线见 [context.ts](../apps/server/src/context.ts)、[routes/media.ts](../apps/server/src/routes/media.ts)。
- 错误映射：会话不存在或不属于本人 404 `not_found`；未配置媒体 Provider、参数超限 400 `bad_request`；ComfyUI 失败 502 `bad_gateway`。
- 测试：core 单测覆盖显式路径（配文清洗/回退、parent/active leaf/media 关联、归属隔离、生成失败不落消息）、工具路径（工具调用关联到回合消息、无调用不关联）与工具参数校验；db 集成覆盖 `message_media` 顺序/幂等/级联；server 集成用 mock ComfyUI + mock OpenAI 兼容模型覆盖显式接口、工具调用、租户隔离与错误映射。
- 剩余：Web 聊天内联图片与「发张照片」按钮（P1b）、Telegram 照片投递（P2）。

## 连续消息与角色删除

输入接收、回合调度、分支状态及删除的实现入口和验收步骤见[索引](./plans/2026-11-16-conversation-turns-and-voice.md)。Web 接受消息后返回 202，回复查询与接收请求分离；断开页面不会撤销已收到的消息。后台调度随 server 启动。

升级时先停止旧 server，再执行 `pnpm db:migrate` 并启动新版。迁移中的旧外发项处理见 [0022](../packages/db/drizzle/0022_wakeful_sentry.sql)：无法确定来源的旧待发项保留记录并标为失败，不再继续发送；新的角色消息具备会话关联。

角色预设用于新建角色；已有实例和会话继续使用各自绑定的版本。语言编排及通用属性调整对现有会话生效，预设中的示范与资料由所绑定的角色版本决定。真实对话样本及版本比较见[评测说明](./eval/character-dialogue/review.md)。

## 交互评测工作台（WP1）

- 导入旧样本：`pnpm eval:import`（可选 `--dataset=character-dialogue|amiya`、`--email=<账号>`，默认 admin@example.com）。脚本读取 `docs/eval/` 下的归档 JSON，按来源哈希幂等导入，不调用模型；重复执行只补新增题目。
- 数据：`eval_runs`（运行与来源哈希）、`eval_cases`（人物、对话对象、模式、前文、输入批次、评分锚点、固定左右顺序）、`eval_samples`（候选、变体标签与配置、原始/交付台词、内部策略、工具与用量证据）、`eval_ratings`（偏好、四维评分、标签、定位、改写、撤销历史）。迁移 0028。
- 页面：`/eval` 列表与 `/eval/:runId` 盲评；一屏一题，A/B 位置固定隐藏版本与策略，提交后展开变体与策略摘要；支持都可以/都不对/跳过、撤销上一题、断点续评与统计。入口见 [eval-page.tsx](../apps/web/src/pages/eval-page.tsx)。
- 接口与契约：[/api/eval 路由](../apps/server/src/routes/eval.ts)、[contracts/eval.ts](../packages/contracts/src/eval.ts)、[EvalService](../packages/core/src/eval-service.ts)。评分只保存在评测表，不写入聊天记忆、关系或角色版本。

## 固定人格与聊天模式

- 消息公开内容：回合提交时用 [publicReplyText](../packages/contracts/src/chat-native.ts) 归一化（去除分段/贴纸/延迟标记与括号动作），入库与记忆抽取、后续上下文都使用公开文本；模型原始输出保留在 [提示词快照](../packages/contracts/src/prompt.ts) 的 `trace` 中，Telegram 分段与贴纸仍从原始输出派生。
- 固定人格：角色级 `characters.persona_frozen`。开启后 [PersonaEvolutionService](../packages/core/src/persona-evolution-service.ts) 的自动信号与每日衰减直接返回空；当前偏移保留，历史账本不变，显式回滚与手动编辑（新角色版本）仍可用。预设默认见 [presets](../apps/server/src/presets/index.ts)；接口 `PATCH /api/characters/:id/persona-freeze`，入口见 [人格页](../apps/web/src/pages/persona-page.tsx)。
- 聊天模式：会话创建时确定 `mode`（`companion` 沉浸聊天、`work` 角色助手；`stage` 保留未开放）。提示词按模式注入 [composer.ts](../packages/llm/src/composer.ts) 的 `conversation_mode` 段；Web 新建会话选择模式，聊天页可在同角色另一模式间切换（没有会话时自动新建）。
- 记忆模式隔离：`memories.realm`（`companion`/`work`/`shared`，默认跟随来源会话）。检索只取当前模式与 `shared`；用户可在记忆页把现实事实标为共享；`work` 会话抽取不产出人格信号，主动消息只选择沉浸会话。实现见 [retriever.ts](../packages/memory/src/retriever.ts)、[extraction.ts](../packages/memory/src/extraction.ts)。
- 迁移 0025 新增 `characters.persona_frozen`、`memories.realm`，并重建带 realm 的去重唯一索引。

## 贴纸素材与 Web 预览

- 消息公开文本不再保留贴纸标记，发送过的贴纸意图以 `messages.sticker_intents` 保存（迁移 0027，最多 2 个），通过 `MessageDto.stickers` 返回。
- Web 用 `GET /api/conversations/:id/stickers/:intent/preview` 预览同一来源的贴纸：按会话绑定角色版本的 `stickerPacks` 与全局 `TELEGRAM_STICKER_PACK` 解析 emoji，优先使用缩略图文件，服务端缓存 30 分钟；没有 Bot Token、贴纸包或对应 emoji 时返回 404，前端不显示任何占位图（不把 emoji 称为真实贴纸）。
- Telegram 仍发送已配置包的真实贴纸；`getStickerSet` 现在保留静态/动态/视频格式与缩略图，素材解析见 [telegram-sticker-catalog.ts](../apps/server/src/telegram-sticker-catalog.ts)、[sticker-preview-service.ts](../apps/server/src/sticker-preview-service.ts)。

## 对话策略（Dialogue Policy）

- 三种生成方式由 [dialogue-policy.ts](../packages/contracts/src/dialogue-policy.ts) 的 `DialoguePolicyMode` 定义：`direct` 直接生成（默认）、`inline` 单次生成附带隐藏策略摘要、`planned` 独立规划调用后再生成。生产默认 `direct`，实验由评测运行器的依赖注入切换；未验证前不默认增加模型调用。
- 策略摘要字段：`speechActs`（输入可能承担的作用）、`evidenceMessageIds`、`strategyId`（来自角色 `pragmatics.strategies` 的 id）、`register`、`sayIntention`、`factRefs`。协议为公开台词后的 `<secho:policy>…</secho:policy>`，只保存到提示词快照的 `policy` 字段，不进入消息正文；Web 对话快照抽屉可展开查看。
- `planned` 模式由 [DialoguePolicyPlanner](../packages/core/src/dialogue-policy-planner.ts) 生成策略；解析失败直接失败，不用通用话术补齐。规划调用与生成调用共用回合的取消、预算与用量记录（`usage_events` 各记一条，快照 `trace` 含 `policy` 项）。
- 迁移 0026 为 `prompt_snapshots` 增加 `policy`。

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
- 回复投递：聊天回复由 [planChatDelivery](../packages/contracts/src/chat-delivery.ts) 按渠道生成分段与发送时机（Web 单条；Telegram 分段、typing、贴纸），写入 `telegram_outbound_messages` Outbox，由网关按 `queue_sequence` 对同一 chat 串行 drain；成功标记 `sent`，失败按 429/401/403/网络错误退避，达到重试上限或鉴权失败标记 `failed` 并放行后续队首。贴纸目录按「角色包优先、全局包兜底」把意图解析为 `file_id`。实现见 [chat-service.ts](../packages/core/src/chat-service.ts)、[telegram-gateway.ts](../apps/server/src/telegram-gateway.ts)、[telegram-sticker-catalog.ts](../apps/server/src/telegram-sticker-catalog.ts)。
- 入站可靠性：每条可处理 update 先按 `update_id` 写入 `telegram_update_receipts` 去重，批次处理完再持久化下一 offset；崩溃重投由回执拦下。实现见 [telegram-gateway.ts](../apps/server/src/telegram-gateway.ts)。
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

结构与上限的唯一来源是 [characterProfileSchema](../packages/contracts/src/characters.ts)：`longDescription` ≤20000、`speechStyle` ≤4000、`relationships` ≤4000、`worldSetting` ≤6000、`pragmatics`（交往偏好：语域、策略与原创台词、修辞、俚语、修复）、`counterpart`（对话对象资料，仅用于示例编写与测试模拟）、`greetingVariants` ≤5×2000、`quirks` 每条 ≤200、`exampleDialogues` ≤10 组（user ≤2000 / assistant ≤4000）、`stickerPacks` ≤3 个且每个 ≤120；所有字符串合计 ≤30000，超限时创建/更新接口返回 400，导入时忽略该扩展并写入 warning。

- 分工：`speechStyle` 只写语言实现（称呼、句法、语气、修辞）；`pragmatics` 写交往偏好与角色内策略（策略 id 供 Dialogue Policy 使用）；`counterpart` 不进入提示词。Studio 编辑器暂时只读保留 `pragmatics` 与 `counterpart`，通过预设或角色卡导入维护。

- 存储：`character_versions.profile`（jsonb，迁移 0015），属于版本快照——新建版本默认继承当前版本 profile，显式传 `profile` 覆盖、传 `null` 清空；旧版本与未导入 profile 的角色为 `null`。
- 导入导出：导入从 `data.extensions.secho.profile`（也兼容 `data.secho.profile`）读取；导出 V2/V3 时写回 `data.extensions.secho.profile`（无 profile 不写，`extensions` 其他键、`character_book` 等原有字段保持），空资料归一化为 `null`。
- Prompt 与结构化示范的选择、优先级和预算见 [composer.ts](../packages/llm/src/composer.ts) 与共享的[对话渲染](../packages/core/src/character-dialogue.ts)。开场白候选不作为已发生的对话。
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
- 投递：消息始终落 Web 会话；存在 active Telegram 绑定时由 [planChatDelivery](../packages/contracts/src/chat-delivery.ts) 按 Telegram 渠道规划分段写入外发 Outbox；无绑定则只出现在 Web。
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

## 评测（角色语言）

入口：[eval-chat-naturalness.ts](../scripts/eval-chat-naturalness.ts)。运行阶段、授权上限与完整样本见[双角色语言评测](./eval/character-dialogue/README.md)；场景见[固定场景](../scripts/character-dialogue-scenarios.ts)。真实模型调用需要单独授权，脚本锁定当前激活的 OpenCode Go / deepseek-v4.1-flash，不会自动改用其他模型。

```bash
pnpm eval:naturalness --stage candidate
pnpm eval:naturalness --stage judge
pnpm eval:naturalness --stage service
pnpm eval:naturalness --stage report
```

结果与预算计量会持久化，已有完整场景不会重复生成。历史源码基线通过 `--stage baseline --baseline-dir <本地源码快照目录>` 提供预设及编排器；固定输出目录中的实验不混用不同配置。服务阶段使用独立测试库，不启动 worker 或 Telegram 投递。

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

## 角色消息节奏

类型与默认值见 [speech.ts](../packages/contracts/src/speech.ts)，协议及统一解析见 [chat-native.ts](../packages/contracts/src/chat-native.ts)，分段与时间计划见 [chat-delivery.ts](../packages/contracts/src/chat-delivery.ts)。Studio 的深度资料编辑器保存到角色版本，发送使用会话绑定版本的参数。普通回复与主动回复共用 [Outbox 构建器](../packages/core/src/telegram-delivery.ts)；typing 和文字均按持久化时间调度，[仓储](../packages/db/src/telegram-gateway-repository.ts)限制同一聊天的先后顺序，网关从待发队首恢复定时器。

验证范围与手动步骤见[比较解读](./eval/character-dialogue/review.md)，P1 以外的检索计划见[计划](./plans/2026-11-16-humanlike-messaging-and-tools.md)。

## 联网搜索与图片

设置入口、依赖边界和手动验收见[能力索引](./plans/2026-11-17-amiya-search-and-vision.md)。实际调用样本与用量见[评测记录](./eval/amiya-search-vision/README.md)。
