# 0006 模型凭据在 Web 内配置，服务端加密存储

- 状态：已采纳
- 日期：2026-11-14

## 背景

早期模型 Provider 由服务端环境变量配置，用户需要手改 `.env.local` 才能接入真实模型，多用户场景下也无法各自使用自己的 Key。[计划 3.11](../plan.md) 已要求密钥加密存储、只在服务端解密、日志脱敏。

## 决策

- 每个用户可在 Web 设置页配置自己的 Provider（OpenAI 兼容 / Ollama / fake）、Base URL、模型与 API Key；未配置时回退到服务端环境变量默认值。
- API Key 用 **AES-256-GCM** 加密后存 `llm_provider_settings.api_key_ciphertext`；密钥由 `APP_ENCRYPTION_KEY` 经 HKDF-SHA256 派生；未配置 `APP_ENCRYPTION_KEY` 时从 `BETTER_AUTH_SECRET` 派生并记录启动警告。
- 前端与 API 永不返回明文 Key，只返回 `hasApiKey` 与末 4 位 hint；Key 仅在服务端为该用户构建 Provider 时解密。
- Base URL 仅允许 http/https，远程地址强制 HTTPS（localhost/127.0.0.1 允许 http 以便本地 Ollama）；错误信息中会剔除 Key 片段。
- 读取与写入按登录用户隔离；连接测试接口不落库。

## 影响

- 用户不再需要改服务器环境变量即可使用真实模型；运营方仍可用环境变量提供默认 Provider。
- 更换 `BETTER_AUTH_SECRET`（而未显式配置 `APP_ENCRYPTION_KEY`）会导致已保存 Key 无法解密，接口返回可解释错误并要求重新保存；生产环境建议显式配置 `APP_ENCRYPTION_KEY` 并备份。
- 静态加密依赖服务器密钥安全；数据库泄露不直接暴露 Key。传输层安全由部署强制 HTTPS（见 [dev.md](../dev.md)）。
- 后续如需团队共享/组织级 Provider，再引入 scope 与权限模型（另行 ADR）。
