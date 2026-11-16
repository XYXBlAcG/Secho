# 主动对话 worker 真实 E2E 报告（M3 验收）

<!-- setup:start -->

- 运行时间：2026-11-16T03:20:03.225Z
- 数据库：127.0.0.1:5432/secho（开发库，脚本自建临时用户并在结束时级联删除）
- Provider：openai-compatible（base_url: https://api.deepseek.com），模型 deepseek-chat
- 运行方式：`pnpm eval:proactive` 直接调用生产 repositories / ProactiveMessageService / runProactiveTick，不启动 server 与 worker 进程
- 候选用临时用户的 3 天前会话与 2 天前 episode 记忆构造，命中 memory_followup 优先于 reconnect
- tick 策略与投递规则见 [docs/dev.md](../../docs/dev.md) 的「主动消息 worker」小节；实现见 [apps/worker/src/proactive-tick.ts](../../apps/worker/src/proactive-tick.ts)

<!-- setup:end -->

<!-- cases:start -->

| 项                          | 期望                                                                | 实际                                                                                                                                              | 结果 |
| --------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| tick 接受候选并生成         | attempted=1、sent=1、failed=0                                       | attempted=1、sent=1、skipped=0、failed=0                                                                                                          | 通过 |
| 会话落库主动 assistant 消息 | proactive_trigger_id 非空、senderType=character                     | senderType=character、triggerId=01a1e25e-6c92-74c5-886a-5d860b472760                                                                              | 通过 |
| 消息为活跃分支末端          | parentId=原活跃末端、会话 activeLeaf=新消息                         | parentId=01a1e25e-6c68-77d0-a691-7e760eddcd12、activeLeaf=01a1e25e-708d-7431-9fd4-061a7c345d91                                                    | 通过 |
| trigger 状态与发送时间      | status=sent、sentAt 非空、messageId 关联                            | status=sent、sentAt=2026-11-16T03:20:01.400Z、messageId=01a1e25e-708d-7431-9fd4-061a7c345d91                                                      | 通过 |
| 候选原因可解释              | trigger.reason 非空且 score≥0.5                                     | kind=memory_followup、score=0.711、reason=记忆回访：用户提到最近在准备一场重要考试，压力有点大。；评分 0.711（关系亲和 0.58，24 小时内已发 0 条） | 通过 |
| 消息内容净化                | 非空、无括号动作、无协议标记、无引号包裹                            | 长度 30，括号=false，协议=false，引号=false                                                                                                       | 通过 |
| 关闭后不发送                | 消息数不变、sent=0                                                  | 消息 3→3、sent=0、attempted=0                                                                                                                     | 通过 |
| 关闭理由写入 skipped 审计   | status=skipped、reason 含「关闭」                                   | status=skipped、reason=主动消息已关闭                                                                                                             | 通过 |
| 静默时段不发送              | 消息数不变、sent=0                                                  | 消息 3→3、sent=0                                                                                                                                  | 通过 |
| 静默理由写入 skipped 审计   | status=skipped、reason 含「静默」（窗口 11:00-12:00 Asia/Shanghai） | status=skipped、reason=当前处于静默时段 11:00-12:00                                                                                               | 通过 |
| 解除静默后恢复发送          | 再次生成 1 条主动消息                                               | sent=1、attempted=1、模型累计 2 次                                                                                                                | 通过 |
| 模型调用次数受限            | ≤ 6 次真实模型调用                                                  | 2 次                                                                                                                                              | 通过 |

<!-- cases:end -->

<!-- samples:start -->

- trigger：kind `memory_followup`、score 0.711
- reason：记忆回访：用户提到最近在准备一场重要考试，压力有点大。；评分 0.711（关系亲和 0.58，24 小时内已发 0 条）
- 主动消息（已净化、会话内唯一一条 assistant）：还没睡吧？书看到一半想起你最近考试，别熬太晚……我随口说的。
- 消息内容长度：30
- 生成时活跃分支消息数：3
- 静默窗口：11:00-12:00（Asia/Shanghai）
- skipped 审计原因：主动消息已关闭；当前处于静默时段 11:00-12:00
- tick 汇总：pairs=1 attempted=1 sent=1 skipped=0 failed=0；pairs=1 attempted=0 sent=0 skipped=1 failed=0；pairs=1 attempted=0 sent=0 skipped=1 failed=0；pairs=1 attempted=1 sent=1 skipped=0 failed=0
- 真实模型调用：2 次（上限 6）

<!-- samples:end -->

<!-- limits:start -->

- 候选发现仅在 E2E 中包装为临时用户范围内，避免触碰开发库中的历史账号会话；生产 `main.ts` 使用全量 `listRecentlyActive(200)`，其余生成、写入、Telegram Outbox 与状态流转均为生产实现。
- 未启动 server 与 worker 进程：pg-boss 定时触发、Web UI 展示、Telegram Bot 实际下发未在本次脚本中验证；Telegram 绑定投递由 [apps/worker/src/proactive-tick.test.ts](../../apps/worker/src/proactive-tick.test.ts) 的 Outbox 分段用例与真实 Postgres Outbox 仓储集成覆盖。
- 只覆盖 low/normal/high 中的 high 频率与默认静默窗口；7 天连续 tick 的长期合规由单测的策略边界与后续产品验收覆盖。
- 真实模型输出存在随机性：断言只检查结构、净化与状态，不评判文案质量；单次运行约 2 次模型调用。

<!-- limits:end -->
