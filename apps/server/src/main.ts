import { loadConfig } from "@chatbot/config";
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

await app.listen({ port: config.port, host: config.host });
app.log.info({ port: config.port, host: config.host }, "server 已启动");
