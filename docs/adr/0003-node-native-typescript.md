# 0003 直接用 Node 原生 TypeScript 执行，不产出构建产物

- 状态：已采纳
- 日期：2026-11-14

## 背景

内部包（`packages/*`）需要被 server、worker、web 与测试共享类型与实现。传统做法是为每个包引入 tsc/tsup 构建与 dist 产物。

## 决策

内部包直接通过 `exports`/`import` 暴露 `.ts` 源码，Node.js 24+ 原生类型擦除直接运行入口；TypeScript 只做 `tsc --noEmit` 类型检查。Web 由 Vite 构建，其余进程运行源码。

## 影响

- 单一真相源：不存在源码与构建产物两套代码，也无构建顺序问题。
- 约束：`erasableSyntaxOnly`（禁止 enum/namespace/参数属性），relative import 必须带 `.ts`/`.tsx` 扩展名；见 [tsconfig.base.json](../../tsconfig.base.json)。
- 生产镜像运行源码（[Dockerfile](../../Dockerfile)），无编译步骤；升级 Node 大版本时需复核类型擦除行为。
