# 设计：记忆派生控制与处理一致性（R06/R09/R11）

范围：解决审核 R06（抽取提交与关系/人格信号不在同一恢复边界）、R09（secret 经摘要旁路）、R11（删除/纠正源记忆不失效派生摘要）。R05/R10/R15 已按简单修复实施，本设计处理需要持久化状态与事务语义的部分。状态：R06/R09/R11 均已实施（2026-11-15），回归索引见[修复跟踪](./2026-11-15-fix-tracking.md)。

## R06 抽取处理单元（已实施）

实现：[packages/memory/src/extraction.ts](../packages/memory/src/extraction.ts)、`memory_extraction_runs` 迁移 0010、worker 事务应用。以下为设计记录：

现状：抽取服务写记忆并推进游标 → worker 再应用关系/人格信号；信号应用失败时窗口已跳过，重试无法恢复。

设计：

- 新表 `memory_extraction_runs`：`id`、`conversation_id`、`window_start_message_id`、`window_end_message_id`、`payload jsonb`（memoryIds、relationshipSignals、traitSignals、sourceMessageIds）、`status pending|applied|failed`、`attempts`、`created_at`、`applied_at`。
- 事务边界：抽取产生结果后，在**同一事务**写入 run(pending) 与对应 memories，**不推进游标**；worker 在下一事务应用关系/人格信号（幂等，以 run id 为幂等键：已 applied 的 run 直接跳过），成功后置 applied 并推进游标到最后窗口；失败保留 pending 由重试继续。
- 游标语义：游标只在 run.applied 后推进；重试用同一 run，不重新抽取窗口，保证信号与来源消息 ID 完整（trait evidence 使用真实 sourceMessageIds，不再传空数组）。
- 分支/重试：窗口按活动路径确定；路径变化时未 applied 的 run 标记 stale 并按其窗口消息重新计算（或保守：保留 payload 只应用信号，记忆已按当时文本写入，用户可见）。
- 回归：停机恢复、跨窗口积压、信号应用失败重试、分支切换、重试幂等（同一 run 只应用一次）。

## R09 敏感级别传播（已实施）

实现：`deriveSensitivity`/`buildMemoryDerivations` 见 [packages/memory/src/derivation.ts](../../packages/memory/src/derivation.ts)；summary/reflection/画像分别见 [consolidate.ts](../../packages/memory/src/consolidate.ts)、[reflect.ts](../../packages/memory/src/reflect.ts)、[profile-review.ts](../../packages/memory/src/profile-review.ts)；ProfileReview 契约与列见 [profile-review.ts](../../packages/contracts/src/profile-review.ts) 与迁移 `0011`。回归：`packages/memory/src/derivation.test.ts`、`packages/db/src/repositories.integration.test.ts`。

现状：摘要读取原始对话并固定 `normal`，secret 内容经摘要旁路进入 Prompt。

设计：

- 派生记忆（summary/reflection）与 ProfileReview 记录来源 ID（见 R11 依赖表），敏感级别 = max(来源 sensitivity)，顺序 normal < sensitive < secret。
- 摘要输入包含 secret 记忆或其来源消息命中时：该摘要整体提升为 secret（不自动注入），或按规则拆分为普通摘要 + 不进入检索的敏感备注。默认选**整体提升**（实现简单、不可降级）；用户可在 Web 记忆页看到并删除。
- 画像审阅同理：包含敏感来源时 content 仍可展示（用户本人可见），但 `sensitivity` 标记并禁止进入 Prompt 检索。
- 抽取提示词明确：用户明确要求"不要记住"的内容不得进入摘要。
- 回归：派生链测试——secret 源 → 摘要/反思/画像均不可自动注入；删除 secret 源后派生同样失效。

## R11 派生依赖失效（已实施）

实现：依赖表与递归闭包查询见 [memory-derivation-repository.ts](../../packages/db/src/memory-derivation-repository.ts)（迁移 `0011`）；失效用例见 [memory-service.ts](../../packages/core/src/memory-service.ts)；画像失效见 [profile-review-repository.ts](../../packages/db/src/profile-review-repository.ts)。回归：`packages/core/src/memory-service.test.ts`、`packages/memory/src/derivation.test.ts`、db 集成。

设计：

- 新表 `memory_derivations`：`derived_memory_id`（summary/reflection 等）、`source_memory_id`、`kind`、`created_at`；主键 (derived_memory_id, source_memory_id)。ProfileReview 用 `memoryIds` 已记录来源，补充同样的失效检查。
- 用户删除/纠正源记忆（MemoryService.remove/update content）：同一用例内查出所有 `source_memory_id = 源` 的派生记忆 → 置 `superseded`（从检索与注入移除）并标记 `derived_invalidated_at`；不物理删除，保留审计。
- 派生生成（摘要/反思/画像）时写入依赖行；生成前过滤已 superseded/deleted 源。
- 重建：下一次抽取/每日 reflection 自然重建新摘要；不需要同步重算，避免写放大。
- 回归：删除/纠正源记忆后派生摘要不可检索；同一源多派生全部失效；无依赖的摘要不受影响。
