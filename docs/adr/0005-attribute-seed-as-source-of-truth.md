# 0005 属性内容以代码内 seed 为唯一来源，暂不落数据库表

- 状态：已采纳
- 日期：2026-11-14

## 背景

[计划 2.4.1](../plan.md) 提出属性定义用 "seed JSON + 数据库表" 管理，便于版本化与用户自定义。M1 范围只包含内置属性与滑杆，暂无用户自定义属性的入口；属性内容由项目维护者长期迭代，需要便于 review、diff 与批量修改的维护面。

## 决策

属性目录以 TypeScript seed 文件为唯一来源（[packages/attributes/src/seed](../../packages/attributes/src/seed)），由 Zod schema 做类型与内容校验（[contracts](../../packages/contracts/src/attributes.ts)），启动时聚合校验（[curated.ts](../../packages/attributes/src/curated.ts)），运行期只读内存目录。暂不建 `attribute_definitions` 表。

## 影响

- 内容与代码同仓、同 review 流程，单一真相源；不会出现 DB 与 seed 两份定义漂移的问题。
- 修改属性后需要重启服务生效；内容校验失败会导致启动失败（fail fast）。
- 等 M1 之后实现"用户自定义属性"时，再引入 DB 表与同步策略；届时 curated 内容仍由 seed 发布，用户扩展写 DB，二者合并读取。届时需要新的 ADR 记录合并规则。
