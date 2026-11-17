# 连续消息、角色删除与人物表达

实现入口与验收索引。检索服务继续由用户另定。

## 实现入口

| 范围                             | 唯一入口                                                                                                                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 语义分段与发送时间               | [chat-delivery.ts](../../packages/contracts/src/chat-delivery.ts)、[telegram-delivery.ts](../../packages/core/src/telegram-delivery.ts)                                                |
| 输入收取、等待、幂等、租约与失效 | [ChatTurnCoordinator](../../packages/core/src/chat-turn-coordinator.ts)                                                                                                                |
| 生成、用量与公开提交             | [ChatService](../../packages/core/src/chat-service.ts)                                                                                                                                 |
| 持久化调度                       | [ChatTurnRepository](../../packages/db/src/chat-turn-repository.ts)、[ChatTurnRunner](../../apps/server/src/chat-turn-runner.ts)                                                       |
| Web 收取与回复查询               | [聊天路由](../../apps/server/src/routes/chat.ts)、[聊天页](../../apps/web/src/pages/chat-page.tsx)                                                                                     |
| Telegram 收取与外发              | [TelegramGateway](../../apps/server/src/telegram-gateway.ts)、[外发仓储](../../packages/db/src/telegram-gateway-repository.ts)                                                         |
| 角色暂存状态                     | [协议](../../packages/contracts/src/role-state.ts)、[分支与有效期](../../packages/core/src/role-state.ts)                                                                              |
| 交流原则与人物语言               | [编排器](../../packages/llm/src/composer.ts)、[通用属性](../../packages/attributes/src/seed/general.ts)、[预设](../../apps/server/src/presets/index.ts)                                |
| 删除人物                         | [CharacterService](../../packages/core/src/character-service.ts)、[仓储](../../packages/db/src/repositories.ts)、[删除按钮](../../apps/web/src/components/delete-character-button.tsx) |
| 数据库变更                       | [迁移](../../packages/db/drizzle)、[会话结构](../../packages/db/src/schema/conversations.ts)、[外发结构](../../packages/db/src/schema/telegram.ts)                                     |

## 产品决策

- 保留每条用户输入的原文和顺序；把短时间内的补充合并理解，允许对结束语不再回复。
- 尚未公开的草稿可以因新输入失效；已公开的回复保留在历史中，新输入进入下一回合。
- 角色暂存的是简短的虚构打算；跟随分支，有来源和有效期，不写入用户记忆或公开台词。
- 直率可以有留白，毒舌可以保留锋芒；通过具体的连续对话示范表达，不使用禁词替换。
- 黑仪面对阿良良木，杏菜面对温水。杏菜的食欲及自然转到吃饭的话题继续保留。
- 删除角色实例及其应用内关联数据；内置预设目录可继续使用。确认只出现一次。
- 既有自定义角色版本继续保存；预设与会话绑定版本的区别见[开发说明](../dev.md)。

## 验证

- [核心回合测试](../../packages/core/src/chat-turns.test.ts)：合并、过期回复、等待、状态有效期、重新生成、显式重试。
- [数据库集成](../../packages/db/src/chat-turns.integration.test.ts)：并发收取、重启恢复、分支切换与完整删除。
- [HTTP 集成](../../apps/server/src/chat-turns.integration.test.ts)：接收与生成分离、真实 HTTP 模型桩取消、状态隔离及权限。
- [Telegram 与核心联合测试](../../apps/server/src/telegram-gateway.test.ts)、[数据库发送顺序测试](../../packages/db/src/telegram-delivery.integration.test.ts)。
- [原始对话与各版对照](../eval/character-dialogue/comparison.html)、[评测说明与手动步骤](../eval/character-dialogue/review.md)。

数据库迁移、相关自动测试和 Web 构建用于程序验证。页面点击与真实 Telegram 交互由用户手动验收，不进行界面自动操作。真实模型配置、调用上限及累计用量以[执行入口](../../scripts/eval-chat-naturalness.ts)、[计量器](../../scripts/eval-usage-budget.ts)和[原始结果](../eval/character-dialogue/results.json)为准。
