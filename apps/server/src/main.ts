import { loadConfig } from "@secho/config";
import { buildApp } from "./app.ts";
import { createAppContext } from "./context.ts";

const config = loadConfig();
const context = createAppContext(config);
const app = await buildApp({ config, context });

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, "server 正在关闭");
  try {
    await app.close();
    await context.close();
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, "server 关闭失败");
    process.exit(1);
  }
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});
process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

if (config.appEncryptionKey === null) {
  app.log.warn(
    "未配置 APP_ENCRYPTION_KEY，模型密钥加密使用 BETTER_AUTH_SECRET 派生；更换 BETTER_AUTH_SECRET 会导致已保存密钥不可用",
  );
}
await app.listen({ port: config.port, host: config.host });
app.log.info({ port: config.port, host: config.host }, "server 已启动");
