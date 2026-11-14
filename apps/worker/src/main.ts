import { loadConfig } from "@chatbot/config";
import { PgBoss } from "pg-boss";
import { pino } from "pino";

const config = loadConfig();
const logger = pino({ level: config.logLevel });
const boss = new PgBoss({ connectionString: config.databaseUrl, schema: "pgboss" });

boss.on("error", (error) => {
  logger.error({ err: error }, "worker 队列错误");
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "worker 正在关闭");
  try {
    await boss.stop();
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, "worker 关闭失败");
    process.exit(1);
  }
}

try {
  await boss.start();
} catch (error) {
  logger.error({ err: error }, "worker 启动失败");
  process.exit(1);
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});
process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

logger.info({ schema: "pgboss" }, "worker 已启动");
