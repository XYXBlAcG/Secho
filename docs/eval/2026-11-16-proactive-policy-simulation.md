# 主动消息策略 7 天仿真验收报告（M3 收尾）

<!-- method:start -->

- 运行时间：2026-11-16T05:22:04.316Z
- 运行方式：`pnpm eval:proactive-policy`，纯确定性仿真：不连接数据库、不调用模型，直接调用 [buildTriggerCandidates / selectCandidate](../../packages/core/src/proactive-policy.ts)，反馈口径与 worker 的 14 天聚合一致（[proactive-tick.ts](../../apps/worker/src/proactive-tick.ts)）。
- 时间轴：2026-11-16T00:00:00.000Z（周一 00:00 UTC）起，15 分钟一步 × 672 tick = 7 天。
- 默认偏好：enabled=true、frequency=normal（日上限 2 条、最小间隔 12 小时）、静默 23:00–08:00、时区 UTC、未暂停。
- 关系与用户：relationshipFit=0.76（trust 80 / familiarity 70）；记忆来源消息 36 小时前（memory_followup 窗口 1–3 天）；最后用户消息 3 天前且已回复（≥48 小时沉默，reconnect 候选可用）；用户不回复主动消息，发送只更新 lastSentAt、日计数与 lastProactiveKind。
- 场景：基准 672 tick；暂停窗口（周三 00:00–周四 00:00 UTC）；关闭（enabled=false）；反馈对照（用户保持近期互动、无记忆，候选只剩 greeting，对比 greeting dislike=2）。

<!-- method:end -->

<!-- timeline:start -->

| 日期       | 星期 | 发送次数 | 发送 kind                      | 静默跳过 | 其他跳过 |
| ---------- | ---- | -------- | ------------------------------ | -------- | -------- |
| 2026-11-16 | 周一 | 2        | memory_followup×2              | 36       | 58       |
| 2026-11-17 | 周二 | 1        | memory_followup×1              | 36       | 59       |
| 2026-11-18 | 周三 | 1        | reconnect×1                    | 36       | 59       |
| 2026-11-19 | 周四 | 1        | reconnect×1                    | 36       | 59       |
| 2026-11-20 | 周五 | 1        | reconnect×1                    | 36       | 59       |
| 2026-11-21 | 周六 | 1        | reconnect×1                    | 36       | 59       |
| 2026-11-22 | 周日 | 1        | reconnect×1                    | 36       | 59       |
| 合计       | 7 天 | 8        | memory_followup×3、reconnect×5 | 252      | 412      |

<!-- timeline:end -->

<!-- feedback:start -->

- 注入：`kindDislikes = { greeting: 2 }`；greeting 评分 0.6 × (0.5 + 0.5 × 0.76) = 0.528，减 0.15 × 2 = 0.30 后为 0.228 < 阈值 0.5。

| 场景                          | greeting 发送数 | 反馈降频拒绝 | 示例原因                                                                      |
| ----------------------------- | --------------- | ------------ | ----------------------------------------------------------------------------- |
| 近期互动（无 dislike）        | 7               | 0            | 早间问候（本地时间 8 点）；评分 0.528（关系亲和 0.76，24 小时内已发 0 条）    |
| 近期互动 + greeting dislike=2 | 0               | 140          | 近期同类主动消息反馈不佳，已降频（候选 greeting 评分 0.228 低于推荐阈值 0.5） |

- 注入后 greeting 发送数 7 → 0，拒绝原因出现「近期同类主动消息反馈不佳，已降频」，反馈降频生效。

<!-- feedback:end -->

<!-- assertions:start -->

| 项                             | 期望                                    | 实际                                            | 结果 |
| ------------------------------ | --------------------------------------- | ----------------------------------------------- | ---- |
| 日发送上限                     | 每天发送 ≤ 2 条（normal 频率）          | 最多 2 条/天                                    | 通过 |
| 最小发送间隔                   | 相邻发送间隔 ≥ 12 小时                  | 12.0 小时                                       | 通过 |
| 静默时段不发送                 | 23:00–08:00（UTC）0 发送                | 全部场景静默内发送 0 条                         | 通过 |
| 7 天总发送量                   | > 0 且 ≤ 14 条                          | 基准发送 8 条（memory_followup×3、reconnect×5） | 通过 |
| 同一 tick 不重复发送           | 每个 tick 最多 1 条                     | 重复 tick 0 个                                  | 通过 |
| 候选覆盖                       | 基准出现 memory_followup 与 reconnect   | 覆盖 memory_followup、reconnect                 | 通过 |
| 暂停窗口抑制                   | 暂停窗口内 0 发送                       | 暂停窗口内 0 条（基准同窗口 1 条）              | 通过 |
| 关闭后不发送                   | enabled=false 全天 0 发送且理由为已关闭 | 发送 0 条，理由「主动消息已关闭」               | 通过 |
| 反馈降频（greeting dislike=2） | greeting 发送数下降且拒绝原因含反馈降频 | greeting 7 → 0 条，降频拒绝 140 次              | 通过 |
| 决策原因可读                   | 接受与拒绝都带非空中文 reason           | 检查 3360 条决策，空原因 0 条                   | 通过 |

<!-- assertions:end -->

<!-- limits:start -->

- 仿真只覆盖纯策略函数；worker 的仓储读取、真实生成、Outbox 投递与数据库行为由 [tick 单测](../../apps/worker/src/proactive-tick.test.ts)、[Proactive Postgres 集成](../../packages/db/src/proactive-repository.integration.test.ts) 与 [真实 E2E](./2026-11-16-proactive-e2e.md) 覆盖。
- 固定 UTC 时区与 normal 频率；low/high 频率、跨时区与 DST 由策略单测覆盖映射与静默边界，不在本仿真重复。
- relationshipFit 固定 0.76；用户行为只有「完全沉默」与「持续近期互动」两种合成画像，不代表真实用户分布。
- dislike 为注入值，只验证反馈降频的评分与拒绝语义，不代表真实反馈分布或打扰率。
- 断言基于注入后的确定性结果；策略阈值、候选 baseScore 或频率参数变化会同步改变时间线与断言，需要按失败项重新评审。

<!-- limits:end -->
