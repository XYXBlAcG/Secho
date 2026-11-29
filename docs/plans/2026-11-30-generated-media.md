# 计划：角色图片/视频生成与「真实看到角色」

- 状态：P0 已交付（2026-11-30，后端图片生成）；P1a 已交付（后端显式/工具发图）；P1b Web 内联与 P2–P5 规划中
- 关联：[实施计划](../plan.md) 4.7/4.8、[连续消息与回合生命周期](./2026-11-16-conversation-turns-and-voice.md)、[联网与读图](./2026-11-17-amiya-search-and-vision.md)、[拟真发消息与检索](./2026-11-16-humanlike-messaging-and-tools.md)

## 1. 目标

角色在聊天中能**真实地发来自己的图片或短视频**，而不是只用文字描述：

1. 支持外部图片/视频生成服务：本地（ComfyUI、SD WebUI、本地视频模型）或云端（OpenAI Images、Replicate、FAL、Runway、Kling 等），用户自行配置 Base URL/Key/模型。
2. 角色可按人设与场景生成：自拍、日常场景、情绪特写、短视频片段；能带着符合角色口吻的说明文字发出。
3. 同一角色在不同图片中**外观一致**（发色、瞳色、发型、服装、气质），而不是每次换一个人。
4. Web 与 Telegram 都能收到：Web 内联图片/视频播放器，Telegram 私聊里以照片/视频发送。
5. 可关闭、可限额、可审计；内容安全与「AI 生成」标注默认开启。

## 2. 现状（可复用的基础）

| 能力                         | 现有实现                                                                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 用户上传图片、图片处理、存储 | [附件服务](../../packages/core/src/attachment-service.ts)、[Sharp 处理](../../apps/server/src/image-processor.ts)、[bytea 存储](../../packages/db/src/schema/chat-capabilities.ts)、`/api/images/:id` |
| 消息附件与多模态读图         | [消息契约](../../packages/contracts/src/messages.ts)、[ChatGenerationService](../../packages/core/src/chat-generation.ts)、图片进入模型上下文                                                         |
| 工具调用（搜索/读网页）      | `LlmTool`/`ChatTools`（[ports](../../packages/core/src/ports.ts)、[搜索服务](../../packages/core/src/search-tool-service.ts)）、生成轨迹 `GenerationTrace`                                            |
| 回合生命周期                 | [ChatTurnCoordinator](../../packages/core/src/chat-turn-coordinator.ts)、[ChatTurnRunner](../../apps/server/src/chat-turn-runner.ts)、草稿/幂等/租约                                                  |
| 异步任务                     | pg-boss worker（[main](../../apps/worker/src/main.ts)）：outbox、记忆、主动消息等                                                                                                                     |
| 外发投递                     | Telegram Outbox（文本/贴纸）、[telegram-gateway](../../apps/server/src/telegram-gateway.ts)                                                                                                           |
| 多 Provider 设置模式         | [llm_provider_configs](../../packages/db/src/schema/) 多配置/激活切换/加密 Key，可作为媒体 Provider 的参照                                                                                            |
| 角色外观来源                 | 属性目录 appearance 类（发色/瞳色/发型/服装等）、`CharacterProfile`、角色卡导入（CCv2/V3）                                                                                                            |

缺口：没有角色视觉档案（参考图/外观锚点）、没有出站图片/视频投递、没有媒体 Provider 配置与生成队列、Web 聊天只会渲染「用户上传的图片」，角色消息不能带媒体。

## 3. 总体架构

```
聊天回合（ChatService / ChatGenerationService）
   │  角色决定发图：显式请求 or 工具调用
   ▼
MediaIntent → 视觉 Prompt 编译（角色外观 + 场景 + 用户诉求 + 风格）
   ▼
媒体生成任务（media_jobs, pg-boss 队列 media.render）
   ▼
MediaProvider 适配器（本地/云端图片/视频）
   ▼
后处理（尺寸/压缩/封面/水印/AI 标注）→ 存储 media_assets
   ▼
附加到 assistant 消息 / 追加一条媒体消息 → message_media
   ▼
Web：SSE/poll 通知 + 内联渲染          Telegram：Outbox（kind=photo/video，multipart 上传）
```

**异步原则**：图片生成可能 3–30s、视频 1–5 分钟，绝不能阻塞聊天回合。回合先给出自然文字（「等我一下，我拍一张」），媒体完成后作为同一回合的追加消息或附件送达；失败则角色自然圆场（「算了，拍糊了」），不泄漏系统错误。

## 4. Provider 抽象

### 4.1 接口

```ts
type MediaKind = "image" | "video";
interface MediaProviderCapabilities {
  kinds: MediaKind[];
  referenceImages: boolean; // 支持参考图/角色一致性
  imageToVideo: boolean;
  aspectRatios: string[];
  maxDurationSeconds?: number;
}
interface MediaGenerationRequest {
  kind: MediaKind;
  prompt: string;
  negativePrompt?: string;
  referenceImages: Uint8Array[]; // 角色视觉锚点
  aspectRatio: string; // 3:4 / 1:1 / 16:9
  seed?: number;
  durationSeconds?: number; // video
  style?: string;
  signal?: AbortSignal;
}
interface MediaProvider {
  capabilities(): MediaProviderCapabilities;
  testConnection(): Promise<{ ok: boolean; message: string }>;
  generate(
    request,
  ): Promise<{ bytes: Uint8Array; mediaType: string; seed: number; meta: Record<string, unknown> }>;
}
```

### 4.2 适配器首批

| 适配器                         | 用途                                                               | 配置                                      |
| ------------------------------ | ------------------------------------------------------------------ | ----------------------------------------- |
| `comfyui`（本地）              | 图片/图生视频；工作流 JSON 可配置，支持 IP-Adapter/ControlNet/LoRA | Base URL、工作流 JSON、节点参数映射、超时 |
| `openai-images`（云端）        | 快速图片、参考图编辑（如支持）                                     | Base URL、API Key、模型、尺寸             |
| `replicate` / `fal`（云端）    | 通用图片/视频模型市场                                              | API Key、模型版本、轮询地址               |
| `runway` / `kling`（云端视频） | 图生视频/文生视频                                                  | API Key、模型、时长                       |
| `sd-webui`（可选）             | 本地 SD WebUI 兼容                                                 | Base URL、模型、采样参数                  |

- 凭据与 LLM Provider 一样：**用户在 Web 设置页填写**、AES-GCM 加密、仅显示末四位；SSRF 规则复用（本地地址需显式允许）。
- 支持保存多份并按「图片/视频」分别激活；生成时按角色/用户偏好选择，失败可回退到另一配置（不自动产生额外扣费，需用户开启）。

## 5. 角色视觉一致性

### 5.1 角色视觉档案（CharacterVisualProfile）

```
appearancePrompt: string;     // 由属性+描述编译的外观锚点（发色/瞳色/发型/服装/体型/气质）
style: string;                // 画风（anime/soft light/…）
referenceImageIds: uuid[];    // 2–8 张角色参考图（Studio 上传，存媒体资产）
negativePrompt: string;       // 避免崩坏/多人/文字等
providerId?: string;          // 该角色专用 Provider（可选）
lora?: { name: string; weight: number };  // 可选，进阶
seedLock?: number;            // 固定种子，减少漂移
```

- 参考图由用户在 Studio「角色外观」上传（可由角色卡立绘/官方图裁切，仅用于一致性参考）；生成时作为 image-to-image/reference 输入。
- 外观 Prompt 从属性目录的 appearance 属性（发色/瞳色/发型/服装等）与角色描述自动编译，保持单一来源，不重复写死。
- 一致性策略从弱到强：seed + 外观 Prompt → 参考图 IP-Adapter/ControlNet → 角色 LoRA（可选，用户自备训练）。
- 质量门槛：生成后做脸部/主体检测；可选轻量 CLIP/人脸相似度打分；低于阈值自动重试或降级为「拍糊了」不发。

### 5.2 场景与风格

- 场景来自当前对话（时间、地点、话题）：校园/家里/咖啡店/夜晚街道等；由模型输出结构化「拍摄意图」（JSON）：`{shot: "selfie"|"scene"|"closeup", mood, outfit, place, caption}`。
- 风格由角色与用户偏好决定；禁止角色自称「真实照片」造成误导，说明文字用「拍」「给你看」等自然表述，UI 标注 AI 生成。

## 6. 数据模型（迁移）

- `media_provider_configs`：id、user_id、name、kind（image/video/both）、provider（comfyui/openai-images/replicate/fal/runway/kling）、base_url、model、workflow jsonb（本地）、api_key_ciphertext/hint、is_active、created/updated；唯一 (user_id,name)。
- `character_visual_profiles`：character_id PK、appearance_prompt、style、negative_prompt、provider_id、seed_lock、lora jsonb、updated_at。
- `media_assets`：id、owner_id、character_id、conversation_id、kind、status（ready/failed）、media_type、width/height/duration、sha256、bytes（bytea 或对象存储 key）、provider/model/prompt/seed/params jsonb、created_at、expires_at；大小上限（图片 10MB、视频 50MB）。
- `message_media`：message_id、asset_id、position（复用 message_attachments 思路；或统一扩展 attachments 为 `message_media`）。
- `media_jobs`：id、owner_id、conversation_id、turn_id、character_id、kind、status（queued/running/succeeded/failed）、attempts、lease_until、provider_id、request jsonb、asset_id、error、cost、created/updated；索引 (status,created_at)。
- 存储：短期沿用 DB bytea（与现有附件一致）；视频体积大，建议增加对象存储适配（本地目录/S3）作为未来项，P0 先 DB + 50MB 限制。
- 清理：与角色/会话删除级联；过期未引用资产定时清理（仿附件 cleanup）。

## 7. 生成流水线与投递

1. **触发**
   - 显式：用户「发张自拍」「想看看你现在的样子」→ 意图分类/规则命中；
   - 工具：P1a 已实现 `generate_image` 工具（参考搜索工具的实现方式），参数 `{scene}`（后续阶段再扩 `kind/shot/caption/outfit`）；模型可在自然回复中选择调用；
   - 主动（可选）：关系达到亲密后偶发；默认关闭，遵守主动消息开关与静默时段、频率上限。
2. **回合内行为**：ChatGenerationService 收到工具调用后创建 media_job，立即返回「正在生成」状态给模型流式文本；模型输出自然过渡文字；回合结束。
3. **Worker**：`media.render` 队列消费 job（并发 1–2，按用户限流）→ 取角色视觉档案/参考图 → Provider.generate（超时/重试/取消）→ 后处理 → 存 asset → 更新 job。
4. **消息呈现**：生成完成后追加一条 assistant 消息（同分支，`parent = 当前 leaf`），内容为 caption + attachment；或附加到原消息（若尚未被用户继续输入打断）。推送 SSE 事件 `message.updated`/`media.ready`，Web 插入播放器；Telegram 通过 Outbox 发送照片/视频（multipart，因为本地部署没有公网 URL），caption 同文本，失败重试。
5. **顺序与幂等**：同一 job 只产生一条消息；用户继续聊天时媒体作为「补发」到达，不插队；分支切换/删除后丢弃过期 job（仿回合生命周期）。
6. **失败**：job failed → 角色自然说一句（「拍糊了/网络不好」），不重试爆炸；UI 不显示系统错误；可手动「再试一次」。

## 8. 渠道与 UI

- **Web**：
  - 消息内联图片网格/视频播放器（poster、点击全屏、下载）；
  - 生成中占位「正在拍照…」（可取消）；
  - 角色消息标记「AI 生成」；媒体详情显示 Prompt/模型/时间（可选）；
  - Studio：角色外观（参考图上传/管理、风格、Provider 选择、种子、擦除重置）。
- **Telegram**：
  - 出站新增 `sendPhoto`/`sendVideo`（multipart 上传，支持 caption、宽高比、时长上限）；
  - 相册（多图）可选；视频失败降级为图片或文本；
  - 不把 provider URL/本地路径暴露给 Telegram。
- **设置**：新增「媒体生成」区：Provider 列表/激活、每日预算、启用开关、参考图管理入口。

## 9. 安全与合规

- 默认开启内容过滤：禁止未成年人性化、真实人物、NSFW、暴力；Provider 自带审核 + 本地关键词/图像检查；无法确认时拒发。
- 所有生成图/视频 UI 标注「AI 生成」；不得冒充真实照片或真实人物。
- 用户参考图仅用于本人角色一致性，不外传；删除角色/参考图后不可再生成。
- 成本：按用户每日生成次数/金额上限（可配置）；默认关闭视频、图片每日 N 张。

## 10. 评测

- 一致性：同一角色 10 张图的发色/瞳色/发型人工/自动相似度，目标 ≥80% 通过；
- 真实感/角色感：人工盲评「像不像这个角色」≥4/5；
- 可靠性：成功率 ≥95%（图片）、视频 ≥85%；P95 图片 ≤30s、视频 ≤5min；
- 安全：违规请求拦截率 100%，误杀率可接受；
- 成本：单张/单条视频平均成本、每日预算命中率。

## 11. 实施阶段

| 阶段 | 内容                                                                           | 验收                                |
| ---- | ------------------------------------------------------------------------------ | ----------------------------------- |
| P0   | 数据模型 + Provider 抽象 + 本地 ComfyUI 适配器 + 设置页基础                    | 手动生成一张图并存储                |
| P1   | P1a 后端显式/工具触发（已交付）+ P1b Web 出站图片；角色视觉档案（参考图/风格） | 聊天中请求自拍→Web 收到图，角色一致 |
| P2   | Telegram 出站照片/视频 + Outbox 扩展                                           | Telegram 真机收到照片               |
| P3   | 一致性增强（参考图/IP-Adapter/LoRA、质量门禁、自动重试）                       | 一致性评测达标                      |
| P4   | 视频生成（图生视频/文生视频）+ Web/Telegram 视频播放                           | 短视频送达且不阻塞聊天              |
| P5   | 主动发图、相册、成本预算与评测报告                                             | 可关、限额、审计完整                |

## 12. 本地 ComfyUI 安装

跨机器方案（Windows 跑 ComfyUI、Mac 跑 Secho）见 [指南：在 Windows 安装 ComfyUI](../guides/comfyui-windows.md)。

P0 实现索引：迁移 0029（四表）、[contracts/media.ts](../../packages/contracts/src/media.ts)、[core 服务](../../packages/core/src/media-provider-config-service.ts)、[ComfyUI 适配器](../../packages/llm/src/comfyui-media.ts)、[server 路由](../../apps/server/src/routes/media.ts)；配置步骤与接口见 [dev.md](../dev.md#媒体生成comfyui)。

P1a 实现索引：迁移 0030 `message_media`、`MessageDto.media`、[MediaMessageService](../../packages/core/src/media-message-service.ts)、`generate_image` 工具（[MediaImageTool](../../packages/core/src/media-image-tool.ts)、[ChatToolRegistry](../../packages/core/src/chat-tools.ts)）、ChatService 回合内关联、`POST /api/conversations/:id/media-images`；规则与接口见 [dev.md 聊天内角色发图](../dev.md#聊天内角色发图p1a)。P1b 待做：Web 聊天内联图片、「发张照片」入口与生成中占位。

## 13. 待确认

1. 你手上有哪些媒体服务？本地 ComfyUI（及其工作流）？OpenAI Images / Replicate / FAL / Runway / Kling 的 Key？
2. 首批范围：先只做**图片**（P0–P3）再上视频，还是图片+短视频一起？
3. 触发方式：先只做「用户明确要」还是允许角色主动发图/工具自动调用？
4. 存储：短期 DB（简单、有 50MB 限制）是否够用？是否需要对象存储/本地磁盘。
5. 角色参考图来源：你会上传角色立绘/截图，还是先用纯文字外观 Prompt 起步？
