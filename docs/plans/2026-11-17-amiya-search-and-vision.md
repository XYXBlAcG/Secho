# 阿米娅、联网搜索与图片理解

用户已确认实施。角色、模型和Web/Telegram共用的能力入口如下；实际测试及语气局限见[评测记录](../eval/amiya-search-vision/README.md)。

| 职责                         | 唯一实现入口                                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 阿米娅预设与资料范围         | [预设](../../apps/server/src/presets/amiya.ts)、[来源](../research/characters/amiya.md)                                                                                              |
| 多模态及工具协议             | companion-core（vendored，协议经 [@secho/contracts](../../packages/contracts/src/index.ts) 导出）；[分发](../../vendor/README.md)与[校验](../../scripts/verify-vendor.ts)            |
| 模型生成、调用上限与逐步记录 | [ChatGenerationService](../../packages/core/src/chat-generation.ts)、[ChatService](../../packages/core/src/chat-service.ts)                                                          |
| 搜索设置、凭据与参数         | [SearchToolService](../../packages/core/src/search-tool-service.ts)、[Exa官方MCP客户端](../../packages/llm/src/exa-search.ts)                                                        |
| 图片处理、所有权与上下文     | [附件服务](../../packages/core/src/attachment-service.ts)、[Sharp处理](../../apps/server/src/image-processor.ts)、[分支上下文](../../packages/core/src/model-context.ts)             |
| 持久化和删除                 | [Schema](../../packages/db/src/schema/chat-capabilities.ts)、[仓储](../../packages/db/src/chat-capability-repository.ts)、[迁移0024](../../packages/db/drizzle/0024_high_loners.sql) |
| Web                          | [接口](../../apps/server/src/routes/chat-capabilities.ts)、[聊天页](../../apps/web/src/pages/chat-page.tsx)、[搜索设置](../../apps/web/src/components/search-settings-section.tsx)   |
| Telegram                     | [文件下载](../../packages/telegram/src/client.ts)、[相册/说明文字收取](../../apps/server/src/telegram-gateway.ts)                                                                    |
| 过期临时上传                 | [服务生命周期](../../apps/server/src/main.ts)                                                                                                                                        |

采用[Exa官方MCP](https://exa.ai/docs/get-started/exa-mcp)的匿名有限免费入口，可选配置Exa Key。连接失败会保留失败结果，不暗中切换付费服务。[OpenCode托管搜索](https://opencode.ai/docs/console/websearch/)与Go推理凭据分开；保存的Go Key不视为搜索授权。

本轮真实测试追加额度为600000输入与输出token，最多80次模型请求，任一上限先到即停。配置必须核对为当前激活的OpenCode Go `deepseek-v4.1-flash`；[执行器](../../scripts/eval-amiya-capabilities.ts)与[预算组件](../../scripts/eval-usage-budget.ts)保留失败、逐次用量和完整原始结果。此前[双角色评测](../eval/character-dialogue/README.md)保持原样。

## 手动验收

界面操作与真实Telegram交互由用户执行，自动验证不控制电脑。

1. 新建阿米娅，确认称呼博士；问“塔露拉是不是上岛了”，查看来源及消息详情中的工具记录。应肯定已作为干员登场，不能根据寻访结束推断离岛。
2. 设置中关闭搜索后再问需核实的问题，确认不会声称刚查到结果；恢复开关，测试连接。可选保存或清除Exa Key。
3. Web发送纯图片、图文和两张不同图片，再追问第二张。确认预览可移除、颜色数字来自当前图片，消息分支切换及重新生成使用对应图片。
4. Telegram发送带说明文字的相册，再连续补充文字。应作为同一组输入理解；图片下载地址和Bot Token不会进入模型。
5. 生成期间补充消息、切换分支或删除角色，确认旧草稿不再出现；删除角色后原图片地址不可读取。

服务启动前按[开发环境](../dev.md)迁移数据库。读图和联网请求期间的草稿沿用[回合生命周期](./2026-11-16-conversation-turns-and-voice.md)。本地源码和tarball尚待代码审核与单独提交授权。
