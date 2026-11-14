# 0007 记忆流水线：Outbox 触发、去重、混合检索与隐私策略

- 状态：已采纳
- 日期：2026-11-15

## 背景

[计划 2.6](../plan.md) 要求角色能抽取、巩固、检索记忆，并且用户可查看、纠正、删除；[3.8](../plan.md) 要求业务事务内写 Outbox、由 worker 异步处理。

## 决策

- **触发**：助手消息落库时在同一事务写入 `outbox` 事件 `memory.extract.requested`；worker 每分钟分发 Outbox 并按会话去重入队，抽取任务以 `singletonKey=conversationId` 合并。
- **窗口与游标**：每个会话维护 `memory_cursor_message_id`；每次抽取处理游标之后的最近 12 条消息（附前面最多 2 条上下文），少于 6 条时跳过；抽取成功后推进游标（0 条记忆也推进）。
- **抽取与信号**：除记忆外，同一窗口还抽取关系信号（四维、±5 有界）与人格证据信号（属性/方向/强度/类型/置信度，候选属性由 curated 目录注入防编造）；prompt version `m2-v2`。
- **抽取**：[packages/memory](../packages/memory) 用用户自己的 Provider 结构化抽取（prompt version `m2-v2`），只保留事实/偏好/边界/承诺/重要事件，忽略寒暄与一次性情绪；用户明确表示"不要记住"的内容不输出（边界类记忆用于表达约束）。
- **去重**：规范化 dedupeKey（数据库部分唯一索引）+ 语义 Jaccard ≥0.85 + prompt 中携带已有记忆摘要，三层防止重复。
- **检索**：`0.45*relevance + 0.25*importance + 0.20*recency + 0.10*relationshipFit`，boundary 强制入选（≤3），MMR 去重，默认取 6 条、字符预算内注入 `memories` Prompt 段；`secret` 永不自动注入，`boundary` 以「必须遵守」分组渲染；关系亲密度目前用占位 0.5，M2-B 接入关系阶段。
- **向量**：`memories.embedding vector(1536)` + HNSW 索引已就绪；配置 `EMBEDDING_*` 时启用余弦相似度，未配置时退化为关键词（中文 2-gram）检索，API 契约不变。
- **用户控制**：Web 记忆页可编辑内容/重要性、软删除；软删除与 `superseded` 不参与检索；删除为不可见于 Prompt，物理清理留待数据导出/删除任务（M6）。
- **账号删除**：`character_versions.created_by` 改为可空 + `ON DELETE SET NULL`，会话到角色版本的引用改为随版本级联删除，使删除用户能完整级联清理（否则会被 restrict 阻塞）。

## 影响

- 抽取是异步且有成本的：每 ≥6 条消息一次真实模型调用；worker 未运行时只会积累 Outbox，不会丢数据。
- 抽取质量依赖模型与 prompt；错误记忆可由用户纠正/删除，后续 M2-C 的巩固与 reflection 会在同一套记忆表上迭代。
- 记忆默认 `character_user` 范围，跨角色隔离；跨角色共享（`user_global`）尚未开放 UI。
