# 文档索引

- [Secho 实施计划](./plan.md)：产品定位、架构、数据模型、里程碑与验收的唯一计划源。
- [开发环境](./dev.md)：本地依赖、配置、启动、测试、Docker Compose 与模型 Provider。
- [ADR 0001](./adr/0001-integration-tests-real-postgres.md)：M0 集成测试直接使用真实 Postgres。
- [ADR 0002](./adr/0002-companion-core-streaming.md)：共享内核 v0.2.0 的可选流式能力。
- [ADR 0003](./adr/0003-node-native-typescript.md)：内部包直接以 Node 原生 TypeScript 运行。
- [ADR 0004](./adr/0004-vendored-companion-core.md)：共享内核以 vendored tarball 分发并做 CI 校验。
- [ADR 0005](./adr/0005-attribute-seed-as-source-of-truth.md)：属性内容以 seed 为唯一来源，暂不落 DB。
- [ADR 0006](./adr/0006-model-credentials.md)：模型凭据在 Web 内配置、服务端 AES-256-GCM 加密存储。
