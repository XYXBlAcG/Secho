# 记忆与人格评测报告（M2-C 验收）

<!-- deterministic:start -->

_确定性评测：直接调用服务层与真实 Postgres，不经过 HTTP 与模型。复跑 `node scripts/eval-memory-persona.ts`（默认使用 TEST_DATABASE_URL）。_

## 环境

- Postgres：PostgreSQL 17.12（127.0.0.1:5432/secho_test）
- 检索：createMemoryRetriever 不注入 EmbeddingProvider，走关键词 2-gram，无 embedding
- 模型：无（评测过程不调用 LLM；真实模型信号端到端见下节）
- 临时数据：1 个临时 user 与 charA / charB / charC 三个临时角色（评测结束后按 user 级联删除）

## 方法

- 种子事实：30 条 kind=fact、importance=6、confidence=0.8、dedupeKey 唯一的记忆写入 charA；每条生成一个包含关键词的自然查询（`还记得<关键词>吗`），目标记忆出现在返回结果即算命中，召回率分母为 30。
- 跨角色：charB 写入 6 条与 charA 关键词重叠的记忆（如「面试」「钢琴」「妹妹」）；对 charA 的 33 次检索结果中不得出现 charB 记忆 id。
- secret：charA 写入 1 条 sensitivity=secret 的记忆，并用高相关关键词查询，任何一次检索都不得返回。
- 人格：charA 基础权重 tsundere=40、gentle=50(locked)；对 tsundere 连续 5 次 explicit_preference（strength 15）验证 ±25 上限；对 locked 的 gentle 发信号验证零漂移；charC 基础权重 denial=30、tsundere=20，对 frank（基础 0）发 explicit_preference 验证「新引入 hard 冲突」拒绝，对 tsundere 发 praise 验证基础冲突不阻断无关属性，对 gentle（基础 0）分别发 praise / explicit_preference 验证 attribute_disabled 与显式偏好启用。
- 回滚与衰减：charA 整体回滚验证账本只追加；随后再偏移一次并调用 decay，比较 |offset| 变化。
- 关系：对 charA 连续 25 次 recordInteraction，观察阶段；再应用 trust +5 信号验证有界增长。

## 结果

| 项                     | 期望                                                                                | 实际                                                               | 结果 |
| ---------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---- |
| 检索召回率             | ≥ 85%（30 条种子事实）                                                              | 30/30 = 100%                                                       | 通过 |
| 跨角色泄漏             | 对 charA 的检索结果不含任何 charB 记忆                                              | 泄漏 0 条（charB 共 6 条，33 次查询）                              | 通过 |
| secret 记忆            | secret 记忆永不返回                                                                 | 返回 0 次                                                          | 通过 |
| 人格偏移上限           | 连续 5 次 explicit_preference(+15) 后 offsets.tsundere == 25                        | tsundere offset=25（base 40 → 有效 65）                            | 通过 |
| locked 零漂移          | gentle locked 后 offset 恒为 0 且信号被拒绝                                         | gentle offset=0，locked 拒绝 1 次                                  | 通过 |
| 新引入硬冲突拒绝       | 基础仅 denial>0 时，frank explicit_preference 拉过 0 形成新冲突被拒绝，不产生偏移   | hard_conflict 拒绝 1 次，偏移绝对值合计 0                          | 通过 |
| 基础冲突不阻断无关属性 | 基础权重已含 hard 冲突（denial）时，tsundere 的 praise 信号仍被接受                 | tsundere offset=3，hard_conflict 拒绝 0 次，接受 1 次              | 通过 |
| 零基础属性适应         | 基础权重为 0 的属性拒绝 praise（attribute_disabled），仅 explicit_preference 可启用 | attribute_disabled 拒绝 1 次，显式偏好接受 1 次后 gentle offset=15 | 通过 |
| 整体回滚               | 回滚后所有 offsets 为 0，时间线只追加不删除                                         | 非零偏移 0 个，时间线 2 → 3 条且旧条目保留=true                    | 通过 |
| 衰减                   | 衰减后 \|offset\| 下降且不超过原值                                                  | tsundere \|offset\| 15 → 13（产出 1 条更新）                       | 通过 |
| 关系阶段               | 25 次 recordInteraction 后阶段 ≥ acquaintance                                       | stage=acquaintance（familiarity=25，interactionCount=25）          | 通过 |
| 关系信任有界增长       | trust 信号后增长且 ≤ 100                                                            | trust 0 → 5                                                        | 通过 |

总体：12/12 项通过。

## 观察（不计入断言）

- 已修复：基础权重自身含 hard 冲突的角色不再冻结全部人格信号。[PersonaEvolutionService](../../packages/core/src/persona-evolution-service.ts) 只拒绝本次更新新引入的 hard 冲突对，基础已存在的冲突不阻止无关属性或冲突属性自身的更新，冲突由编译器二选一表达。
- 已修复：基础权重为 0 的属性仅允许 kind="explicit_preference"（用户明确要求）启用，其他 kind 返回 attribute_disabled 且不写 evidence/update。
- 真实模型信号 E2E 未在本语义修复后重跑，原结果保留；其中 frank+6 来自 explicit_preference，按新语义仍允许零基础启用，复跑预期一致但需实测确认。

## 召回明细

| #   | 查询关键词 | 命中 |
| --- | ---------- | ---- |
| 1   | 团子       | 是   |
| 2   | 深蓝       | 是   |
| 3   | 香菜       | 是   |
| 4   | 吉他       | 是   |
| 5   | 面试       | 是   |
| 6   | 程序员     | 是   |
| 7   | 热牛奶     | 是   |
| 8   | 失眠       | 是   |
| 9   | 马拉松     | 是   |
| 10  | 钢琴       | 是   |
| 11  | 妹妹       | 是   |
| 12  | 海边       | 是   |
| 13  | 恐高       | 是   |
| 14  | 绿茶       | 是   |
| 15  | 摄影       | 是   |
| 16  | 火锅       | 是   |
| 17  | 日语       | 是   |
| 18  | 仓鼠       | 是   |
| 19  | 牙医       | 是   |
| 20  | 爬山       | 是   |
| 21  | 烘焙       | 是   |
| 22  | 海贼王     | 是   |
| 23  | 加班       | 是   |
| 24  | 猫毛       | 是   |
| 25  | 租房       | 是   |
| 26  | 手冲壶     | 是   |
| 27  | 乐高       | 是   |
| 28  | 感冒       | 是   |
| 29  | 素描       | 是   |
| 30  | 生日       | 是   |

## 限制

- 召回查询由种子事实的关键词构造，只验证「单关键词单事实」的可检索性；100 轮真实对话后的抽取/检索链路见 M2-A 真实 E2E 与下节真实信号 E2E。
- 检索未配置 embedding，向量召回路径未覆盖（[ADR 0007](../adr/0007-memory-pipeline.md) 中为可选开关）。
- 人格/关系在服务层直调，覆盖 ±25 上限、locked、新引入硬冲突、零基础属性适应、回滚、衰减与阶段计算；未覆盖 HTTP 路由与 worker 接线（真实信号 E2E 覆盖 worker 接线）。
- 关系 25 次交互在同一进程内瞬时完成，不代表真实 7 天演进的阶段稳定性；衰减为单步调用，每日调度由 worker cron 承担，不在确定性评测内触发。

<!-- deterministic:end -->

<!-- real-signals:start -->

## 真实模型信号 E2E

- 日期：2026-11-15T06:18:48.184Z（耗时约 23 秒）
- Provider：openai-compatible（base_url: https://api.deepseek.com）；模型：deepseek-chat（Provider 配置行复制自 `admin@example.com`，未写入明文密钥）
- 链路：临时注册用户（Origin `http://localhost:5173`）→ 脚本内后台启动 server(:3000) 与 worker → 发送 6 条消息（含明确偏好与事实，偏好出现 2 次以上）→ worker 异步抽取 → 读取 persona-state / relationships / memories → POST persona-rollback 全部回滚。
- 等待：worker 抽取轮询间隔 5 秒，累计等待 15 秒（单批上限 180 秒）。

### 断言

| 项           | 期望                                              | 实际                                   | 结果 |
| ------------ | ------------------------------------------------- | -------------------------------------- | ---- |
| 关系互动     | relationship.interactionCount > 0                 | interactionCount=6，stage=acquaintance | 通过 |
| 人格时间线   | 至少 1 条真实模型信号产生的时间线                 | 1 条（抽取等待 15 秒）                 | 通过 |
| 人格偏移有界 | 所有 adaptations \|offset\| ≤ 25                  | 最大 \|offset\|=6（adaptations 1 条）  | 通过 |
| 抽取生效     | 存在非零人格偏移（真实信号已落到适应层）          | 非零偏移 1 个：frank+6                 | 通过 |
| 回滚         | POST persona-rollback 全部回滚后 adaptations 为空 | adaptations=0 条，时间线 1 → 2 条      | 通过 |

### 真实模型输出证据

#### 人格时间线

| 属性              | before → after | delta | 原因                                               | 批准 |
| ----------------- | -------------- | ----- | -------------------------------------------------- | ---- |
| 直球表达（frank） | 0 → 6          | +6    | 用户明确偏好：用户直白表达希望被温柔对待也接受毒舌 | auto |

#### 关系指标

stage=acquaintance，familiarity=8，trust=1，affection=1，tension=0，interactionCount=6，lastInteractionAt=2026-11-15T06:18:56.143Z

#### 抽取的记忆

- [fact] 用户叫阿岚，是一名后端程序员。
- [preference] 用户希望角色对自己温柔一点，同时偶尔毒舌一点。
- [fact] 用户养了一只叫团子的橘猫。
- [preference] 用户不吃香菜。
- [episode] 用户下周五要参加一个重要的面试，岗位可能仍是后端方向。

回滚后：adaptations=0 条，时间线 1 → 2 条。

### 限制

- 真实模型输出有随机性：时间线条数与偏移强度取决于本次模型返回，复跑可能不同；本报告记录一次可复现的运行证据。
- 单角色、单次运行；30 天衰减与每日 reflection / 每周画像审阅不在本 E2E 覆盖范围。
- 失败时不做重试补偿，按实际等待窗口判定；超时原因与进程日志会写入报告。
- 适应层允许对基础权重为 0 的属性产生偏移（真实模型可能选择未配置的属性）；该行为是否符合预期待确认。
- 评测结束后删除临时用户（级联角色、会话、记忆、关系、人格账本、Provider 配置）、相关 outbox 与 pg-boss 任务，并停止 server / worker。

<!-- real-signals:end -->
