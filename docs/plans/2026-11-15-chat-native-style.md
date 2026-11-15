# 计划：聊天原生化回复与更详细的角色资料

- 状态：规划中（等待确认后实施）
- 关联：[计划](../plan.md) 2.7/3.1/3.3、[审核报告](../reviews/2026-11-15-project-audit.md)（渠道与会话一致性）

## 1. 目标

让角色在「即时通讯」场景里像真人一样说话，而不是像小说旁白：

1. 按渠道切换表达方式：Web 聊天室（可稍长、可展示更多氛围）与 Telegram 私聊（短句、口语、消息节奏）不同。
2. 有意识地使用表情：Unicode emoji（含 Telegram 单条大 emoji）、Telegram 贴纸（sticker）、图片/动图；不使用或尽量少用「（微笑）（歪头）」这类括号动作描写。
3. 一条回复可以由多段消息组成：像真人一样连发 2–4 条短消息，而不是一段长文；Web 端按节奏逐段出现，Telegram 端多次 sendMessage 并带输入状态。
4. 角色资料分层：支持「快速开聊」的短描述，也支持可选的深度设定集（长描述、语言风格、关系、世界观、口癖、示例对话、贴纸包等）；导入角色卡时可同时携带两者，且不因短描述而丢失深度信息。
5. 以上行为是**角色的自觉选择**（有意识表达），不是所有回复都强制分段/发表情；角色根据关系、场景、渠道、内容决定。

## 2. 非目标

- 不引入「扮演旁白/小说模式」的独立产品形态（舞台模式在 M4 单独设计，可复用本文渠道层）。
- 不在本期实现图片生成、语音、视频回复。
- 不让模型直接控制 Telegram API；模型只输出「回复意图」，由渠道适配层执行。

## 3. 渠道模型（Channel）

新增渠道维度，随会话固定并在每次生成时传入：

```
type Channel = "web" | "telegram";
type ChannelCapabilities = {
  supportsStickers: boolean;
  supportsLargeEmoji: boolean;
  maxMessageChars: number;      // web 2000 / telegram 4096
  allowMultipleMessages: boolean;
  splitDelayMs: [number, number]; // 随机延迟区间，模拟真人打字
  suppressActionText: boolean;    // telegram true
  showTypingIndicator: boolean;
};
```

- `conversations.channel` 列（历史默认 `web`），Telegram 会话也可复用 Web 会话？**决策**：Telegram 绑定的是同一会话，渠道为「本轮消息的渠道」，不新增会话渠道列；渠道通过 `ChatService.send({channel})` 传入，消息上加 `channel` 字段用于后续展示与统计（messages 表加 `channel text default 'web'`）。
- 生成侧：`ChatService.send` 将 `channel` 与 `capabilities` 传给 PromptComposer，渲染 `communication_style` 段（优先级高于历史、低于人格）。
- 渠道风格规则示例：
  - Telegram：每次 1–3 句；允许 2–4 条短消息连发；口语化、可用省略号/语气词；不用括号动作；表情/贴纸自然使用（约每 3–5 条一次，避免每条都发）。
  - Web：可 1–2 段、允许适度氛围描写，但仍以角色第一人称发言为主；不展示括号动作（与 Telegram 一致的净化规则）。
  - 两者都禁止：小说式旁白、括号动作、替用户行动、解释设定。

## 4. 回复协议（模型输出 → 渠道执行）

模型不直接调用 API，输出结构化「回复计划」；为兼容流式，采用**行内标记协议**：

```
每段消息用独占一行的分隔符 <secho:split> 分隔
贴纸意图：<secho:sticker:开心>
大 emoji：<secho:emoji:🥺>（可选，普通 emoji 直接输出即可）
```

- 流式解析：渠道适配层按标记切分，`<secho:*>` 标记不展示给用户；Web 端逐段渲染并加 100–400ms 间隔；Telegram 端逐段 sendMessage，段间 `sendChatAction(typing)` + 随机延迟。
- 净化：无论哪个渠道，最终展示前移除括号动作文本（`（...）`、`(...)` 独占行或行首）；同时 Prompt 强约束「不要输出括号动作」，双重保证（净化只做保险，不替代规则）。
- 贴纸映射：每个角色可选配置 `stickerPack`（Telegram 贴纸集名称）；渠道适配层维护「情绪 → 贴纸 file_id」映射（Web 端用占位图/emoji 兜底）。首期支持贴纸意图白名单（开心、委屈、得意、害羞、无语、吃饭、生气、晚安），由角色资料或全局默认配置。
- 失败回退：模型未遵守协议 → 按整段文本发送；标记被误输出 → 净化器兜底移除。
- 协议版本：`chat-native-v1`，与 Prompt 模板版本一起写入快照；可回滚到普通文本模式（feature flag `CHAT_NATIVE_STYLE=on|off`）。

## 5. 角色资料分层

### 5.1 数据模型（契约）

在现有 `CharacterCore` 之外新增可选 `CharacterProfile`：

```
CharacterProfile {
  longDescription?: string;     // 8000–20000 字深度设定
  speechStyle?: string;         // 语言风格/口癖/称呼习惯
  relationships?: string;      // 与用户/其他角色的关系说明
  worldSetting?: string;       // 世界观/背景
  greetingVariants?: string[]; // 多条开场白
  stickerPack?: string;         // Telegram 贴纸集
  quirks?: string[];            // 小习惯/雷点/喜好清单
  exampleDialogues?: Array<{ user: string; assistant: string }>; // 结构化示例
}
```

- 存储：`character_versions.profile jsonb`（可选列，迁移 0014+），随版本快照继承。
- 兼容：旧版本 `profile=null`；导入 CCv2/V3 时把能映射的扩展字段写入 profile，未知字段保留在 `sourceCard` 不丢失。

### 5.2 导入与创建

- 快速开聊：只填名字 + 一句话描述（现状），`profile=null`，Prompt 使用短描述。
- 深度导入：
  - JSON/PNG 角色卡：CCv2/V3 标准字段照旧；新增 Secho 扩展键 `secho.profile`（上述结构）与 `secho.stickers`。
  - Web 导入向导第二步（可选）：「补充设定」：长描述、语言风格、关系、世界观、口癖、示例对话、贴纸包；可跳过。
  - 导入后 Studio 可分 tab 编辑短描述 / 深度设定；长度上限与 Prompt 预算可配置。
- Prompt 组装：
  - 短描述始终保留（角色摘要）。
  - 深度设定按 section 依次注入（长描述 → 语言风格 → 关系 → 世界观），受 kernel 段预算裁剪（优先级低于人格/关系状态，高于 lore）。
  - 若 profile 为空则不加段，零成本。

### 5.3 版本与回滚

- profile 属于版本快照，与 core/weights/lore/sourceCard 一起继承；导出时写回 `secho.profile`；旧版本导出保持兼容。

## 6. 实施拆分（建议顺序）

| 阶段          | 内容                                                                                       | 验收                                                      |
| ------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| N1 渠道与净化 | channel 参数、communication_style Prompt 段、括号动作净化、feature flag；Web/Telegram 共用 | 同一句输入在 Telegram 输出短句无括号动作；Web 行为不回归  |
| N2 分段发送   | `<secho:split>` 协议、Web 逐段渲染、Telegram 多次发送+typing+延迟、错误回退                | Telegram 连发 2–4 条、顺序正确、限流/重试沿用 Outbox      |
| N3 表情与贴纸 | emoji 大表情；sticker 意图协议 + 角色 stickerPack + 渠道映射 + Web 兜底展示                | 角色自然使用 emoji/贴纸；无贴纸时不报错                   |
| N4 深度资料   | profile 契约/DB/Prompt/导入向导/Studio 编辑/导出扩展                                       | 导入长资料后角色行为与口癖明显贴合；短描述仍可快速开聊    |
| N5 评测       | 真人对比盲测：像不像真人聊天（自然度、分段合理性、表情恰当性、OOC 率）；每渠道独立阈值     | 自然度主观评分 ≥4/5；动作括号出现率 0；OOC 不高于 M1 基线 |

## 7. 风险与对策

- 模型不遵守协议/标记泄漏：协议轻量 + 服务端净化 + 回退整段；快照记录协议版本。
- 分段过多打扰：Prompt 限制 1–4 段、按内容长度自适应；用户可在设置中关闭多段（按会话偏好）。
- 贴纸版权/可用性：贴纸由用户/角色配置，系统只传 `file_id`；默认使用 emoji 兜底。
- Token 预算：communication_style 与 profile 段均受 kernel 预算裁剪；长资料优先裁剪世界观/背景。
- 多渠道路由一致性：渠道只影响表达层，不影响记忆/关系/人格；与第二批跨端会话锁配合。
- 兼容性：feature flag 默认关闭新行为，灰度验证后开启；协议版本写入快照可审计。

## 8. 待确认

1. 多段消息是否默认开启（建议 Telegram 开启、Web 关闭）。
2. 贴纸包由谁维护（建议内置默认包 + 角色可选）。
3. 括号动作净化是否也作用于 Web（建议是，统一「聊天原生化」）。
4. 深度资料首期上限（建议 description 20000、profile 合计 30000 字符）。
