import { describe, expect, it } from "vitest";
import { CharacterService } from "./character-service.ts";
import { ChatTurnCoordinator } from "./chat-turn-coordinator.ts";
import { ConversationService } from "./conversation-service.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

async function setup() {
  const fixture = createCoreFixture();
  const characters = new CharacterService({
    ...fixture,
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
  });
  const conversations = new ConversationService({
    ...fixture,
    characters: fixture.repositories.characters,
    conversations: fixture.repositories.conversations,
    messages: fixture.repositories.messages,
    snapshots: fixture.repositories.snapshots,
  });
  const character = await characters.create("owner", {
    name: "黑仪",
    core: {
      description: "角色",
      personality: "",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
  });
  const conversation = await conversations.create("owner", {
    characterId: character.id,
    mode: "companion",
  });
  const coordinator = new ChatTurnCoordinator({
    ...fixture,
    repositories: fixture.repositories,
    unitOfWork: fixture.repositories,
  });
  return { fixture, coordinator, conversationId: conversation.id };
}

describe("ChatTurnCoordinator", () => {
  it("waits for the merge window, claims once and extends the lease on refresh", async () => {
    const { fixture, coordinator, conversationId } = await setup();
    await coordinator.accept({ ownerId: "owner", conversationId, content: "你好", inputKey: "1" });

    expect(await coordinator.claim(conversationId)).toBeNull();
    fixture.clock.advance(2000);
    const claim = await coordinator.claim(conversationId);
    expect(claim?.status).toBe("generating");
    expect(await coordinator.claim(conversationId)).toBeNull();

    fixture.clock.advance(250_000);
    expect(await coordinator.refresh(claim!)).toBe(true);
    const refreshed = await fixture.repositories.chatTurns.find(conversationId);
    expect(refreshed?.leaseUntil?.getTime()).toBe(fixture.clock.now().getTime() + 300_000);

    await coordinator.release(claim!, null);
    expect((await coordinator.status("owner", conversationId)).status).toBe("idle");
  });

  it("invalidates a stale lease when new input arrives during generation", async () => {
    const { fixture, coordinator, conversationId } = await setup();
    await coordinator.accept({
      ownerId: "owner",
      conversationId,
      content: "第一句",
      inputKey: "1",
    });
    fixture.clock.advance(2000);
    const claim = await coordinator.claim(conversationId);
    if (!claim) throw new Error("缺少回合");

    await coordinator.accept({ ownerId: "owner", conversationId, content: "补充", inputKey: "2" });

    expect(await coordinator.refresh(claim)).toBe(false);
    expect((await coordinator.status("owner", conversationId)).status).toBe("pending");
  });

  it("cancels a pending telegram turn without generating", async () => {
    const { fixture, coordinator, conversationId } = await setup();
    await coordinator.accept({
      ownerId: "owner",
      conversationId,
      content: "晚点聊",
      inputKey: "1",
      telegramChatId: "100",
    });
    await coordinator.cancelPending("owner", conversationId, "100");

    fixture.clock.advance(2000);
    expect(await coordinator.claim(conversationId)).toBeNull();
    expect((await coordinator.status("owner", conversationId)).status).toBe("idle");
  });
});
