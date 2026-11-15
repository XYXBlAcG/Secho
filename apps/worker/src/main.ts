import { loadConfig } from "@secho/config";
import { z } from "zod";
import { PgBoss } from "pg-boss";
import { pino } from "pino";
import { createWorkerDependencies } from "./dependencies.ts";
import { dispatchOutbox } from "./outbox-dispatcher.ts";

const OUTBOX_QUEUE = "outbox.dispatch";
const MEMORY_EXTRACT_QUEUE = "memory.extract.requested";
const PERSONA_DECAY_QUEUE = "persona.decay";
const PROFILE_REVIEW_QUEUE = "profile.review";

const memoryExtractPayloadSchema = z.object({
  conversationId: z.uuid(),
  userId: z.string().min(1),
  characterId: z.uuid(),
});

const config = loadConfig();
const logger = pino({ level: config.logLevel });
const dependencies = createWorkerDependencies(config);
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
    await dependencies.close();
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, "worker 关闭失败");
    process.exit(1);
  }
}

async function publishOutboxEvent(event: { type: string; payload: Record<string, unknown> }) {
  const conversationId = event.payload.conversationId;
  await boss.send(event.type, event.payload, {
    ...(typeof conversationId === "string" ? { singletonKey: conversationId } : {}),
  });
}

async function dispatchPending(): Promise<{ dispatched: number; failed: number }> {
  const result = await dispatchOutbox({
    outbox: dependencies.outbox,
    publish: publishOutboxEvent,
    now: new Date(),
  });
  if (result.dispatched > 0 || result.failed > 0) logger.info(result, "outbox 分发完成");
  return result;
}

async function registerQueues(): Promise<void> {
  await boss.createQueue(OUTBOX_QUEUE, { retryLimit: 3, expireInSeconds: 60, retryDelay: 10 });
  await boss.createQueue(MEMORY_EXTRACT_QUEUE, {
    retryLimit: 3,
    expireInSeconds: 180,
    retryDelay: 30,
  });

  await boss.work(OUTBOX_QUEUE, { batchSize: 1 }, async () => {
    await dispatchPending();
  });

  await boss.createQueue(PERSONA_DECAY_QUEUE, { retryLimit: 2, expireInSeconds: 300 });
  await boss.work(PERSONA_DECAY_QUEUE, { batchSize: 1 }, async () => {
    const pairs = await dependencies.repositories.traits.listPairs();
    for (const pair of pairs)
      await dependencies.personaEvolution.decay(pair.userId, pair.characterId);
    logger.info({ pairs: pairs.length }, "人格衰减完成");
  });
  await boss.schedule(PERSONA_DECAY_QUEUE, "0 3 * * *", null, { tz: "UTC" });

  await boss.createQueue(PROFILE_REVIEW_QUEUE, { retryLimit: 2, expireInSeconds: 300 });
  await boss.work(PROFILE_REVIEW_QUEUE, { batchSize: 1 }, async () => {
    const pairs = await dependencies.repositories.traits.listPairs();
    let generated = 0;
    for (const pair of pairs) {
      const result = await dependencies.profileReviews.generateWeekly(pair);
      if (result.status === "generated") generated += 1;
    }
    logger.info({ pairs: pairs.length, generated }, "每周画像审阅生成完成");
  });
  await boss.schedule(PROFILE_REVIEW_QUEUE, "0 4 * * 1", null, { tz: "UTC" });

  await boss.work(MEMORY_EXTRACT_QUEUE, { batchSize: 1 }, async ([job]) => {
    const parsed = memoryExtractPayloadSchema.safeParse(job?.data);
    if (!parsed.success) {
      logger.warn({ jobId: job?.id }, "记忆抽取任务 payload 无效，跳过");
      return;
    }
    const result = await dependencies.extraction.extract(parsed.data);
    if (result.status === "extracted") {
      if (Object.values(result.relationshipSignals ?? {}).some((value) => value !== 0))
        await dependencies.relationship.applySignals(
          parsed.data.userId,
          parsed.data.characterId,
          result.relationshipSignals,
        );
      if ((result.traitSignals ?? []).length > 0)
        await dependencies.personaEvolution.applySignals(
          parsed.data.userId,
          parsed.data.characterId,
          result.traitSignals,
          [],
        );
    }
    const summary = await dependencies.summaries.autoSummarize(parsed.data);
    logger.info(
      { conversationId: parsed.data.conversationId, ...result, summaryStatus: summary.status },
      "记忆/信号抽取完成",
    );
  });

  await boss.schedule(OUTBOX_QUEUE, "* * * * *", null, { tz: "UTC" });
}

try {
  await boss.start();
  await registerQueues();
  await dispatchPending();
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
