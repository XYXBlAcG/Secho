import { describe, expect, it } from "vitest";
import { CharacterService } from "./character-service.ts";
import { ConversationService } from "./conversation-service.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER_ID = "owner-1";

function build(fixture: ReturnType<typeof createCoreFixture>) {
  return {
    characters: new CharacterService({
      characters: fixture.repositories.characters,
      ids: fixture.ids,
      clock: fixture.clock,
    }),
    conversations: new ConversationService({
      characters: fixture.repositories.characters,
      conversations: fixture.repositories.conversations,
      messages: fixture.repositories.messages,
      snapshots: fixture.repositories.snapshots,
      ids: fixture.ids,
      clock: fixture.clock,
    }),
  };
}

describe("CharacterService", () => {
  it("creates a character with an immutable first version", async () => {
    const fixture = createCoreFixture();
    const { characters } = build(fixture);

    const created = await characters.create(OWNER_ID, {
      name: "小满",
      core: {
        description: "安静的女仆",
        personality: "",
        scenario: "",
        firstMessage: "",
        exampleDialogue: "",
      },
    });

    expect(created.id).toBe("id-1");
    expect(created.currentVersion).toMatchObject({ version: 1, id: "id-2" });
    await expect(characters.list(OWNER_ID)).resolves.toHaveLength(1);
    await expect(characters.list("other")).resolves.toHaveLength(0);
  });

  it("hides characters of other owners", async () => {
    const fixture = createCoreFixture();
    const { characters } = build(fixture);
    const created = await characters.create(OWNER_ID, {
      name: "小满",
      core: {
        description: "设定",
        personality: "",
        scenario: "",
        firstMessage: "",
        exampleDialogue: "",
      },
    });

    await expect(characters.get("other", created.id)).rejects.toMatchObject({
      code: "character_not_found",
    });
  });
});

describe("ConversationService", () => {
  it("binds a conversation to the character version at creation time", async () => {
    const fixture = createCoreFixture();
    const { characters, conversations } = build(fixture);
    const character = await characters.create(OWNER_ID, {
      name: "小满",
      core: {
        description: "设定",
        personality: "",
        scenario: "",
        firstMessage: "",
        exampleDialogue: "",
      },
    });

    const conversation = await conversations.create(OWNER_ID, { characterId: character.id });

    expect(conversation.characterVersionId).toBe(character.currentVersion.id);
    expect(conversation.title).toBe("小满");
    await expect(conversations.list(OWNER_ID)).resolves.toHaveLength(1);
  });

  it("returns the active message path oldest first", async () => {
    const fixture = createCoreFixture();
    const { characters, conversations } = build(fixture);
    const character = await characters.create(OWNER_ID, {
      name: "小满",
      core: {
        description: "设定",
        personality: "",
        scenario: "",
        firstMessage: "",
        exampleDialogue: "",
      },
    });
    const conversation = await conversations.create(OWNER_ID, { characterId: character.id });
    fixture.repositories.messages.items.push(
      {
        id: "m1",
        conversationId: conversation.id,
        parentId: null,
        senderType: "user",
        senderId: OWNER_ID,
        content: "第一句",
        promptSnapshotId: null,
        createdAt: fixture.clock.now(),
      },
      {
        id: "m2",
        conversationId: conversation.id,
        parentId: "m1",
        senderType: "character",
        senderId: character.id,
        content: "第一句回复",
        promptSnapshotId: null,
        createdAt: fixture.clock.now(),
      },
    );
    await fixture.repositories.conversations.setActiveLeaf(conversation.id, "m2");

    const messages = await conversations.listMessages(OWNER_ID, conversation.id);

    expect(messages.map((message) => message.content)).toEqual(["第一句", "第一句回复"]);
  });
});
