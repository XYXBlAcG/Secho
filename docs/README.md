# 文档索引

- [Secho 实施计划](./plan.md)：产品定位、架构、数据模型、里程碑与验收的唯一计划源。
- [开发环境](./dev.md)：本地依赖、配置、启动、测试、Docker Compose 与模型 Provider。
- [ADR 0001](./adr/0001-integration-tests-real-postgres.md)：M0 集成测试直接使用真实 Postgres。
- [ADR 0002](./adr/0002-companion-core-streaming.md)：共享内核 v0.2.0 的可选流式能力。
- [ADR 0003](./adr/0003-node-native-typescript.md)：内部包直接以 Node 原生 TypeScript 运行。
- [ADR 0004](./adr/0004-vendored-companion-core.md)：共享内核以 vendored tarball 分发并做 CI 校验。
- [ADR 0005](./adr/0005-attribute-seed-as-source-of-truth.md)：属性内容以 seed 为唯一来源，暂不落 DB。
- [ADR 0006](./adr/0006-model-credentials.md)：模型凭据在 Web 内配置、服务端 AES-256-GCM 加密存储。
- [人设权重盲测报告（2026-11-14）](./eval/2026-11-14-persona-blind-test.md)：M1 验收用三组权重盲测，真实 Provider，准确率 100%。
- [ADR 0007](./adr/0007-memory-pipeline.md)：记忆流水线（Outbox 触发/去重/混合检索/隐私）。
- [ADR 0008](./adr/0008-account-deletion-cascade.md)：账号删除的外键级联策略。
- [记忆与人格评测（2026-11-15）](./eval/2026-11-15-memory-persona-eval.md)：30 条种子事实召回 100%、跨角色泄漏 0、人格有界/锁/回滚/衰减、真实模型信号 E2E。
- [聊天原生化真人感评测（2026-11-16）](./eval/2026-11-16-chat-native-eval.md)：Web / Telegram 双渠道 6 场景真实模型生成，程序化括号动作/分段/贴纸指标 + 同模型评审自然度与 OOC。
- [项目审核（2026-11-15）](./reviews/2026-11-15-project-audit.md)：问题证据、风险优先级与改进建议。
- [审核问题修复跟踪（2026-11-15）](./reviews/2026-11-15-fix-tracking.md) 与 [记忆派生控制设计](./reviews/2026-11-15-memory-derivation-design.md)。
- [计划：聊天原生化回复与更详细的角色资料](./plans/2026-11-15-chat-native-style.md)。
- [计划：主动对话引擎（M3）](./plans/2026-11-16-proactive-companion.md)：偏好/触发/反馈数据与纯策略、worker 每 5 分钟生成与投递、审计与关闭语义。
- [主动对话 worker 真实 E2E（2026-11-16）](./eval/2026-11-16-proactive-e2e.md)：临时用户 3 天前会话 + episode 记忆，真实 Provider 验证生成落库、trigger sent、关闭/静默审计与恢复发送。
