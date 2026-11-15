# 审核问题修复跟踪（2026-11-15）

来源：[项目审核](./2026-11-15-project-audit.md)。本文件只记录状态与决策索引，实现细节以代码与测试为准。

## 已修复（本轮）

| 编号              | 状态   | 修复要点                                                                                                                         | 回归覆盖                                          |
| ----------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| R01 测试库清空    | 修复中 | 集成测试强制显式 `TEST_DATABASE_URL`，库名必须以 `_test` 结尾，拒绝与业务库相同；迁移/清库前失败                                 | `test/database-safety.test.ts` + 缺变量时快速失败 |
| R02 Telegram 权限 | 已修复 | 实例级 Bot 配置仅管理员（`users.role=admin`，`ADMIN_EMAILS` 引导 + `pnpm admin:grant`）；用户管理自己的绑定                      | 新 security 集成测试（普通用户 403）              |
| R03 Provider SSRF | 已修复 | 用户可配置 Base URL 默认拒绝私网/回环/本地域名（Ollama 本地例外），DNS 解析 + 禁止重定向；部署开关 `LLM_ALLOW_PRIVATE_BASE_URLS` | 单测覆盖地址矩阵                                  |
| R04 PNG 解压边界  | 修复中 | 先按关键字过滤再解压；`maxOutputLength` + 单块/累计/文本上限                                                                     | 压缩炸弹/无关块测试                               |
| R05 抽取积压      | 修复中 | 从游标按最旧批次顺序消费，单次多批，游标按批推进                                                                                 | 20 条积压/停机恢复/跨窗口                         |
| R07 版本快照      | 修复中 | 新版本继承世界书与 sourceCard 扩展；导出从版本快照派生                                                                           | 导入→改权重→新版本→导出回归                       |
| R08 Docker        | 修复中 | 安装层包含 vendor tarball 与全部 workspace 清单；CI 增加镜像构建                                                                 | Dockerfile 构建/文件集合复现                      |
| R10 记忆重写      | 修复中 | 内容变更重建 dedupeKey、失效/重建 embedding                                                                                      | 更新后键/向量断言                                 |
| R12 SSE 取消      | 修复中 | 绑定响应连接关闭，区分完成/提前断开                                                                                              | 真实 HTTP 断连测试                                |
| R13 投影截断      | 修复中 | 偏移改为仓储全量聚合，时间线仍分页                                                                                               | 500+ 事件长期序列                                 |
| R14 Prompt 预算   | 修复中 | 当前输入计入统一预算，快照反映完整请求                                                                                           | 大输入 + 小上下文断言                             |
| R15 会话隔离      | 修复中 | 检索携带 conversationId；character_user 全局、conversation 仅当前会话                                                            | scope 矩阵测试                                    |

## 已修复（补充）

- R05/R10/R12/R13/R14/R15 已按上表落地；回归见各修复说明与测试。

### 派生控制（R06/R09/R11）

| 编号             | 状态   | 修复要点                                                                                                                               | 回归覆盖                                                                 |
| ---------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| R06 抽取处理单元 | 已修复 | `memory_extraction_runs`（迁移 `0010`）；抽取只写 pending run，worker 单事务重放关系/人格信号并推进游标                                | `packages/memory/src/extraction-run.test.ts`、worker 重试幂等            |
| R09 敏感级别传播 | 已修复 | 派生敏感度=来源最大值；summary/reflection 写 `memory_derivations`；ProfileReview 记录 `sensitivity` 并从 `memoryIds` 继承              | `packages/memory/src/derivation.test.ts`、检索 secret 过滤、db 集成      |
| R11 派生依赖失效 | 已修复 | `memory_derivations`（迁移 `0011`）+ `profile_reviews.invalidated_at`；删除/纠正源记忆同一用例失效整条派生链与待审阅画像（不物理删除） | `packages/core/src/memory-service.test.ts`、派生链、db 级联/失效集成测试 |

设计与排查细节见 [记忆派生控制设计](./2026-11-15-memory-derivation-design.md)。

## 依赖公告

- esbuild 0.18.20 中危（GHSA-67mh-4wv8-2f99）：来自 better-auth → drizzle-kit → esm-loader 可选链；确认运行路径后再决定是否升级上游，不做全局 override（见 audit 依赖公告）。
