import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "./client.ts";
import { PostgresTelegramGatewayRepository } from "./telegram-gateway-repository.ts";
import { buildTelegramReplyMessages } from "@secho/core";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";

let database: DatabaseHandle;
const ids: string[] = [];
const now = new Date("2026-11-16T00:00:00Z");
beforeAll(() => {
  database = createDatabase(resolveTestDatabaseUrl(process.env));
});
afterAll(async () => {
  if (ids.length)
    await database.pool.query("delete from telegram_outbound_messages where id=any($1::uuid[])", [
      ids,
    ]);
  await database.pool.end();
});

it("round trips typing jobs and prevents a later segment overtaking a retry across repository restart", async () => {
  const repository = new PostgresTelegramGatewayRepository(database.db);
  const messages = buildTelegramReplyMessages(
    [
      { text: "第一句", delayMs: 0, typingAfterMs: 0, sendAfterMs: 1000 },
      { text: "第二句", delayMs: 0, typingAfterMs: 1600, sendAfterMs: 2200 },
    ],
    {
      chatId: "-991116",
      now,
      ids: {
        next: () => {
          const id = randomUUID();
          ids.push(id);
          return id;
        },
      },
    },
  );
  for (const message of messages) await repository.enqueueOutbound(message);
  const due = new Date(now.getTime() + 3000);
  expect(
    (await repository.listPendingOutbound(100, due))
      .filter((message) => ids.includes(message.id))
      .map((message) => message.id),
  ).toEqual([messages[0]!.id]);
  await repository.markOutboundSent(messages[0]!.id, due);
  await repository.markOutboundFailed(messages[1]!.id, 1, new Date(now.getTime() + 5000), "retry");
  const restarted = new PostgresTelegramGatewayRepository(database.db);
  expect(await restarted.nextPendingOutboundAt()).toBeInstanceOf(Date);
  expect(
    (await restarted.listPendingOutbound(100, due)).filter((message) => ids.includes(message.id)),
  ).toEqual([]);
  await restarted.markOutboundSent(messages[1]!.id, due);
  expect(
    (await restarted.listPendingOutbound(100, due))
      .filter((message) => ids.includes(message.id))
      .map((message) => message.kind),
  ).toEqual(["typing"]);
});

it("keeps one reply together when the next reply has earlier due timestamps", async () => {
  const repository = new PostgresTelegramGatewayRepository(database.db);
  const generator = {
    next: () => {
      const id = randomUUID();
      ids.push(id);
      return id;
    },
  };
  const first = buildTelegramReplyMessages(
    [
      { text: "前一轮第一句", delayMs: 0, typingAfterMs: 0, sendAfterMs: 3000 },
      { text: "前一轮第二句", delayMs: 0, typingAfterMs: 3500, sendAfterMs: 5000 },
    ],
    { chatId: "-991117", now, ids: generator },
  );
  const second = buildTelegramReplyMessages(
    [{ text: "后一轮", delayMs: 0, typingAfterMs: 0, sendAfterMs: 100 }],
    { chatId: "-991117", now: new Date(now.getTime() + 100), ids: generator },
  );
  for (const message of [...first, ...second]) await repository.enqueueOutbound(message);
  const texts = [];
  for (let index = 0; index < first.length + second.length; index++) {
    const message = (
      await repository.listPendingOutbound(100, new Date(now.getTime() + 10000))
    ).find((row) => row.chatId === "-991117");
    expect(message).toBeDefined();
    if (message!.kind === "text") texts.push(message!.text);
    await repository.markOutboundSent(message!.id, now);
  }
  expect(texts).toEqual(["前一轮第一句", "前一轮第二句", "后一轮"]);
});
