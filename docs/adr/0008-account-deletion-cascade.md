# 0008 账号删除的外键级联策略

- 状态：已采纳
- 日期：2026-11-15

## 背景

M2 真实环境清理测试发现：删除用户会被 `character_versions.created_by`（RESTRICT）阻塞；语义上创建者被删除不应保留孤儿版本，也不应阻止账号删除。

## 决策

- `character_versions.created_by` 改为可空，`ON DELETE SET NULL`（保留版本本身，清除创建者引用）。
- `conversations.character_version_id` 改为 `ON DELETE CASCADE`（版本只随角色删除，届时会话一并删除，语义一致且避免级联顺序问题）。
- 用户拥有的角色/会话/记忆/绑定/模型设置仍按其 `user_id` 外键级联删除。

## 影响

- 删除用户可完整级联清理数据；M6 数据删除任务可直接复用。
- 版本上的 `created_by` 可能为 null，读取侧不依赖该字段。
