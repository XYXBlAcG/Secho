import { describe, expect, it } from "vitest";
import { ChatService } from "./chat-service.ts";
import { CharacterService } from "./character-service.ts";
import { ConversationService } from "./conversation-service.ts";
import { type StubPromptComposer, createCoreFixture } from "./testing/in-memory.ts";

async function setup() {
  const f = createCoreFixture();
  const characters = new CharacterService({
    ...f,
    characters: f.repositories.characters,
    lore: f.repositories.lore,
    addresses: f.repositories.addresses,
  });
  const conversations = new ConversationService({
    ...f,
    characters: f.repositories.characters,
    conversations: f.repositories.conversations,
    messages: f.repositories.messages,
    snapshots: f.repositories.snapshots,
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
  const chat = new ChatService({ ...f, unitOfWork: f.repositories });
  return { f, chat, characters, conversationId: conversation.id, characterId: character.id };
}

async function events(source: AsyncIterable<unknown>) {
  const result = [];
  for await (const event of source) result.push(event);
  return result;
}

describe("durable chat turns", () => {
  it("accepts idempotently, waits for silence and replies once to the ordered batch", async () => {
    const { f, chat, conversationId } = await setup();
    const input = { ownerId: "owner", conversationId, content: "没考好", inputKey: "web:1" };
    const first = await chat.accept(input);
    expect(await chat.accept(input)).toEqual(first);
    f.clock.advance(1000);
    await chat.accept({ ...input, content: "先别讲复习方法", inputKey: "web:2" });
    expect(await chat.processPending()).toBe(0);
    f.clock.advance(1500);
    expect(await chat.processPending()).toBe(1);
    expect(f.repositories.messages.items.filter((m) => m.senderType === "character")).toHaveLength(
      1,
    );
    expect((f.composer as StubPromptComposer).inputs[0]?.history.map((m) => m.content)).toEqual([
      "没考好",
    ]);
    expect((f.composer as StubPromptComposer).inputs[0]?.currentMessage.content).toBe(
      "先别讲复习方法",
    );
    expect(await chat.processPending()).toBe(0);
  });

  it("discards an unpublished draft when a new input arrives and counts its usage", async () => {
    const { f, chat, conversationId } = await setup();
    const original = f.llm.generateText.bind(f.llm);
    delete f.llm.streamText;
    let resolve!: () => void;
    const held = new Promise<void>((r) => {
      resolve = r;
    });
    let started!: () => void;
    const ready = new Promise<void>((r) => {
      started = r;
    });
    f.llm.generateText = async (request) => {
      started();
      await held;
      return original(request);
    };
    await chat.accept({ ownerId: "owner", conversationId, content: "第一条", inputKey: "one" });
    f.clock.advance(1500);
    const processing = chat.processPending();
    await ready;
    await chat.accept({ ownerId: "owner", conversationId, content: "补充", inputKey: "two" });
    resolve();
    await processing;
    expect(f.repositories.messages.items.filter((m) => m.senderType === "character")).toHaveLength(
      0,
    );
    expect(f.repositories.usage.items).toHaveLength(1);
    f.clock.advance(1500);
    await chat.processPending();
    expect(f.repositories.messages.items.filter((m) => m.senderType === "character")).toHaveLength(
      1,
    );
  });

  it("persists private fictional state on the branch and allows a silent turn", async () => {
    const { f, chat, conversationId } = await setup();
    delete f.llm.streamText;
    f.llm.generateText = async () => ({
      text: '<secho:wait><secho:state>{"intentions":[],"topics":[]}</secho:state>',
      usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20, latencyMs: 1, estimated: false },
    });
    await events(chat.send({ ownerId: "owner", conversationId, content: "先不用回我" }));
    expect(f.repositories.messages.items).toHaveLength(1);
    expect(f.repositories.messages.items[0]?.roleState).toEqual({ intentions: [], topics: [] });
    expect(f.repositories.outbox.items).toHaveLength(0);
    expect((await chat.status("owner", conversationId)).status).toBe("idle");
  });

  it("does not commit after the character is deleted", async () => {
    const { f, chat, characters, conversationId, characterId } = await setup();
    await chat.accept({ ownerId: "owner", conversationId, content: "你好", inputKey: "one" });
    await expect(characters.delete("other", characterId)).rejects.toMatchObject({
      code: "character_not_found",
    });
    await characters.delete("owner", characterId);
    expect(await chat.processPending()).toBe(0);
    await expect(
      chat.accept({ ownerId: "owner", conversationId, content: "你好", inputKey: "two" }),
    ).rejects.toMatchObject({ code: "conversation_not_found" });
    expect(f.repositories.messages.items).toHaveLength(0);
  });
  it("expires deferred intentions and regenerates without inheriting the discarded branch state", async () => {
    const { f, chat, conversationId } = await setup();
    delete f.llm.streamText;
    let count = 0;
    f.llm.generateText = async () => {
      count++;
      const sourceMessageId = (f.composer as StubPromptComposer).inputs.at(-1)!.currentMessage.id;
      return {
        text:
          count === 1
            ? `周末再说。<secho:state>${JSON.stringify({ intentions: [{ text: "想约他一起出去", sourceMessageId, remainingTurns: 2 }], topics: [] })}</secho:state>`
            : "先聊点别的。",
        usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20, latencyMs: 1 },
      };
    };
    await events(chat.send({ ownerId: "owner", conversationId, content: "周末有空吗" }));
    const firstReply = f.repositories.messages.items.at(-1)!;
    expect(firstReply.content).toBe("周末再说。");
    expect(firstReply.roleState?.intentions).toHaveLength(1);
    await events(chat.regenerate({ ownerId: "owner", conversationId, messageId: firstReply.id }));
    expect((f.composer as StubPromptComposer).inputs.at(-1)?.roleState?.intentions).toEqual([]);
    await f.repositories.conversations.setActiveLeaf(conversationId, firstReply.id);
    await events(chat.send({ ownerId: "owner", conversationId, content: "今天吃什么" }));
    expect(f.repositories.messages.items.at(-1)?.roleState?.intentions[0]?.remainingTurns).toBe(1);
    await events(chat.send({ ownerId: "owner", conversationId, content: "再聊一句" }));
    expect(f.repositories.messages.items.at(-1)?.roleState?.intentions).toEqual([]);
  });

  it("claims a regenerated turn before background polling can take it", async () => {
    const { f, chat, conversationId } = await setup();
    await chat.accept({ ownerId: "owner", conversationId, content: "你好", inputKey: "web:1" });
    f.clock.advance(1500);
    await chat.processPending();
    const firstReply = f.repositories.messages.items.find(
      (message) => message.senderType === "character",
    )!;
    const pending = events(
      chat.regenerate({ ownerId: "owner", conversationId, messageId: firstReply.id }),
    );
    expect(await chat.processPending()).toBe(0);
    const stream = await pending;
    expect(stream.map((event) => (event as { type: string }).type)).toContain("message.done");
    const replies = f.repositories.messages.items.filter(
      (message) => message.senderType === "character",
    );
    expect(replies).toHaveLength(2);
    expect(replies[1]?.parentId).toBe(firstReply.parentId);
  });

  it("rejects a second regeneration while the claimed turn is still generating", async () => {
    const { f, chat, conversationId } = await setup();
    await chat.accept({ ownerId: "owner", conversationId, content: "你好", inputKey: "web:1" });
    f.clock.advance(1500);
    await chat.processPending();
    const firstReply = f.repositories.messages.items.find(
      (message) => message.senderType === "character",
    )!;
    delete f.llm.streamText;
    const original = f.llm.generateText.bind(f.llm);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    f.llm.generateText = async (request) => {
      started();
      await held;
      return original(request);
    };
    const generating = events(
      chat.regenerate({ ownerId: "owner", conversationId, messageId: firstReply.id }),
    );
    await ready;
    await expect(
      events(chat.regenerate({ ownerId: "owner", conversationId, messageId: firstReply.id })),
    ).rejects.toMatchObject({ code: "conversation_busy" });
    release();
    await generating;
  });

  it("cancels a pending telegram turn without generating", async () => {
    const { f, chat, conversationId } = await setup();
    await chat.accept({
      ownerId: "owner",
      conversationId,
      content: "晚点聊",
      inputKey: "tg:1",
      telegramChatId: "100",
    });
    await chat.cancelPending("owner", conversationId, "100");
    f.clock.advance(2000);
    expect(await chat.processPending()).toBe(0);
  });

  it("does not retry failed generations automatically and retries the same input explicitly", async () => {
    const { f, chat, conversationId } = await setup();
    delete f.llm.streamText;
    f.llm.generateText = async () => {
      throw new Error("provider unavailable");
    };
    await chat.accept({ ownerId: "owner", conversationId, content: "hello", inputKey: "1" });
    f.clock.advance(1500);
    await expect(chat.processPending()).rejects.toThrow();
    expect((await chat.status("owner", conversationId)).status).toBe("failed");
    expect(await chat.processPending()).toBe(0);
    f.llm.generateText = async () => ({
      text: "你好",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, latencyMs: 1 },
    });
    await chat.retry("owner", conversationId);
    await chat.processPending();
    expect(
      f.repositories.messages.items.filter((message) => message.senderType === "user"),
    ).toHaveLength(1);
    expect(
      f.repositories.messages.items.filter((message) => message.senderType === "character"),
    ).toHaveLength(1);
  });
});
