import { describe, expect, it } from "vitest";
import { CharacterService } from "./character-service.ts";
import { ConversationService } from "./conversation-service.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER_ID = "owner-1";

function build(fixture: ReturnType<typeof createCoreFixture>) {
  return {
    characters: new CharacterService({
      characters: fixture.repositories.characters,
      lore: fixture.repositories.lore,
      addresses: fixture.repositories.addresses,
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

  it("creates a character from a preset with its weights and source card", async () => {
    const fixture = createCoreFixture();
    const { characters } = build(fixture);

    const created = await characters.createFromPreset(OWNER_ID, {
      id: "preset_x",
      name: "示例角色",
      nickname: "小例",
      tags: ["元气"],
      defaultAddress: "小温",
      personaFrozenByDefault: false,
      core: {
        description: "预设描述",
        personality: "预设性格",
        scenario: "预设场景",
        firstMessage: "预设开场",
        exampleDialogue: "用户：你好\n角色：在呢。",
      },
      attributeWeights: { tsundere: { weight: 70, locked: false } },
    });

    expect(
      await fixture.repositories.addresses.findByUserAndCharacter(OWNER_ID, created.id),
    ).toMatchObject({ address: "小温" });
    expect(created).toMatchObject({
      name: "示例角色",
      nickname: "小例",
      currentVersion: {
        version: 1,
        attributeWeights: { tsundere: { weight: 70, locked: false } },
      },
    });
    expect(fixture.repositories.characters.versions[0]?.sourceCard).toEqual({ preset: "preset_x" });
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

    const conversation = await conversations.create(OWNER_ID, {
      characterId: character.id,
      mode: "companion",
    });

    expect(conversation.characterVersionId).toBe(character.currentVersion.id);
    expect(conversation.title).toBe("小满");
    expect(conversation.lastMessageAt).toBeNull();
    expect(conversation.lastMessagePreview).toBeNull();
    await expect(conversations.list(OWNER_ID)).resolves.toHaveLength(1);
  });

  it("lists conversations with the latest message preview ordered by activity", async () => {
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
    const empty = await conversations.create(OWNER_ID, {
      characterId: character.id,
      mode: "companion",
    });
    const active = await conversations.create(OWNER_ID, {
      characterId: character.id,
      mode: "companion",
    });
    fixture.repositories.messages.items.push(
      {
        id: "m1",
        conversationId: active.id,
        parentId: null,
        senderType: "user",
        senderId: OWNER_ID,
        content: "第一句",
        promptSnapshotId: null,
        createdAt: new Date("2026-11-14T00:00:30.000Z"),
      },
      {
        id: "m2",
        conversationId: active.id,
        parentId: "m1",
        senderType: "character",
        senderId: character.id,
        content: "字".repeat(100),
        promptSnapshotId: null,
        createdAt: new Date("2026-11-14T00:01:00.000Z"),
      },
    );

    const list = await conversations.list(OWNER_ID);

    expect(list.map((conversation) => conversation.id)).toEqual([active.id, empty.id]);
    expect(list[0]).toMatchObject({
      lastMessageAt: "2026-11-14T00:01:00.000Z",
      lastMessagePreview: "字".repeat(80),
    });
    expect(list[1]).toMatchObject({ lastMessageAt: null, lastMessagePreview: null });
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
    const conversation = await conversations.create(OWNER_ID, {
      characterId: character.id,
      mode: "companion",
    });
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

describe("Conversation branches", () => {
  async function seedMessages(fixture: ReturnType<typeof createCoreFixture>) {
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
    const conversation = await conversations.create(OWNER_ID, {
      characterId: character.id,
      mode: "companion",
    });
    const userMessage = {
      id: "message-user",
      conversationId: conversation.id,
      parentId: null,
      senderType: "user" as const,
      senderId: OWNER_ID,
      content: "你好",
      promptSnapshotId: null,
      createdAt: fixture.clock.now(),
    };
    const firstReply = {
      id: "message-reply-1",
      conversationId: conversation.id,
      parentId: userMessage.id,
      senderType: "character" as const,
      senderId: character.id,
      content: "第一版回复",
      promptSnapshotId: null,
      createdAt: fixture.clock.now(),
    };
    const secondReply = {
      id: "message-reply-2",
      conversationId: conversation.id,
      parentId: userMessage.id,
      senderType: "character" as const,
      senderId: character.id,
      content: "第二版回复",
      promptSnapshotId: null,
      createdAt: fixture.clock.now(),
    };
    fixture.repositories.messages.items.push(userMessage, firstReply, secondReply);
    await fixture.repositories.conversations.setActiveLeaf(conversation.id, secondReply.id);
    return { conversations, conversation, userMessage, firstReply, secondReply };
  }

  it("lists siblings with the active branch index", async () => {
    const fixture = createCoreFixture();
    const { conversations, conversation, firstReply, secondReply } = await seedMessages(fixture);
    const branches = await conversations.getMessageBranches(
      OWNER_ID,
      conversation.id,
      firstReply.id,
    );
    expect(branches.index).toBe(0);
    expect(branches.total).toBe(2);
    expect(branches.branches.map((message) => message.id)).toEqual([firstReply.id, secondReply.id]);
    expect(branches.activeLeafId).toBe(secondReply.id);
  });

  it("switches the active branch", async () => {
    const fixture = createCoreFixture();
    const { conversations, conversation, userMessage, firstReply } = await seedMessages(fixture);
    const path = await conversations.switchActiveLeaf(OWNER_ID, conversation.id, {
      messageId: firstReply.id,
    });
    expect(path.map((message) => message.id)).toEqual([userMessage.id, firstReply.id]);
    const branches = await conversations.getMessageBranches(
      OWNER_ID,
      conversation.id,
      firstReply.id,
    );
    expect(branches.activeLeafId).toBe(firstReply.id);
  });

  it("rejects switching to a message from another conversation", async () => {
    const fixture = createCoreFixture();
    const { conversations, conversation } = await seedMessages(fixture);
    await expect(
      conversations.switchActiveLeaf(OWNER_ID, conversation.id, { messageId: "missing" }),
    ).rejects.toMatchObject({ code: "branch_not_found" });
  });

  it("records the chat mode chosen when the conversation is created", async () => {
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

    const work = await conversations.create(OWNER_ID, {
      characterId: character.id,
      mode: "work",
    });
    const companion = await conversations.create(OWNER_ID, {
      characterId: character.id,
      mode: "companion",
    });

    expect(work.mode).toBe("work");
    expect(companion.mode).toBe("companion");
  });
});
