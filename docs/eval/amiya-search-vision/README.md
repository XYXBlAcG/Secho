# 阿米娅、搜索与读图评测

- [横向对照](./comparison.html)：四版完整对话、已有角色回归、图片与逐步检索记录。
- [检查结论](./review.md)：采用版本、观察和仍存在的问题。
- [原始记录](./results.json)：每次请求、完整模型响应、逐步用量、工具调用、正文与来源、失败结果。
- [当前采用版本及文件哈希](./selection.json)；各版本源码位于本目录版本子目录，旧记录不覆盖。
- [运行器](../../../scripts/eval-amiya-capabilities.ts)、[预算组件](../../../scripts/eval-usage-budget.ts)、[展示生成器](../../../scripts/render-amiya-comparison.ts)。

本轮78次真实请求、335224输入与输出token，均为当前激活的OpenCode Go `deepseek-v4.1-flash`；追加上限80次、600000token。77次完成，1次同模型辅助评审只有推理消耗、无正文，返回finish_reason=length；该次10352token已计入。预算组件保留停止状态，没有自动重试或重置费用。最终结论来自对样本的人工式检查，没有成功的模型评分，也没有声称已经通过用户验收。

v1、v2、v3各运行七个场景，v4针对塔露拉、分歧和留白补测；另有原生/流式工具与读图探测、两位已有角色的回归。UI和真实Telegram操作由用户手动验收；[步骤](../../plans/2026-11-17-amiya-search-and-vision.md#手动验收)。

随机测试图保留原图及预期。`model-images/`按SHA256保存模型实际接收的图片；请求中的data URL和消息附件哈希可相互核对。测试会话使用独立测试数据库的临时用户，导出样本后清理；开发库对话没有被删除。此前[双角色评测](../character-dialogue/README.md)保持独立。
