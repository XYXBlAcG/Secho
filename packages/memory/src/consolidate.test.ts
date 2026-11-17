import { describe, expect, it } from "vitest";
import type { Memory, Message } from "@secho/core";
import { ConversationSummaryService } from "./consolidate.ts";
import {
  InMemoryConversationRepository,
  InMemoryMemoryDerivationRepository,
  InMemoryMemoryRepository,
  InMemoryMessageRepository,
  StubLlmProvider,
  createFixedClock,
  createSequentialIds,
} from "./testing/in-memory.ts";

const USER_ID = "user-1";
const CHARACTER_ID = "character-1";
const CONVERSATION_ID = "conversation-1";
const NOW = new Date("2026-02-15T00:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

interface Fixture {
  conversations: InMemoryConversationRepository;
  messages: InMemoryMessageRepository;
  memory: InMemoryMemoryRepository;
}

function createFixture(): Fixture {
  return {
    conversations: new InMemoryConversationRepository(),
    messages: new InMemoryMessageRepository(),
    memory: new InMemoryMemoryRepository(),
  };
}

function createService(fixture: Fixture, llm: StubLlmProvider): ConversationSummaryService {
  return new ConversationSummaryService({
    conversations: fixture.conversations,
    messages: fixture.messages,
    memory: fixture.memory,
    memoryDerivations: new InMemoryMemoryDerivationRepository(),
    llmResolver: { resolve: async () => ({ provider: llm, model: "summary-model" }) },
    ids: createSequentialIds("generated"),
    clock: createFixedClock(NOW),
  });
}

async function seedConversation(
  fixture: Fixture,
  messageCount: number,
  ownerId = USER_ID,
  characterId = CHARACTER_ID,
): Promise<Message[]> {
  await fixture.conversations.create({
    id: CONVERSATION_ID,
    ownerId,
    characterId,
    characterVersionId: "version-1",
    mode: "companion",
    title: null,
    createdAt: NOW,
  });
  const messages: Message[] = [];
  let parentId: string | null = null;
  for (let index = 1; index <= messageCount; index += 1) {
    const message: Message = {
      id: `message-${index}`,
      conversationId: CONVERSATION_ID,
      parentId,
      senderType: index % 2 === 1 ? "user" : "character",
      senderId: index % 2 === 1 ? USER_ID : CHARACTER_ID,
      content: `第${index}条消息`,
      promptSnapshotId: null,
      createdAt: new Date(NOW.getTime() + index * 60_000),
    };
    await fixture.messages.insert(message);
    messages.push(message);
    parentId = message.id;
  }
  const lastMessage = messages.at(-1);
  if (lastMessage) await fixture.conversations.setActiveLeaf(CONVERSATION_ID, lastMessage.id);
  return messages;
}

async function seedSummary(
  fixture: Fixture,
  input: {
    id: string;
    scope: Memory["scope"];
    conversationId: string | null;
    sourceMessageIds: string[];
    createdAt?: Date;
  },
): Promise<Memory> {
  const createdAt = input.createdAt ?? new Date(NOW.getTime() - HOUR_MS);
  return fixture.memory.insert({
    id: input.id,
    userId: USER_ID,
    characterId: CHARACTER_ID,
    conversationId: input.conversationId,
    realm: "companion",
    scope: input.scope,
    kind: "summary",
    content: "旧摘要",
    importance: 6,
    confidence: 0.8,
    sensitivity: "normal",
    sourceMessageIds: input.sourceMessageIds,
    extractorVersion: "m2-consolidate-v1",
    dedupeKey: `summary:${input.id}`,
    embedding: null,
    createdAt,
    updatedAt: createdAt,
  });
}

function summarize(service: ConversationSummaryService) {
  return service.autoSummarize({
    conversationId: CONVERSATION_ID,
    userId: USER_ID,
    characterId: CHARACTER_ID,
  });
}

describe("ConversationSummaryService.autoSummarize", () => {
  it("skips without calling the model when the conversation has fewer than 30 messages", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 29);
    const llm = new StubLlmProvider("不应调用");

    const result = await summarize(createService(fixture, llm));

    expect(result).toEqual({ status: "skipped" });
    expect(llm.requests).toHaveLength(0);
    expect(fixture.memory.items).toHaveLength(0);
  });

  it("skips when fewer than 20 messages were added after the previous conversation summary", async () => {
    const fixture = createFixture();
    const messages = await seedConversation(fixture, 30);
    await seedSummary(fixture, {
      id: "previous-summary",
      scope: "conversation",
      conversationId: CONVERSATION_ID,
      sourceMessageIds: messages.slice(0, 15).map((message) => message.id),
    });
    const llm = new StubLlmProvider("不应调用");

    const result = await summarize(createService(fixture, llm));

    expect(result).toEqual({ status: "skipped" });
    expect(llm.requests).toHaveLength(0);
    expect(fixture.memory.items).toHaveLength(1);
    expect(fixture.memory.items[0]?.status).toBe("active");
  });

  it("summarizes the latest 40 messages into a cleaned and truncated conversation summary", async () => {
    const fixture = createFixture();
    const messages = await seedConversation(fixture, 30);
    const llm = new StubLlmProvider(`\`\`\`text\n${"记".repeat(250)}\n\`\`\``);

    const result = await summarize(createService(fixture, llm));

    expect(result).toEqual({ status: "summarized", summaryId: "generated-1", messageCount: 30 });
    expect(llm.requests).toHaveLength(1);
    const request = llm.requests[0];
    expect(request?.model).toBe("summary-model");
    expect(request?.temperature).toBe(0.2);
    expect(request?.system).toContain("摘要");
    expect(request?.system).toContain("200");
    const prompt = request?.messages[0]?.content ?? "";
    expect(prompt).toContain("第1条消息");
    expect(prompt).toContain("第30条消息");
    expect(fixture.memory.items).toHaveLength(1);
    expect(fixture.memory.items[0]).toMatchObject({
      id: "generated-1",
      userId: USER_ID,
      characterId: CHARACTER_ID,
      conversationId: CONVERSATION_ID,
      realm: "companion",
      scope: "conversation",
      kind: "summary",
      content: "记".repeat(200),
      importance: 6,
      confidence: 0.8,
      sensitivity: "normal",
      status: "active",
      sourceMessageIds: messages.map((message) => message.id),
      extractorVersion: "m2-consolidate-v1",
      dedupeKey: `summary:${CONVERSATION_ID}:${NOW.getTime()}`,
      embedding: null,
    });
  });

  it("supersedes previous conversation summaries and leaves other scopes active", async () => {
    const fixture = createFixture();
    const messages = await seedConversation(fixture, 100);
    const previous = await seedSummary(fixture, {
      id: "previous-summary",
      scope: "conversation",
      conversationId: CONVERSATION_ID,
      sourceMessageIds: messages.slice(0, 50).map((message) => message.id),
    });
    const otherConversation = await seedSummary(fixture, {
      id: "other-conversation-summary",
      scope: "conversation",
      conversationId: "conversation-2",
      sourceMessageIds: [],
      createdAt: new Date(NOW.getTime() - 2 * HOUR_MS),
    });
    const characterSummary = await seedSummary(fixture, {
      id: "character-summary",
      scope: "character_user",
      conversationId: null,
      sourceMessageIds: [],
      createdAt: new Date(NOW.getTime() - 2 * HOUR_MS),
    });
    const llm = new StubLlmProvider("滚动摘要正文");

    const result = await summarize(createService(fixture, llm));

    expect(result).toEqual({ status: "summarized", summaryId: "generated-1", messageCount: 40 });
    expect(fixture.memory.items.find((memory) => memory.id === previous.id)?.status).toBe(
      "superseded",
    );
    expect(fixture.memory.items.find((memory) => memory.id === otherConversation.id)?.status).toBe(
      "active",
    );
    expect(fixture.memory.items.find((memory) => memory.id === characterSummary.id)?.status).toBe(
      "active",
    );
    expect(fixture.memory.items.find((memory) => memory.id === "generated-1")).toMatchObject({
      content: "滚动摘要正文",
      sourceMessageIds: messages.slice(-40).map((message) => message.id),
    });
  });

  it("throws when the model returns empty text and stores no summary", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 30);
    const llm = new StubLlmProvider("```\n```");

    await expect(summarize(createService(fixture, llm))).rejects.toThrow("模型输出为空");
    expect(fixture.memory.items).toHaveLength(0);
  });

  it("rejects a conversation owned by another user", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 30, "other-user");
    const llm = new StubLlmProvider("不应调用");

    await expect(summarize(createService(fixture, llm))).rejects.toThrow("摘要会话不匹配");
    expect(llm.requests).toHaveLength(0);
  });

  it("rejects a conversation bound to another character", async () => {
    const fixture = createFixture();
    await seedConversation(fixture, 30, USER_ID, "other-character");
    const llm = new StubLlmProvider("不应调用");

    await expect(summarize(createService(fixture, llm))).rejects.toThrow("摘要会话不匹配");
    expect(llm.requests).toHaveLength(0);
  });

  it("rejects an unknown conversation", async () => {
    const fixture = createFixture();
    const service = createService(fixture, new StubLlmProvider("不应调用"));

    await expect(
      service.autoSummarize({
        conversationId: "missing-conversation",
        userId: USER_ID,
        characterId: CHARACTER_ID,
      }),
    ).rejects.toThrow("摘要会话不匹配");
  });
});
