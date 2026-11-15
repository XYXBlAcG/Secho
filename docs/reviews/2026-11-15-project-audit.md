# 项目审核：2026-11-15

## 范围与证据

审核基线为 `3a34199` 及本地工作区。Telegram 网关仍在并行开发，相关接入观察单列，后续变更需要重新核对。已阅读项目规则、计划、开发文档、ADR，以及 server/core/db/llm/memory/worker 与 Web 的主要入口；未找到 `Agents.custome.md`。

本轮只新增审核材料与文档索引，没有修改业务代码、提交 Git、操作界面、连接业务数据库或调用真实模型。

- 定向单元测试：8 个文件、69 个用例通过，范围为聊天、角色/会话、记忆 CRUD、模型设置、抽取、摘要、检索、Outbox 分发。
- [隔离探针](../../.tmp/docs/audit-probes.mjs)及[结果](../../.tmp/docs/audit-probes.json)：11 组检查，使用实际服务实现、内存仓储、固定模型输出、会话桩及临时回环 HTTP 服务。模型桩证明边界缺失，不代表真实模型必然产生相同输出。
- Docker 安装阶段：在临时目录复现 Dockerfile 安装前的文件集合，离线安装报 `ERR_PNPM_TARBALL_READ_LOCAL_TARBALL`。本机没有 Docker，未完成镜像构建。
- 已获授权向 npm 官方审计服务查询生产依赖，结果见[审计原始数据](../../.tmp/docs/dependency-audit-npm.json)。未执行全量测试或具有清库行为的集成测试。

P1 表示应优先解决的数据损失、权限或可用性问题；涉及多用户部署的风险会明确注明条件。P2 表示应纳入近期修复的正确性问题。

## 已确认问题

### R01 · P1 · 集成测试可能清空业务库

入口：[全局 setup](../../test/global-setup.ts#L6)、[API 测试数据库选择](../../apps/server/src/app.integration.test.ts#L33)、[清库操作](../../apps/server/src/app.integration.test.ts#L65)。其他数据库集成测试也采用同一回退方式。

未提供 `TEST_DATABASE_URL` 时会使用 `DATABASE_URL`，随后执行 `TRUNCATE ... CASCADE`。这与 [ADR 0001](../adr/0001-integration-tests-real-postgres.md) 的独立测试库要求冲突。仅按文档提醒不足以阻止误删。

建议：统一测试数据库入口，强制显式测试连接并拒绝指向正常业务库；让测试凭据只具备测试库权限。回归检查应证明缺少或混用连接时，在迁移、清理之前失败。本轮没有实际执行清库。

### R02 · P1 · 普通用户可替换、删除全站 Telegram Bot

入口：[设置路由](../../apps/server/src/routes/telegram.ts#L17)、[单例设置服务](../../packages/core/src/telegram-settings-service.ts#L24)、[注册配置](../../apps/server/src/auth.ts#L21)。

全站单例配置只要求登录，没有管理员授权检查。隔离路由探针中，第二个普通用户覆盖 Token 返回 200，第三个普通用户删除返回 204。公开注册时，一个新账号即可影响所有用户的 Telegram 接入。

建议：实例级 Bot 配置归部署管理员管理；普通用户只管理自己的绑定。权限应在统一用例边界检查，UI 隐藏按钮不能代替授权。

### R03 · P1 · 自定义模型地址缺少服务端访问边界

入口：[地址校验](../../packages/core/src/llm-settings-service.ts#L59)、[连接测试路由](../../apps/server/src/routes/settings.ts#L23)、[Provider 构建](../../packages/llm/src/provider.ts#L33)。

普通用户可以让服务器请求回环地址；HTTPS 内网地址也没有目标范围限制。探针实际收到一次发往临时 `127.0.0.1` 服务的 `/private-service/chat/completions` POST。这是受模型协议约束的 SSRF 能力，未验证任意协议、任意 HTTP 方法或云元数据读取。

建议：为用户可配置的 Provider 建立部署级目标策略；本地 Ollama 由管理员明确授权。DNS 解析结果及重定向目标应遵守同一策略。单用户自用时风险较低，多用户开放前应处理。

### R04 · P1 · PNG 角色卡解压没有输出上限

入口：[压缩文本解析](../../packages/core/src/character-card.ts#L78)、[导入路由](../../apps/server/src/routes/characters.ts#L83)。

约 8 KiB 的探针 PNG 在同步解析中解压出 8 MiB；不相关文本块也会先解压，再判断是否为角色卡。上传体积限制无法限制解压后的内存和同步 CPU 消耗，登录用户可重复触发服务阻塞。

建议：只解析需要的关键字，并同时限制单块、累计解压体积与文本体积；使用 Node 已有的 [`maxOutputLength`](https://nodejs.org/api/zlib.html#class-options)。不需要引入第二套 PNG 解析框架来解决这个边界问题。

### R05 · P1 · 消息积压时，较早内容永久跳过记忆抽取

入口：[抽取窗口](../../packages/memory/src/extraction.ts#L235)、[游标推进](../../packages/memory/src/extraction.ts#L299)。

探针积压 20 条消息后，模型没有看到第 1 条消息，游标却直接推进到第 20 条。取最后 12 条会跳过此前未处理内容；少量额外上下文也不作为待抽取内容。worker 暂停、恢复或短时间积压时会稳定触发。

建议：按游标顺序处理最早的未处理批次，提交后继续消费剩余批次。测试覆盖停机恢复、超过单窗口的积压、分支切换与重试，不能只覆盖一次短窗口。

### R06 · P1 · 抽取游标与关系、人格更新不在同一恢复边界

入口：[抽取提交](../../packages/memory/src/extraction.ts#L293)、[worker 信号应用](../../apps/worker/src/main.ts#L99)。

抽取先提交记忆、推进游标，再由 worker 应用关系和人格信号。如果后续更新失败，重试时该窗口已经被跳过。探针第一次返回 trust 信号，第二次返回 `skipped` 和空信号；worker 无法从当前持久化状态恢复尚未应用的信号。人格证据接线还传入空的来源消息数组。

建议：将窗口及抽取结果作为可重放的持久化处理单元，按窗口标识保证信号应用幂等，并让游标提交与处理完成具有一致的事务语义。保留实际来源消息 ID。不要只为异常增加重试次数。

### R07 · P1 · 编辑导入角色会丢失世界书和扩展数据

入口：[版本创建](../../packages/core/src/character-service.ts#L98)、[数据库新版本写入](../../packages/db/src/repositories.ts#L237)。

探针导入含世界书与扩展字段的角色，再保存一个普通新版本，世界书条数从 1 变成 0；导出结果中 `character_book` 为 null、`extensions` 为空。导入后的属性确认也会走版本保存，用户不必主动删除这些数据就会丢失它们。

建议：定义完整的角色版本快照，以前一版本为基础生成新版本，明确继承世界书与保留字段。导出从同一版本快照派生。新增一次完整的“导入→调整属性→新建会话→导出”回归。

### R08 · P1 · Docker 构建在依赖安装阶段失败

入口：[Dockerfile](../../Dockerfile#L11)、[vendored 依赖](../../packages/contracts/package.json)。

安装前没有复制 `vendor/companion-core-0.2.0.tgz`。复现该阶段文件集合后，`pnpm install --offline --frozen-lockfile` 明确因缺少 tarball 失败。安装前还缺少 attributes、memory、telegram 的 workspace 清单；后续 `COPY . .` 无法补救此前已执行的安装。

建议：统一构建上下文的依赖输入，安装阶段包含全部 workspace 清单和本地包；CI 增加实际镜像构建与容器启动检查，避免只验证宿主机安装后的 Web build。

### R09 · P2 · secret 分类可通过摘要旁路失效

入口：[摘要输入与写入](../../packages/memory/src/consolidate.ts#L80)、[检索 secret 过滤](../../packages/memory/src/retriever.ts#L43)。

摘要直接读取原始对话，生成结果固定归类为 normal。探针在原始消息及 secret 记忆中放入同一事实，固定摘要输出保留该事实后，它通过 normal 摘要被检索出来。当前“secret 记忆本身不返回”的评测不能证明派生内容也不返回。

建议：明确敏感级别在摘要、反思和画像中的传播规则；派生内容不得自行降低来源的访问等级。新增包含派生链路的测试，而非只按原记忆 ID 检查过滤。

### R10 · P2 · 修改记忆正文后，向量和去重键仍对应旧内容

入口：[记忆更新](../../packages/core/src/memory-service.ts#L32)、[仓储更新契约](../../packages/db/src/memory-repository.ts#L106)。

探针将“住在北京”纠正为“住在南京”，向量和去重键仍保持旧值。启用向量检索后会以旧含义召回，后续抽取还可能错误合并或重复插入。

建议：将记忆内容、规范化去重键和向量的更新收敛到同一个写入用例；内容修改时立即失效旧向量，再按统一流程重建。

### R11 · P2 · 删除、纠正原记忆不能使派生摘要失效

入口：[软删除](../../packages/core/src/memory-service.ts#L49)、[摘要生成](../../packages/memory/src/consolidate.ts)、[画像生成](../../packages/memory/src/profile-review.ts)。

探针删除事实记录后，包含相同来源事实的已有摘要仍可被检索。用户在记忆页删除一条事实后，角色仍可能通过摘要重复它；纠正也有同样的问题。

建议：持久化派生依赖，原记忆删除或纠正时统一失效、重建依赖结果。保留历史聊天与快照可以是独立产品决定，但它们不能绕过用户对后续记忆注入的控制。

### R12 · P2 · 客户端断开后，生成未收到取消信号

入口：[SSE 生命周期](../../apps/server/src/routes/chat.ts#L57)。

真实回环 HTTP 探针读到首个 SSE 事件后断开，服务端信号仍为 `aborted=false`，生成器仍在工作。监听的是请求流 `close`；Node 中该事件表示请求读取完成，不能代表整个响应连接关闭。参见 [Node IncomingMessage 文档](https://nodejs.org/api/http.html#event-close_3)。

建议：将取消绑定到响应连接的实际关闭，区分正常完成与提前断开，并回收心跳与监听器。测试应通过真实 HTTP 断连验证；仅测试调用方传入 AbortSignal 不够。

### R13 · P2 · 人格投影只累计最近 500 条事件

入口：[人格投影](../../packages/core/src/persona-evolution-service.ts#L360)、[事件查询](../../packages/db/src/trait-repository.ts#L90)。

探针先写入 gentle +10，再写入 500 条其他属性的变化；gentle 偏移由 +10 消失为 0。较早事件被截掉时，回滚或衰减的抵消事件也可能被孤立保留。这破坏了追加账本可重算的语义。

建议：使用全量聚合或可验证的投影检查点；时间线分页上限不能成为状态计算上限。新增跨越检查点和回滚边界的长期序列测试。

### R14 · P2 · 当前输入未纳入 Prompt 预算

入口：[Prompt 编译](../../packages/llm/src/composer.ts#L266)、[实际模型请求](../../packages/core/src/chat-service.ts#L192)。

探针提供接口允许的 8000 字输入，设置 2048 上下文，编译结果仍只有 206 个预算 token。当前输入在编译后另行加入请求，导致预算检查漏算；较小上下文或接近上限的历史会在 Provider 侧失败。

建议：由共享编译入口统一计算实际发出的 system、messages 与输出预留；不要在调用层补第二套 token 计算。快照也应反映完整请求预算。

### R15 · P2 · conversation 范围的记忆没有按会话隔离

入口：[检索入口](../../packages/memory/src/retriever.ts#L37)、[仓储筛选](../../packages/db/src/memory-repository.ts#L89)、[检索输入类型](../../packages/core/src/ports.ts)。

探针创建只属于另一会话的摘要，仍被同一用户、同一角色的检索返回。检索输入没有 conversationId，因此无法落实 conversation 范围的读取规则。该问题不等同于跨用户或跨角色泄漏。

建议：查询携带当前会话，并集中执行 scope 策略；character_user 与 conversation 的允许范围分别验证。

## Telegram 网关接入观察

以下针对仍在修改的 [telegram-gateway.ts](../../apps/server/src/telegram-gateway.ts)，不将尚未完成的里程碑功能当作已交付缺陷。应在合入前与开发 agent 核对。

- 发送失败恢复：轮询 offset 在批处理前推进，单消息异常被记录后吞掉；sendMessage 的 429 不会进入轮询的退避分支。当前实现没有持久化的入站处理记录和发送 Outbox，可能出现“已生成但未送达，随后确认消费”。建议以已接受入站消息和可重试外发消息作为完成边界，按 update_id 去重。
- 跨端并发：Web 的互斥只在 [HTTP 路由](../../apps/server/src/routes/chat.ts#L95)，网关直接调用 ChatService。两端同时输入或生成时切换分支，可能竞争 active leaf。应把会话顺序约束移入共享用例/持久化协调边界，所有渠道复用。
- 静默丢消息与全局阻塞：两秒内消息被直接丢弃；所有私聊串行等待模型完成。应明确选择排队、合并或告知限流，并保持每会话顺序，避免一个慢请求阻塞其他用户。
- 角色路由：每条 Telegram 消息选择用户最新活跃会话；用户在 Web 与另一个角色交谈后，Telegram 可能自动切换对象。建议绑定显式角色/会话并提供切换入口。

上述观察来自代码检查，尚未执行真实 Bot 验收，也未覆盖当前工作区全部新网关代码。

## 依赖公告

npm 官方生产依赖审计返回 1 个中危问题，high/critical 均为 0：`esbuild@0.18.20`，通过 better-auth → drizzle-kit → esm-loader 的可选传递链引入。

[GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99) 涉及 esbuild 自带开发服务器的跨站读取，修复版本为 0.25.0 及以上。未发现本项目启动该旧版本 serve 功能的证据，因此不能将它直接判定为生产漏洞。建议优先通过上游依赖升级消除旧链，并核对实际运行路径，避免未经验证地全局 override 构建工具版本。审计通过不涵盖上文业务逻辑问题。

## 改进方向

1. 优先建立统一的记忆写入与派生失效边界，把抽取提交、用户纠错、敏感级别、摘要和检索串成可验证的闭环。这直接支撑“可查看、可纠正、可忘记”的产品承诺。
2. Web 与 Telegram 共用会话协调、消息幂等和发送结果状态；渠道适配只处理协议转换，不分别维护业务顺序与错误恢复。
3. 下一轮验收集中覆盖积压、重试、断连、长期账本、角色导入后编辑、多渠道并发。当前短窗口和直接种子记忆的高分评测不足以验证这些场景。
4. 先稳定“单角色跨端连续聊天”再增加主动对话、多角色舞台或 Agent。记忆页适合突出来源、纠错和实际失效状态；Telegram 应让用户清楚当前在和谁说话，避免增加大量解释性文本。

建议先处理 R01–R08，以及网关的可靠投递和跨端顺序；随后补齐记忆派生控制与长期状态回归。实施前按项目规则先确认设计，本轮报告不构成开发或提交授权。
