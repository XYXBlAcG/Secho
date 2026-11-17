import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { parseConfig } from "@secho/config";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createAppContext, type AppContext } from "./context.ts";
import { buildApp } from "./app.ts";
import type { FastifyInstance } from "fastify";

let context: AppContext;
let app: FastifyInstance;
beforeAll(async () => {
  const config = parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: resolveTestDatabaseUrl(process.env),
    BETTER_AUTH_SECRET: "capability-tests-secret-012345678901",
    BETTER_AUTH_URL: "http://localhost:3000",
    LLM_PROVIDER: "fake",
  });
  context = createAppContext(config);
  app = await buildApp({ config, context });
});
afterAll(async () => {
  await app.close();
  await context.close();
});
beforeEach(async () => {
  await context.database.pool.query("truncate users, outbox cascade");
});

async function setup() {
  const signup = await app.inject({
    method: "POST",
    url: "/api/auth/sign-up/email",
    payload: { name: "博士", email: `${randomUUID()}@example.com`, password: "password12345" },
  });
  expect(signup.statusCode).toBe(200);
  const cookie = String(signup.headers["set-cookie"]).split(";")[0]!;
  const ownerId = signup.json<{ user: { id: string } }>().user.id;
  const character = await context.services.characters.create(ownerId, {
    name: "阿米娅",
    core: {
      description: "罗德岛",
      personality: "认真",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
  });
  const conversation = await context.services.conversations.create(ownerId, {
    characterId: character.id,
    mode: "companion",
  });
  return { cookie, ownerId, character, conversation };
}

describe("chat capabilities HTTP and persistence", () => {
  it("returns a client error for oversized images", async () => {
    const t = await setup();
    const response = await app.inject({
      method: "POST",
      url: `/api/conversations/${t.conversation.id}/images`,
      headers: { cookie: t.cookie, "content-type": "image/png" },
      payload: Buffer.alloc(10 * 1024 * 1024 + 1),
    });
    expect(response.statusCode).toBe(413);
  });
  it("stores, links and restores branch images, isolates ownership and cascades character deletion", async () => {
    const t = await setup();
    const png = await sharp({ create: { width: 20, height: 12, channels: 3, background: "green" } })
      .png()
      .toBuffer();
    const uploaded = await app.inject({
      method: "POST",
      url: `/api/conversations/${t.conversation.id}/images`,
      headers: { cookie: t.cookie, "content-type": "image/png" },
      payload: png,
    });
    expect(uploaded.statusCode).toBe(201);
    const image = uploaded.json<{ id: string }>();
    const send = await app.inject({
      method: "POST",
      url: `/api/conversations/${t.conversation.id}/messages`,
      headers: { cookie: t.cookie },
      payload: { content: "", imageIds: [image.id], clientMessageId: randomUUID() },
    });
    expect(send.statusCode).toBeLessThan(300);
    const stored = await context.repositories.messages.listPathTo(
      (await context.repositories.conversations.findById(t.conversation.id))!.activeLeafMessageId,
    );
    expect(stored[0]?.attachments?.[0]?.id).toBe(image.id);
    expect(
      (await app.inject({ url: `/api/images/${image.id}`, headers: { cookie: t.cookie } }))
        .rawPayload,
    ).toEqual(Buffer.from((await context.services.attachments.get(t.ownerId, image.id)).data));
    const pending = await context.repositories.chatTurns.find(t.conversation.id);
    await context.repositories.chatTurns.save({ ...pending!, dueAt: new Date(0) });
    await context.services.chat.processPending();
    const active = await context.repositories.conversations.findById(t.conversation.id);
    const firstReply = await context.repositories.messages.findById(active!.activeLeafMessageId!);
    expect(firstReply?.senderType).toBe("character");
    for await (const event of context.services.chat.regenerate({
      ownerId: t.ownerId,
      conversationId: t.conversation.id,
      messageId: firstReply!.id,
    }))
      expect(event.type).not.toBe("error");
    const regenerated = await context.repositories.conversations.findById(t.conversation.id);
    const path = await context.repositories.messages.listPathTo(regenerated!.activeLeafMessageId);
    expect(path[0]?.attachments?.[0]?.id).toBe(image.id);
    expect(
      await context.repositories.messages.listSiblings(t.conversation.id, firstReply!.parentId),
    ).toHaveLength(2);
    const other = await setup();
    expect(
      (await app.inject({ url: `/api/images/${image.id}`, headers: { cookie: other.cookie } }))
        .statusCode,
    ).toBe(400);
    await context.services.characters.delete(t.ownerId, t.character.id);
    expect(await context.repositories.attachments.find(image.id)).toBeNull();
  });
  it("persists encrypted search settings without exposing the secret", async () => {
    const t = await setup();
    const response = await app.inject({
      method: "PUT",
      url: "/api/settings/search",
      headers: { cookie: t.cookie },
      payload: { enabled: false, apiKey: "private-exa-key" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ enabled: false, hasApiKey: true });
    expect(response.body).not.toContain("private-exa-key");
    expect(
      (await context.repositories.searchSettings.find(t.ownerId))!.apiKeyCiphertext,
    ).not.toContain("private-exa-key");
    expect(await context.services.search.definitions(t.ownerId)).toEqual([]);
  });
});
