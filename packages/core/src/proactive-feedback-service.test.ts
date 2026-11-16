import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CreateCharacterInput } from "@secho/contracts";
import { proactiveFeedbackSchema, proactiveTriggerListSchema } from "@secho/contracts";
import { CharacterService } from "./character-service.ts";
import type { ProactiveTrigger } from "./entities.ts";
import { ProactiveFeedbackService } from "./proactive-feedback-service.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER = "owner-1";
const OTHER = "owner-2";

const core: CreateCharacterInput["core"] = {
  description: "安静的图书管理员。",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

async function build() {
  const fixture = createCoreFixture();
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: { next: () => randomUUID() },
    clock: fixture.clock,
  });
  const service = new ProactiveFeedbackService({
    characters: fixture.repositories.characters,
    conversations: fixture.repositories.conversations,
    messages: fixture.repositories.messages,
    proactiveTriggers: fixture.repositories.proactiveTriggers,
    proactiveFeedback: fixture.repositories.proactiveFeedback,
    ids: { next: () => randomUUID() },
    clock: fixture.clock,
  });
  const character = await characters.create(OWNER, { name: "林晚", core });
  const conversationId = randomUUID();
  await fixture.repositories.conversations.create({
    id: conversationId,
    ownerId: OWNER,
    characterId: character.id,
    characterVersionId: character.currentVersion.id,
    mode: "companion",
    title: null,
    createdAt: fixture.clock.now(),
  });
  return { fixture, service, characterId: character.id, conversationId };
}

function trigger(
  input: {
    userId: string;
    characterId: string;
    conversationId: string;
    kind?: ProactiveTrigger["kind"];
    createdAt: Date;
    status?: ProactiveTrigger["status"];
  },
  index: number,
): ProactiveTrigger {
  return {
    id: randomUUID(),
    userId: input.userId,
    characterId: input.characterId,
    conversationId: input.conversationId,
    kind: input.kind ?? "greeting",
    reason: `问候 ${index}`,
    score: 0.8,
    status: input.status ?? "pending",
    messageId: null,
    createdAt: input.createdAt,
    decidedAt: null,
    sentAt: null,
  };
}

async function insertMessage(
  fixture: Awaited<ReturnType<typeof build>>["fixture"],
  conversationId: string,
  proactiveTriggerId: string | null,
): Promise<string> {
  const id = randomUUID();
  await fixture.repositories.messages.insert({
    id,
    conversationId,
    parentId: null,
    senderType: "character",
    senderId: randomUUID(),
    content: "晚上好，今天过得怎么样？",
    promptSnapshotId: null,
    proactiveTriggerId,
    createdAt: fixture.clock.now(),
  });
  return id;
}

describe("ProactiveFeedbackService.listTriggers", () => {
  it("lists triggers newest first with a limit", async () => {
    const { fixture, service, characterId, conversationId } = await build();
    const first = trigger(
      { userId: OWNER, characterId, conversationId, createdAt: new Date("2026-11-13T00:00:00Z") },
      1,
    );
    const second = trigger(
      {
        userId: OWNER,
        characterId,
        conversationId,
        kind: "memory_followup",
        status: "sent",
        createdAt: new Date("2026-11-14T00:00:00Z"),
      },
      2,
    );
    await fixture.repositories.proactiveTriggers.insert(first);
    await fixture.repositories.proactiveTriggers.insert(second);
    const list = await service.listTriggers(OWNER, characterId, 20);
    proactiveTriggerListSchema.parse(list);
    expect(list.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(list[0]).toMatchObject({ kind: "memory_followup", status: "sent", messageId: null });
    await expect(service.listTriggers(OWNER, characterId, 1)).resolves.toHaveLength(1);
  });

  it("enforces character ownership", async () => {
    const { service, characterId } = await build();
    await expect(service.listTriggers(OTHER, characterId, 20)).rejects.toMatchObject({
      code: "character_not_found",
    });
  });
});

describe("ProactiveFeedbackService.submitFeedback", () => {
  it("records a like for a proactive message", async () => {
    const { fixture, service, characterId, conversationId } = await build();
    const triggerId = randomUUID();
    const messageId = await insertMessage(fixture, conversationId, triggerId);
    const dto = await service.submitFeedback(OWNER, messageId, {
      rating: "like",
      note: "正好想聊",
    });
    proactiveFeedbackSchema.parse(dto);
    expect(dto).toMatchObject({
      characterId,
      messageId,
      triggerId,
      rating: "like",
      note: "正好想聊",
    });
    expect(fixture.repositories.proactiveFeedback.items).toHaveLength(1);
    expect(fixture.repositories.proactiveFeedback.items[0]).toMatchObject({
      userId: OWNER,
      characterId,
      triggerId,
      rating: "like",
    });
  });

  it("defaults a missing note to null", async () => {
    const { fixture, service, conversationId } = await build();
    const messageId = await insertMessage(fixture, conversationId, randomUUID());
    await expect(
      service.submitFeedback(OWNER, messageId, { rating: "dislike" }),
    ).resolves.toMatchObject({ note: null });
  });

  it("rejects feedback on messages that are not proactive", async () => {
    const { fixture, service, conversationId } = await build();
    const messageId = await insertMessage(fixture, conversationId, null);
    await expect(
      service.submitFeedback(OWNER, messageId, { rating: "like" }),
    ).rejects.toMatchObject({ code: "not_proactive_message" });
  });

  it("hides other users' messages and missing messages", async () => {
    const { fixture, service, conversationId } = await build();
    const messageId = await insertMessage(fixture, conversationId, randomUUID());
    await expect(
      service.submitFeedback(OTHER, messageId, { rating: "like" }),
    ).rejects.toMatchObject({
      code: "message_not_found",
    });
    await expect(
      service.submitFeedback(OWNER, randomUUID(), { rating: "like" }),
    ).rejects.toMatchObject({ code: "message_not_found" });
  });

  it("rejects a duplicate feedback for the same message", async () => {
    const { fixture, service, conversationId } = await build();
    const messageId = await insertMessage(fixture, conversationId, randomUUID());
    await service.submitFeedback(OWNER, messageId, { rating: "like" });
    await expect(
      service.submitFeedback(OWNER, messageId, { rating: "dislike" }),
    ).rejects.toMatchObject({ code: "proactive_feedback_exists" });
    expect(fixture.repositories.proactiveFeedback.items).toHaveLength(1);
  });
});
