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
- [审查记录：连续消息、人物表达与联网读图（2026-11-17）](./reviews/2026-11-17-turn-voice-review.md)：本轮修复与待处理问题清单。
- [计划：聊天原生化回复与更详细的角色资料](./plans/2026-11-15-chat-native-style.md)。
- [计划：主动对话引擎（M3）](./plans/2026-11-16-proactive-companion.md)：偏好/触发/反馈数据与纯策略、worker 每 5 分钟生成与投递、审计与关闭语义。
- [主动对话 worker 真实 E2E（2026-11-16）](./eval/2026-11-16-proactive-e2e.md)：临时用户 3 天前会话 + episode 记忆，真实 Provider 验证生成落库、trigger sent、关闭/静默审计与恢复发送。
- [主动消息策略 7 天仿真（2026-11-16）](./eval/2026-11-16-proactive-policy-simulation.md)：纯策略 672 tick 仿真，覆盖日上限、最小间隔、静默、暂停、关闭与反馈降频，10 项断言通过。
- [指南：配置 Telegram 与角色聊天](./guides/telegram-setup.md)：BotFather 创建 Bot、Web 保存 Token、绑定码、命令、贴纸、主动消息与排错。
- [计划：真人感发消息与角色检索能力](./plans/2026-11-16-humanlike-messaging-and-tools.md)：拟真分段/节奏/口癖参数、位置美食与新闻搜索、grounding 规则与分阶段实施。
- [规范：角色资料采编与事实核查](./plans/character-research-standard.md)：来源优先级、事实台账、禁止编造与交付检查清单。

- [角色语言资料](./research/characters/dialogue-sources.md)：原文定位与采编限制。
- [双角色语言评测](./eval/character-dialogue/README.md)：指定 OpenCode Go 模型、多场景完整样本与预算记录。

- [角色对话横向对照](./eval/character-dialogue/comparison.html)与[比较解读](./eval/character-dialogue/review.md)：保留各版完整输出，按人物和场景比较。

- [计划：连续消息、角色删除与人物表达](./plans/2026-11-16-conversation-turns-and-voice.md)：回合聚合、角色状态、语义断句与删除生命周期的实现和验收入口。

- [阿米娅资料与来源](./research/characters/amiya.md)。
- [联网与读图实现](./plans/2026-11-17-amiya-search-and-vision.md)。
- [阿米娅真实模型版本对照](./eval/amiya-search-vision/README.md)。

- [角色对话的语用与评测依据](./research/dialogue-pragmatics.md)：言语行为、会话含义与角色评测研究。
- [计划：语言风格、Dialogue Policy 与交互评测](./plans/2026-11-17-language-style-and-role-modes.md)：角色语用资料、固定人格、会话模式、评分工作台与 A/B/C 实验的唯一计划与实施入口。

- [庄方宜资料与语言范围](./research/characters/zhuang_fangyi.md)。
- [庄方宜真实模型样本](./eval/zhuang-fangyi/README.md)。
- [计划：角色图片/视频生成与真实看到角色](./plans/2026-11-30-generated-media.md)：外部图片/视频 Provider、角色视觉一致性、异步生成与 Web/Telegram 投递、安全与分阶段实施。
- [指南：在 Windows 安装 ComfyUI 供 Secho 调用](./guides/comfyui-windows.md)：Portable 安装、模型/节点、局域网/Tailscale、API 工作流导出与排错。
