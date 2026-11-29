import { describe, expect, it } from "vitest";
import type { LlmProvider } from "@secho/contracts";
import { CharacterService } from "./character-service.ts";
import { ConversationService } from "./conversation-service.ts";
import type { Message } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import { MEDIA_MESSAGE_CAPTION_FALLBACK, MediaMessageService } from "./media-message-service.ts";
import type { CoreFixture } from "./testing/in-memory.ts";
import {
  StubMediaImageProvider,
  StubLlmProvider,
  createCoreFixture,
  createMediaGenerationStack,
  createStubMediaProviderConfig,
} from "./testing/in-memory.ts";

const OWNER_ID = "owner-1";

const CORE = {
  description: "银发红瞳的少女，穿白色连衣裙。",
  personality: "安静，说话很轻。",
  scenario: "放学后的空教室。",
  firstMessage: "",
  exampleDialogue: "",
};

async function setup(options: { llm?: LlmProvider; mediaProvider?: StubMediaImageProvider } = {}) {
  const fixture = createCoreFixture({
    llm: options.llm ?? new StubLlmProvider({ text: "给你看看。" }),
  });
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  const conversations = new ConversationService({
    characters: fixture.repositories.characters,
    conversations: fixture.repositories.conversations,
    messages: fixture.repositories.messages,
    snapshots: fixture.repositories.snapshots,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  const character = await characters.create(OWNER_ID, { name: "小满", core: CORE });
  const conversation = await conversations.create(OWNER_ID, {
    characterId: character.id,
    mode: "companion",
  });
  await fixture.repositories.mediaProviders.create(
    createStubMediaProviderConfig({
      id: `${OWNER_ID}-provider`,
      userId: OWNER_ID,
      now: fixture.clock.now(),
    }),
  );
  const stack = createMediaGenerationStack(fixture, options.mediaProvider);
  const service = new MediaMessageService({
    mediaGeneration: stack.mediaGeneration,
    characters: fixture.repositories.characters,
    conversations: fixture.repositories.conversations,
    messages: fixture.repositories.messages,
    mediaAssets: fixture.repositories.mediaAssets,
    unitOfWork: fixture.repositories,
    llmResolver: fixture.llmResolver,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  return { fixture, characters, conversations, character, conversation, stack, service };
}

async function connectUserMessage(fixture: CoreFixture, conversationId: string): Promise<Message> {
  const message: Message = {
    id: fixture.ids.next(),
    conversationId,
    parentId: null,
    senderType: "user",
    senderId: OWNER_ID,
    content: "发张照片看看",
    promptSnapshotId: null,
    createdAt: fixture.clock.now(),
  };
  await fixture.repositories.messages.insert(message);
  await fixture.repositories.conversations.setActiveLeaf(conversationId, message.id);
  return message;
}

describe("MediaMessageService.generateForConversation", () => {
  it("generates an image, writes a cleaned caption and appends an assistant message", async () => {
    const t = await setup({
      llm: new StubLlmProvider({ text: "（嘴角扬起）<secho:split>给你看看。<secho:sticker:开心>" }),
    });
    const userMessage = await connectUserMessage(t.fixture, t.conversation.id);

    const message = await t.service.generateForConversation(OWNER_ID, t.conversation.id, {
      scene: "海边的傍晚",
      style: "anime",
    });

    expect(message).toMatchObject({
      conversationId: t.conversation.id,
      parentId: userMessage.id,
      senderType: "character",
      senderId: t.character.id,
      content: MEDIA_MESSAGE_CAPTION_FALLBACK,
      promptSnapshotId: null,
      proactiveTriggerId: null,
    });
    expect(message.media).toHaveLength(1);
    expect(message.media?.[0]).toMatchObject({ characterId: t.character.id });
    const active = await t.fixture.repositories.conversations.findById(t.conversation.id);
    expect(active?.activeLeafMessageId).toBe(message.id);
    const path = await t.fixture.repositories.messages.listPathTo(
      active?.activeLeafMessageId ?? null,
    );
    expect(path.map((row) => row.id)).toEqual([userMessage.id, message.id]);
    expect(path[1]?.media?.[0]?.id).toBe(message.media?.[0]?.id);

    expect(t.stack.mediaProvider.generateInputs).toHaveLength(1);
    expect(t.stack.mediaProvider.generateInputs[0]?.prompt).toContain("场景：海边的傍晚");
    expect(t.stack.mediaProvider.generateInputs[0]?.prompt).toContain("anime");
    const captionRequest = (t.fixture.llm as StubLlmProvider).requests.at(-1);
    expect(captionRequest?.system).toContain("小满");
    expect(captionRequest?.system).toContain("银发红瞳的少女");
    expect(captionRequest?.system).toContain("不要提 AI/生成");
    expect(captionRequest?.messages[0]).toMatchObject({
      role: "user",
      content: "场景：海边的傍晚，请写配文",
    });
    expect(captionRequest?.temperature).toBe(0.9);
    expect(captionRequest?.maxOutputTokens).toBe(80);
  });

  it("falls back to a short caption when the model fails or returns only actions", async () => {
    for (const llm of [
      new StubLlmProvider({ text: "（安静地看着你）" }),
      new StubLlmProvider({ error: new Error("llm down") }),
    ]) {
      const t = await setup({ llm });
      const message = await t.service.generateForConversation(OWNER_ID, t.conversation.id, {
        scene: "教室",
      });
      expect(message.content).toBe(MEDIA_MESSAGE_CAPTION_FALLBACK);
      expect(message.media).toHaveLength(1);
    }
  });

  it("does not persist a message when image generation fails", async () => {
    const t = await setup({
      mediaProvider: new StubMediaImageProvider({
        generate: async () => {
          throw new Error("comfy down");
        },
      }),
    });
    await expect(
      t.service.generateForConversation(OWNER_ID, t.conversation.id, { scene: "教室" }),
    ).rejects.toMatchObject({ code: "media_generation_failed" });
    expect(t.fixture.repositories.messages.items).toHaveLength(0);
    expect(t.fixture.repositories.mediaAssets.items).toHaveLength(0);
    const conversation = await t.fixture.repositories.conversations.findById(t.conversation.id);
    expect(conversation?.activeLeafMessageId).toBeNull();
    expect((t.fixture.llm as StubLlmProvider).requests).toHaveLength(0);
  });

  it("rejects conversations owned by another user before generating", async () => {
    const t = await setup();
    const strangerCharacter = await t.characters.create("stranger", {
      name: "别人",
      core: CORE,
    });
    const strangerConversation = await t.conversations.create("stranger", {
      characterId: strangerCharacter.id,
      mode: "companion",
    });
    await expect(
      t.service.generateForConversation(OWNER_ID, strangerConversation.id, {}),
    ).rejects.toMatchObject({ code: "conversation_not_found" });
    expect(t.stack.mediaProvider.generateInputs).toHaveLength(0);
    expect(t.fixture.repositories.messages.items).toHaveLength(0);
  });
});

describe("MediaMessageService.attachToMessage", () => {
  async function insertAssistantMessage(t: Awaited<ReturnType<typeof setup>>): Promise<Message> {
    const message: Message = {
      id: t.fixture.ids.next(),
      conversationId: t.conversation.id,
      parentId: null,
      senderType: "character",
      senderId: t.character.id,
      content: "给你看看。",
      promptSnapshotId: null,
      createdAt: t.fixture.clock.now(),
    };
    await t.fixture.repositories.messages.insert(message);
    await t.fixture.repositories.conversations.setActiveLeaf(t.conversation.id, message.id);
    return message;
  }

  it("links generated assets to a message, returns them and ignores repeated links", async () => {
    const t = await setup();
    const message = await insertAssistantMessage(t);
    const image = await t.stack.mediaGeneration.generateImage(OWNER_ID, t.character.id, {
      kind: "image",
    });

    const attached = await t.service.attachToMessage(OWNER_ID, message.id, [image.id]);
    expect(attached.media).toEqual([image]);
    const stored = await t.fixture.repositories.messages.findById(message.id);
    expect(stored?.media).toEqual([image]);

    const repeated = await t.service.attachToMessage(OWNER_ID, message.id, [image.id, image.id]);
    expect(repeated.media).toEqual([image]);
    expect((await t.fixture.repositories.messages.findById(message.id))?.media).toHaveLength(1);
  });

  it("rejects messages and assets that do not belong to the owner", async () => {
    const t = await setup();
    const strangerCharacter = await t.characters.create("stranger", {
      name: "别人",
      core: CORE,
    });
    const strangerConversation = await t.conversations.create("stranger", {
      characterId: strangerCharacter.id,
      mode: "companion",
    });
    const strangerMessage: Message = {
      id: t.fixture.ids.next(),
      conversationId: strangerConversation.id,
      parentId: null,
      senderType: "character",
      senderId: strangerCharacter.id,
      content: "你好",
      promptSnapshotId: null,
      createdAt: t.fixture.clock.now(),
    };
    await t.fixture.repositories.messages.insert(strangerMessage);
    await expect(
      t.service.attachToMessage(OWNER_ID, strangerMessage.id, ["asset-1"]),
    ).rejects.toMatchObject({ code: "message_not_found" });
    await expect(
      t.service.attachToMessage(OWNER_ID, "missing-message", ["asset-1"]),
    ).rejects.toMatchObject({ code: "message_not_found" });

    const message = await insertAssistantMessage(t);
    const foreignAsset = {
      id: "foreign-asset",
      ownerId: "stranger",
      characterId: t.character.id,
      mediaType: "image/png" as const,
      width: 64,
      height: 96,
      sha256: "a".repeat(64),
      data: new Uint8Array([1, 2, 3]),
      providerConfigId: null,
      prompt: "",
      negativePrompt: "",
      seed: null,
      params: {},
      createdAt: t.fixture.clock.now(),
    };
    await t.fixture.repositories.mediaAssets.insert(foreignAsset);
    await expect(
      t.service.attachToMessage(OWNER_ID, message.id, [foreignAsset.id]),
    ).rejects.toBeInstanceOf(ChatServiceError);
    await expect(
      t.service.attachToMessage(OWNER_ID, message.id, [foreignAsset.id]),
    ).rejects.toMatchObject({ code: "media_asset_not_found" });
    expect((await t.fixture.repositories.messages.findById(message.id))?.media).toBeUndefined();
  });
});
