# 0002 共享内核以可选流式能力发布 v0.2.0

- 状态：已采纳
- 日期：2026-11-14

## 背景

[计划](../plan.md)要求内核契约同时覆盖 ChatBot 流式聊天与桌游非流式回复，且 ChatBot 不允许绕过内核另建一套聊天生成实现。`companion-core` v0.1.0 只提供 `generateText` / `generateObject`。

## 决策

在 `LlmProvider` 上增加可选方法 `streamText`（返回增量文本流与流结束后结算的 usage），由 OpenAI 兼容 Provider 实现；只实现非流式的 Provider 保持兼容。内核发布 v0.2.0（commit 与 tag 已推送）。

## 影响

- ChatBot M0 的 SSE 聊天、快照与 Provider 契约全部经由内核，不复制预算/裁剪/Provider 逻辑；实现见 [packages/llm](../packages/llm) 与 [apps/server/src/routes/chat.ts](../../apps/server/src/routes/chat.ts)。
- 桌游侧仍精确锁定 v0.1.0，未受破坏；G1 联合阶段升级到 v0.2.x 并以双端消费端 smoke 验证（见计划 4.2.3）。
- 跨仓库版本暂时不一致属于计划风险表中的已知项，由精确版本锁定与联合升级控制。
