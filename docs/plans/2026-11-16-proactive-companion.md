# 计划：主动对话引擎（M3）

- 状态：M3 地基与 worker 定时生成/投递已交付（2026-11-16）；剩余 Web 设置/反馈 UI、Telegram 真实 Bot 下发验证
- 关联：[实施计划](../plan.md) 4.6、[迁移 0016](../../packages/db/drizzle/0016_open_dark_beast.sql)、[契约](../../packages/contracts/src/proactive.ts)、[数据模型](../../packages/db/src/schema/proactive.ts)、[策略](../../packages/core/src/proactive-policy.ts)、[偏好服务](../../packages/core/src/proactive-preferences-service.ts)、[反馈与审计服务](../../packages/core/src/proactive-feedback-service.ts)、[API](../../apps/server/src/routes/proactive.ts)、[生成服务](../../packages/core/src/proactive-message-service.ts)、[worker tick](../../apps/worker/src/proactive-tick.ts)

## 1. 目标与边界

主动消息必须**可解释、可关、可静音、不超频**：每条主动消息都能回答「为什么是现在」，用户随时能关闭、暂停或限制频率，系统在静默时段与频率上限内不发送。

本批（M3 地基）只交付策略、数据与 API：

- 数据：每个用户×角色的主动偏好；每次决策的触发审计；每条主动消息的反馈；消息上的主动标记。
- 策略：纯函数（无 IO）计算本地时间、静默时段、暂停、频率/最小间隔、候选触发、评分与决策解释。
- API：偏好读写、触发审计列表、主动消息反馈。

不在本批：worker 定时扫描/生成/投递（下一批）、Web 设置 UI、Telegram 主动外发、反馈驱动评分调整、群聊主动。

## 2. 数据模型

唯一来源是 [schema/proactive.ts](../../packages/db/src/schema/proactive.ts) 与迁移 0016。

| 表                              | 主键                      | 语义                                                                                                                                                                                                                                                                                                               |
| ------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `proactive_preferences`         | `(user_id, character_id)` | 用户对某角色的主动设置：`enabled`、`frequency`(low/normal/high)、`quiet_start`/`quiet_end`(HH:mm)、`timezone`(IANA)、`paused_until`(可空)、时间戳。外键均级联删除。                                                                                                                                                |
| `proactive_triggers`            | `id`                      | 一次主动决策的审计记录：`kind`(greeting/reconnect/memory_followup)、`reason`、`score numeric(4,3)`、`status`(pending/sent/skipped/failed)、`conversation_id`、`message_id`(可空，实际发出的消息)、`created_at`/`decided_at`/`sent_at`。索引 `(user_id, character_id, status, created_at)` 支撑频率统计与审计列表。 |
| `proactive_feedback`            | `id`                      | 对某条主动消息的反馈：`rating`(like/dislike)、`note`(≤200)、`trigger_id`(可空)，按 `message_id` 索引。                                                                                                                                                                                                             |
| `messages.proactive_trigger_id` | 列                        | 主动消息标记：外键指向触发记录，触发删除时置空；Web/客户端据此区分主动消息并展示反馈入口。                                                                                                                                                                                                                         |

约束与监控指标：按 24 小时窗口统计 `status = sent` 的触发数作为频率计数；`paused_until` 到期自动恢复；删除角色/用户级联清理偏好、触发、反馈（消息反馈随消息级联）。

## 3. 策略（纯函数）

实现：[proactive-policy.ts](../../packages/core/src/proactive-policy.ts)。所有输入显式传入，不读写仓储，便于单测与 worker 复用。

### 3.1 本地时间与静默时段

- 本地时间由 `Intl.DateTimeFormat` 按 IANA 时区从 `Date` 解析出 `localDate`/`localHour`/`localMinute`，不手写时区偏移。
- 静默时段用本地分钟比较：`quietStart < quietEnd` 为同日区间，`quietStart > quietEnd` 跨午夜；`start` 含、`end` 不含；二者相等视为未配置静默。
- 时区合法性在契约层校验（`proactiveTimeZoneSchema`）。

### 3.2 开关、暂停与频率

- `enabled=false`：拒绝一切主动决策（关闭立即生效，不改动已有审计与反馈）。
- `paused_until > now`：暂停；到期后自动恢复，也支持显式清除。
- 频率与最小间隔：low = 每日 1 条 / 间隔 24h；normal = 2 / 12h；high = 3 / 6h。日计数与「上次主动时间」由 worker 从 `proactive_triggers` 统计后传入。

### 3.3 触发候选

| kind              | 条件                                                  | baseScore |
| ----------------- | ----------------------------------------------------- | --------- |
| `memory_followup` | 提供了记忆摘要且来源消息在 1–3 天前                   | 0.9       |
| `reconnect`       | 距最后一条用户消息 ≥48h，且该消息已被回复（无待处理） | 0.75      |
| `greeting`        | 本地时间 8–10 点或 21–22 点，且近 24 小时没有主动消息 | 0.6       |

候选按 `memory_followup > reconnect > greeting` 优先级输出；reconnect 不要求今天没发过，由频率/最小间隔统一约束。

### 3.4 评分与决策

`score = clamp(baseScore × (0.5 + 0.5 × relationshipFit) − 0.2 × recentProactiveCount24h − (hasUnansweredUserMessage ? 0.3 : 0), 0, 1)`，保留 3 位小数（与 `numeric(4,3)` 对齐）；`relationshipFit` 取关系状态归一化到 0–1，`hasUnansweredUserMessage` 由最后两条消息方向判断。

`selectCandidate(candidates, context)` 决策顺序（任一不满足即拒绝并给出中文 `reason`）：关闭 → 暂停 → 静默 → 日上限 → 最小间隔 → 无候选 → 最高分候选 ≥ 阈值 0.5。返回 `{ accepted, candidate, score, reason }`；接受与拒绝都带可读原因，作为审计 `reason` 写入触发记录。

## 4. 反馈与关闭语义

- 反馈接口只接受**本人的主动消息**：消息不存在或属于他人统一 404（不泄露存在性）；消息不是主动消息 400；同一消息重复反馈 400（当前策略为拒绝而非覆盖）。
- 反馈记录含触发 ID，后续可据此评估触发质量；本批不改变评分权重。
- 关闭（`enabled=false`）阻止未来触发；静默/暂停只抑制发送；频率上限按已发送计数；历史审计与反馈永久保留供追溯。
- 「为什么没发」同样重要：worker 对拒绝的决策写入 `status=skipped` 的触发记录（reason 即拒绝原因），保证主动系统可审计。

## 5. 投递架构

实现：[apps/worker/src/proactive-tick.ts](../../apps/worker/src/proactive-tick.ts)（pg-boss 队列 `proactive.tick`，每 5 分钟）、[ProactiveMessageService](../../packages/core/src/proactive-message-service.ts)。

1. `ConversationRepository.listRecentlyActive(200)` 取每个 `(user, character)` 最近活跃会话，tick 最多处理 20 对；读取偏好（无记录用默认值）、活跃分支最后用户/助手消息、最近 episode/promise 记忆、关系状态、`countSentSince`/`lastSentAt`。
2. `getLocalTime` 得到本地小时，`buildTriggerCandidates` 生成候选，聚合频率计数后调用 `selectCandidate`。
3. 拒绝：若存在候选则写 `proactive_triggers(status = skipped, reason, score)` 留审计；同 kind 6 小时内不重复写。
4. 接受：写 `pending` → 生成主动消息（无用户输入，复用人物/记忆/关系上下文）→ 写会话 assistant 消息（`proactive_trigger_id`、`promptSnapshotId=null`）并推进 active leaf → 有 active Telegram 绑定时分段写外发 Outbox → `updateMessageId` + `markStatus("sent")`。
5. 生成/投递失败：`markStatus("failed")`，下一 tick 重新评估；单对异常不阻塞其他对。

详细投递规则、频率与审计语义见 [docs/dev.md](../dev.md) 的「主动消息 worker」小节（唯一信息源）。

## 6. API

| 方法 | 路径                                            | 说明                                                                                       |
| ---- | ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| GET  | `/api/characters/:id/proactive-preferences`     | 读取偏好，无记录返回默认值（enabled=true、normal、23:00–08:00、UTC、未暂停）               |
| PUT  | `/api/characters/:id/proactive-preferences`     | 部分更新；`quietStart`/`quietEnd` 校验 HH:mm，`timezone` 校验 IANA，`pausedUntil` 可空清除 |
| GET  | `/api/characters/:id/proactive-triggers?limit=` | 审计列表，按创建时间倒序，limit 1–100（默认 20）                                           |
| POST | `/api/messages/:id/proactive-feedback`          | `{ rating: like\|dislike, note? }`；成功 201                                               |

角色归属校验返回 404；所有接口需登录。

## 7. 验收标准

- 契约/策略/服务单测覆盖：IANA 时区换算与跨午夜静默、暂停边界、频率上限与最小间隔、评分衰减与 0.5 阈值、候选优先级、偏好默认/合并/归属校验、反馈的 404/400 分支。
- 真实 Postgres 集成：迁移 0016 可重复执行；偏好默认/更新/租户隔离；触发倒序与 limit、`countSentSince`/`lastSentAt`；反馈成功/重复/非主动/他人消息；外键 `set null`/级联行为；`listRecentlyActive` 每对取最近活跃会话并按活动倒序。
- worker：tick 单测覆盖关闭/暂停/静默、频率上限与最小间隔、接受→消息+trigger sent、Telegram 绑定→Outbox 分段、生成失败→failed、单对异常继续、skipped 审计去重；真实 E2E 覆盖生成落库/trigger sent/关闭与静默 skipped/恢复发送，见 [报告](../eval/2026-11-16-proactive-e2e.md)。
- 全仓 typecheck、unit、真实 PG 集成、eslint、prettier 全绿。
- 剩余验收（Web/真实 Bot 批次）：7 天模拟静默时段零发送、日上限与最小间隔合规、关闭后不再新增触发、无重复投递、Telegram 429 恢复。

## 8. 后续批次

- Web 设置与反馈 UI（开关/频率/静默/时区/暂停、审计列表、消息反馈）。
- Telegram 真实 Bot 主动下发端到端验证（当前仅验证 Outbox 入队）。
- 反馈驱动评分调整、群聊场景的主动消息。
