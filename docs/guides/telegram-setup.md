# 指南：配置 Telegram，让角色在手机上和您聊天

本指南从零开始：创建 Bot → 保存 Token → 绑定账号 → 开始聊天；并说明贴纸、主动消息与常见故障。
所有敏感信息（BotFather Token、模型 API Key）都由您**本人在 Web 设置页填写**，不要发到聊天或提交进仓库。

## 0. 前置条件

1. 本地项目已能启动：`pnpm dev`（Web 5173、API 3000、worker 同进程组）。参见 [开发环境](../dev.md)。
2. 已配置一个可用的模型 Provider（否则只有 fake 演示回复）：Web → **设置 → 模型 → Provider**，填 Base URL / 模型 / API Key（OpenCode Go 可一键预填）。保存后可用「测试连接」验证。
3. 您的 Web 账号是**实例管理员**：Bot Token 属于全站单例配置，只有管理员可保存。

### 把自己设为管理员（二选一）

- 在项目根 `.env.local` 增加一行后重启 `pnpm dev`：
  ```env
  ADMIN_EMAILS=你的注册邮箱@example.com
  ```
  启动时会把该邮箱账号提升为 `admin`（幂等，只提升已存在的账号）。
- 或执行一次（需已注册）：
  ```bash
  pnpm admin:grant 你的注册邮箱@example.com
  ```

> 普通用户不能修改 Bot Token，但仍可以生成绑定码、绑定/解绑自己的 Telegram，正常聊天。

## 1. 在 Telegram 创建机器人

1. Telegram 搜索 **@BotFather** → 发送 `/newbot`。
2. 依次设置显示名与用户名（用户名必须以 `bot` 结尾，例如 `secho_you_bot`）。
3. BotFather 返回一串 Token，形如 `123456789:AAE...`。**只复制，不要发给任何人**；如疑似泄露，在 BotFather 用 `/revoke` 重置。
4. 可选：`/setdescription`、`/setuserpic` 美化资料，不影响聊天。
5. 给 Bot 发一条消息（或点 Start）——Telegram 规定机器人不能主动给从未启动过它的用户发消息。

## 2. 在 Web 保存 Token

1. 打开 Web → **设置页** → 「Telegram」区。
2. 把 Token 粘贴到「Bot Token」密码框 → 保存。
3. 成功后页面只显示「已保存 …末四位」，不会回显明文；服务端加密存储。
4. 保存后服务端会自动开始 long polling（无需公网地址/Webhook）。日志出现：
   - `Telegram long polling 网关已启动`
   - `已检测到 Telegram Bot Token，开始 long polling`

> 想关闭轮询：`.env.local` 设置 `TELEGRAM_POLLING_ENABLED=false` 后重启（一般不需要）。

### 网络受限（需要代理）时

如果日志出现 `Telegram long polling 网络不可达` / `网络请求失败`，通常是访问 `api.telegram.org` 受限。配置代理后再重启 `pnpm dev`：

```env
# .env.local（http/https 代理地址；按你本地代理软件的实际端口修改）
TELEGRAM_PROXY_URL=http://127.0.0.1:7890
```

- 优先级：`TELEGRAM_PROXY_URL` → `HTTPS_PROXY` → `HTTP_PROXY`；只支持 **http/https 代理**（需支持 HTTPS CONNECT）。
- 修改环境变量后必须重启 `pnpm dev`；保存 Bot Token 本身不需要重启。
- 验证代理是否可用（不会暴露 Token）：
  ```bash
  curl -x http://127.0.0.1:7890 -s -o /dev/null -w "%{http_code}\n" https://api.telegram.org
  ```
  能返回 200/404 之类的 HTTP 状态即代理连通。
- 仅 Telegram 流量使用该代理，模型 Provider 请求不受影响（模型仍走其自有网络）。
- 常见代理端口：Clash `7890`、v2rayN `10809`、Surge `6152`；请以本机软件设置为准。

> 如果这个 Bot 之前配置过 Webhook，Telegram 会拒绝 getUpdates（409）：在浏览器打开 `https://api.telegram.org/bot<你的Token>/deleteWebhook` 删除后即可（Token 只在本机浏览器使用）。

## 3. 绑定 Telegram 与 Web 账号

1. 回到 Web 设置页 Telegram 区 →「生成绑定码」。
2. 页面显示 6 位大写字母数字，10 分钟内有效（未过期的码会复用，过期/使用后重新生成）。
3. 在 Telegram 私聊里向你的 Bot 发送：
   ```
   /start 绑定码
   ```
   例：`/start AB3D7K`。
4. 收到「绑定成功，你们最近的对话已接上」即完成。设置页「已绑定」列表会显示该会话，可随时解绑。
5. 一个 Web 账号可绑定多个 Telegram 私聊；一个私聊同一时间只属于一个账号。

## 4. 开始聊天

- 绑定后直接发文字即可。首次使用前请在 Web 创建一个角色并开始一次对话（生成会话）；未创建时会提示「先用 /new <角色序号> 开始新对话」。
- 消息默认进入你**最近一次**的会话；也可显式选择：

| 命令              | 作用                                    |
| ----------------- | --------------------------------------- |
| `/characters`     | 列出你的角色与序号（`← 当前会话` 标记） |
| `/chat`           | 列出最近会话与序号                      |
| `/chat <序号>`    | 切换到指定会话                          |
| `/new <角色序号>` | 和该角色开始一个新对话并切换过去        |
| `/who`            | 查看当前在跟谁聊天                      |
| `/help`           | 查看命令                                |
| `/unbind`         | 解除当前 Telegram 与 Web 账号的绑定     |

- 仅处理**私聊**文字消息；群聊、其他机器人与非文字消息会被忽略。
- 同一会话同一时间只能有一个回合生成（Web 与 Telegram 共享锁）；并发时 Bot 会回复「对方正在回复，请稍候」。
- 回复像真人发消息：可能分成 2–4 条短消息连发，先显示「正在输入…」，自动去掉括号动作/旁白；不存在的内容不会伪造。
- Web 与 Telegram 是**同一个会话**：手机上的聊天在 Web 聊天记录里也能看到与继续。

## 5. 可选：贴纸与大表情

- 不配置任何贴纸包也能聊天，只是不会发 Telegram 贴纸（Web 端会用 emoji 兜底展示贴纸意图）。
- 想让它发真实贴纸：
  1. 用 **@Stickers** 创建贴纸包（`/newpack`），或直接使用现成的公开贴纸集；记下短名（形如 `t.me/addstickers/<短名>` 里的 `<短名>`）。
  2. 两种配置方式（可叠加，**角色优先、全局兜底**）：
     - 全局：`.env.local` 设 `TELEGRAM_STICKER_PACK=<短名>` 后重启 `pnpm dev`；
     - 角色级：Web → Studio → 深度资料 → 贴纸包，填 1–3 个短名（同名包可被多个角色复用）。
  3. 发送时按「角色 stickerPacks 顺序 → 全局包」查找 emoji→贴纸映射；某个包缺失该表情会继续尝试下一个包，全部缺失则跳过贴纸、文本照常发送。
- 每轮最多 2 条贴纸（按文件去重），排在文字消息之后；失败会自动重试（Outbox 退避），不影响文字。

## 6. 主动消息（可选）

- 绑定 Telegram 后，角色也会在合适时机主动发消息（worker 每 5 分钟评估一次；有 Telegram 绑定则推送到 Telegram，同时写入 Web 会话）。
- 控制入口：Web 聊天页 →「主动消息」面板：开关、频率（少/正常/多）、静默时段（本地时区）、暂停 24h/7d；最近触发记录可查看「为什么发/为什么没发」。
- 每条主动消息在 Web 聊天气泡下有「有用 / 打扰」反馈；近 14 天同类「打扰」会降低该类型主动消息频率。
- 需要 worker 在运行（`pnpm dev` 已包含）；静默时段内不会发送。

## 7. 常见问题排查

| 现象                                  | 原因与处理                                                                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 保存 Token 返回 403「需要管理员权限」 | 当前账号不是管理员。按第 0 节设置 `ADMIN_EMAILS` 后重启，或执行 `pnpm admin:grant 邮箱`。                                                                                                                                       |
| 保存成功但 Bot 不回消息               | ① 确认 `pnpm dev` 的 server 日志有「已检测到 Telegram Bot Token，开始 long polling」；② 确认已绑定（`/start 绑定码`）；③ 确认给 Bot 发的是私聊文字；④ 检查服务端日志是否有 401/403（Token 无效，去 BotFather 重置后重新保存）。 |
| 日志出现 409 / Bot 反复无响应         | 该 Bot 仍有 Webhook（可能被其他工具设置过）。本机浏览器访问 `https://api.telegram.org/bot<你的Token>/deleteWebhook` 后等待几秒，再发消息。                                                                                      |
| 绑定码无效/过期                       | 重新在 Web 生成绑定码（10 分钟有效），发送 `/start 新码`。                                                                                                                                                                      |
| Web 改了角色，Telegram 还在和旧角色聊 | Telegram 记住的是「活跃会话」；发送 `/characters` 查看、`/new <序号>` 开启新对话。                                                                                                                                              |
| 回复非常慢或没有回复                  | 检查 Provider 是否可用（Web 设置页测试连接）、是否命中并发锁（`/help` 后重试）、worker/server 是否在运行。                                                                                                                      |
| 想暂停 Telegram                       | 设置页「解绑」或 Web 主动消息面板关闭；Bot Token 可清除（管理员）。                                                                                                                                                             |
| 换了一个 Bot                          | 旧 Bot 的绑定仍保存在旧 Bot 下；新 Bot 需要重新 `/start` 绑定。                                                                                                                                                                 |

## 8. 安全与注意事项

- Bot Token 仅管理员可见/可改；服务端 AES-256-GCM 加密、日志脱敏、不回显明文。泄露请立刻在 BotFather `/revoke`，并在设置页保存新 Token。
- 模型 API Key 同样只在 Web 设置页填写，不要写进 `.env.local` 后提交仓库。
- 单实例部署：long polling 只应由一个网关实例运行；多实例需要额外租约（当前未实现），否则会出现抢消息。
- 生产环境建议配置 `TELEGRAM_POLLING_ENABLED=true`、HTTPS 域名与备份；Webhook 模式当前未实现，统一使用 long polling。
