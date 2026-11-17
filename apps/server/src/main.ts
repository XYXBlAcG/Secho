import { loadConfig } from "@secho/config";
import { createIdGenerator } from "@secho/core";
import { createTelegramClient } from "@secho/telegram";
import { buildApp } from "./app.ts";
import { createAppContext } from "./context.ts";
import { promoteConfiguredAdmins } from "./instance-admin.ts";
import { ChatTurnRunner } from "./chat-turn-runner.ts";
import { TelegramGateway } from "./telegram-gateway.ts";

const config = loadConfig();
const context = createAppContext(config);
const promotedAdmins = await promoteConfiguredAdmins(context.database.pool, config.adminEmails);
const app = await buildApp({ config, context });
if (promotedAdmins > 0) app.log.info({ count: promotedAdmins }, "已按 ADMIN_EMAILS 提升实例管理员");
const telegramGateway = config.telegramPollingEnabled
  ? new TelegramGateway({
      getToken: () => context.services.telegramSettings.getToken(),
      linkService: context.services.telegramLinks,
      characterService: context.services.characters,
      conversationService: context.services.conversations,
      chat: context.services.chat,
      attachments: context.services.attachments,
      conversations: context.repositories.conversations,
      reliability: context.repositories.telegramGateway,
      ids: createIdGenerator(),
      logger: app.log,
      clientFactory: (token) => createTelegramClient({ token, proxyUrl: config.telegramProxyUrl }),
      stickerPack: config.telegramStickerPack,
    })
  : null;

const chatTurns = new ChatTurnRunner(context.services.chat, (error) =>
  app.log.error({ err: error }, "对话回合处理失败"),
);

await context.services.attachments.cleanup();
const attachmentCleanup = setInterval(() => {
  void context.services.attachments
    .cleanup()
    .catch((error) => app.log.error({ err: error }, "临时图片清理失败"));
}, 3600000);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(attachmentCleanup);
  app.log.info({ signal }, "server 正在关闭");
  try {
    await chatTurns.stop();
    await telegramGateway?.stop();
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
chatTurns.start();
telegramGateway?.start();
app.log.info({ port: config.port, host: config.host }, "server 已启动");
