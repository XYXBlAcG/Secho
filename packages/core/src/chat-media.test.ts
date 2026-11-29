import { describe, expect, it } from "vitest";
import type {
  ChatStreamEvent,
  LlmProvider,
  LlmRequest,
  LlmStreamResult,
  LlmTextResult,
  LlmToolCall,
  LlmUsage,
} from "@secho/contracts";
import { CharacterService } from "./character-service.ts";
import { ChatService } from "./chat-service.ts";
import { ChatToolRegistry } from "./chat-tools.ts";
import { ConversationService } from "./conversation-service.ts";
import { MediaImageTool } from "./media-image-tool.ts";
import {
  createCoreFixture,
  createMediaGenerationStack,
  createStubMediaProviderConfig,
} from "./testing/in-memory.ts";

const OWNER_ID = "owner-1";
const USAGE: LlmUsage = { inputTokens: 10, outputTokens: 5, totalTokens: 15, latencyMs: 1 };

const CORE = {
  description: "银发红瞳的少女。",
  personality: "安静。",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

class ToolCallingProvider implements LlmProvider {
  readonly requests: LlmRequest[] = [];
  private readonly toolCalls: LlmToolCall[] | null;

  constructor(toolCalls: LlmToolCall[] | null) {
    this.toolCalls = toolCalls;
  }

  async generateText(request: LlmRequest): Promise<LlmTextResult> {
    this.requests.push(request);
    return { text: "你好呀。", usage: USAGE };
  }

  async generateObject(): Promise<never> {
    throw new Error("不支持");
  }

  async streamText(request: LlmRequest): Promise<LlmStreamResult> {
    this.requests.push(request);
    const hasToolResult = request.messages.some((message) => message.role === "tool");
    const calls = !hasToolResult && this.toolCalls ? this.toolCalls : [];
    const text = hasToolResult ? "给你看看。" : this.toolCalls === null ? "你好呀。" : "";
    return {
      textStream: (async function* () {
        if (text) yield text;
      })(),
      usage: Promise.resolve(USAGE),
      toolCalls: Promise.resolve(calls),
    };
  }
}

async function collect(iterable: AsyncIterable<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

async function setup(llm: ToolCallingProvider) {
  const fixture = createCoreFixture({ llm });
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
  const stack = createMediaGenerationStack(fixture);
  fixture.chatTools = new ChatToolRegistry([
    new MediaImageTool({
      mediaGeneration: stack.mediaGeneration,
      mediaProviders: fixture.repositories.mediaProviders,
    }),
  ]);
  const chat = new ChatService({
    repositories: fixture.repositories,
    unitOfWork: fixture.repositories,
    ids: fixture.ids,
    clock: fixture.clock,
    llmResolver: fixture.llmResolver,
    composer: fixture.composer,
    model: fixture.model,
    attributeDefinitions: fixture.attributeDefinitions,
    memoryRetriever: fixture.memoryRetriever,
    traitAdaptations: fixture.traitAdaptations,
    dialoguePolicyMode: "direct",
    chatTools: fixture.chatTools,
  });
  return { fixture, character, conversation, stack, chat };
}

describe("ChatService generate_image tool turn", () => {
  it("links the generated asset to the assistant message of the turn", async () => {
    const provider = new ToolCallingProvider([
      {
        id: "call-1",
        name: "generate_image",
        arguments: JSON.stringify({ scene: "海边的傍晚" }),
      },
    ]);
    const t = await setup(provider);

    const events = await collect(
      t.chat.send({
        ownerId: OWNER_ID,
        conversationId: t.conversation.id,
        content: "发张照片看看",
      }),
    );
    const done = events.find((event) => event.type === "message.done");
    if (done?.type !== "message.done") throw new Error("缺少 message.done 事件");

    expect(done.message.media).toHaveLength(1);
    expect(done.message.media?.[0]).toMatchObject({ characterId: t.character.id });
    expect(t.stack.mediaProvider.generateInputs).toHaveLength(1);
    expect(t.stack.mediaProvider.generateInputs[0]?.prompt).toContain("场景：海边的傍晚");

    const stored = await t.fixture.repositories.messages.findById(done.message.id);
    expect(stored?.media?.[0]?.id).toBe(done.message.media?.[0]?.id);

    const firstRequest = provider.requests[0];
    expect(firstRequest?.tools?.map((tool) => tool.name)).toEqual(["generate_image"]);
    expect(provider.requests).toHaveLength(2);
    expect(provider.requests[1]?.messages.some((message) => message.role === "tool")).toBe(true);
  });

  it("leaves messages without media when the model does not call the tool", async () => {
    const provider = new ToolCallingProvider(null);
    const t = await setup(provider);
    const events = await collect(
      t.chat.send({ ownerId: OWNER_ID, conversationId: t.conversation.id, content: "你好" }),
    );
    const done = events.find((event) => event.type === "message.done");
    if (done?.type !== "message.done") throw new Error("缺少 message.done 事件");
    expect(done.message.media).toBeUndefined();
    expect(t.fixture.repositories.mediaAssets.items).toHaveLength(0);
    expect(t.stack.mediaProvider.generateInputs).toHaveLength(0);
    const stored = await t.fixture.repositories.messages.findById(done.message.id);
    expect(stored?.media).toBeUndefined();
  });
});
