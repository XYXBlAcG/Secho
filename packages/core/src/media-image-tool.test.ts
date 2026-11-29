import { describe, expect, it } from "vitest";
import type { LlmTool, LlmToolCall } from "@secho/contracts";
import { ChatToolRegistry } from "./chat-tools.ts";
import { CharacterService } from "./character-service.ts";
import { GENERATE_IMAGE_TOOL_NAME, MediaImageTool } from "./media-image-tool.ts";
import type { ChatToolContext, ChatToolExecution, ChatToolProvider } from "./ports.ts";
import {
  StubMediaImageProvider,
  createCoreFixture,
  createMediaGenerationStack,
  createStubMediaProviderConfig,
} from "./testing/in-memory.ts";

const OWNER_ID = "owner-1";
const CONTEXT: ChatToolContext = { conversationId: "conversation-1", characterId: "character-1" };

async function setup(options: { provider: boolean } = { provider: true }) {
  const fixture = createCoreFixture();
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  const character = await characters.create(OWNER_ID, {
    name: "小满",
    core: {
      description: "银发红瞳的少女",
      personality: "安静",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
  });
  if (options.provider)
    await fixture.repositories.mediaProviders.create(
      createStubMediaProviderConfig({
        id: "provider-1",
        userId: OWNER_ID,
        now: fixture.clock.now(),
      }),
    );
  const stack = createMediaGenerationStack(fixture);
  const tool = new MediaImageTool({
    mediaGeneration: stack.mediaGeneration,
    mediaProviders: fixture.repositories.mediaProviders,
  });
  return { fixture, character, stack, tool, context: { ...CONTEXT, characterId: character.id } };
}

function call(argumentsJson: string, name = GENERATE_IMAGE_TOOL_NAME): LlmToolCall {
  return { id: "call-1", name, arguments: argumentsJson };
}

function execution(context: ChatToolContext): ChatToolExecution {
  return { context };
}

describe("generate_image tool", () => {
  it("is only offered when a media provider is configured", async () => {
    const without = await setup({ provider: false });
    expect(await without.tool.definitions(OWNER_ID)).toEqual([]);
    expect(await without.tool.definitions("stranger")).toEqual([]);

    const withProvider = await setup();
    const definitions = await withProvider.tool.definitions(OWNER_ID);
    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toMatchObject({ name: GENERATE_IMAGE_TOOL_NAME });
    expect(definitions[0]?.description).toContain("照片");
    expect(definitions[0]?.parameters).toMatchObject({ required: ["scene"] });
  });

  it("ignores other tools and validates the scene before generating", async () => {
    const t = await setup();
    expect(
      await t.tool.execute(OWNER_ID, call("{}", "web_search"), execution(t.context)),
    ).toBeNull();
    for (const invalid of [
      "not-json",
      '{"scene":""}',
      '{"scene":"   "}',
      `{"scene":"${"长".repeat(301)}"}`,
    ]) {
      const result = await t.tool.execute(OWNER_ID, call(invalid), execution(t.context));
      expect(result?.isError).toBe(true);
      expect(result?.media).toBeUndefined();
    }
    expect(t.stack.mediaProvider.generateInputs).toHaveLength(0);
  });

  it("generates an image for the conversation character and returns it as tool media", async () => {
    const t = await setup();
    const result = await t.tool.execute(
      OWNER_ID,
      call(JSON.stringify({ scene: "海边的傍晚" })),
      execution(t.context),
    );
    expect(result?.isError).toBe(false);
    expect(result?.media).toHaveLength(1);
    expect(result?.media?.[0]).toMatchObject({
      characterId: t.character.id,
      mediaType: "image/png",
      width: 64,
      height: 96,
    });
    expect(t.stack.mediaProvider.generateInputs).toHaveLength(1);
    expect(t.stack.mediaProvider.generateInputs[0]?.prompt).toContain("场景：海边的傍晚");
    expect(t.stack.processor.inputs).toHaveLength(1);
  });

  it("reports a natural failure when the provider fails", async () => {
    const fixture = createCoreFixture();
    const characters = new CharacterService({
      characters: fixture.repositories.characters,
      lore: fixture.repositories.lore,
      addresses: fixture.repositories.addresses,
      ids: fixture.ids,
      clock: fixture.clock,
    });
    const character = await characters.create(OWNER_ID, {
      name: "小满",
      core: {
        description: "银发红瞳的少女",
        personality: "安静",
        scenario: "",
        firstMessage: "",
        exampleDialogue: "",
      },
    });
    await fixture.repositories.mediaProviders.create(
      createStubMediaProviderConfig({
        id: "provider-1",
        userId: OWNER_ID,
        now: fixture.clock.now(),
      }),
    );
    const stack = createMediaGenerationStack(
      fixture,
      new StubMediaImageProvider({
        generate: async () => {
          throw new Error("comfy down");
        },
      }),
    );
    const tool = new MediaImageTool({
      mediaGeneration: stack.mediaGeneration,
      mediaProviders: fixture.repositories.mediaProviders,
    });
    const result = await tool.execute(
      OWNER_ID,
      call(JSON.stringify({ scene: "教室" })),
      execution({ ...CONTEXT, characterId: character.id }),
    );
    expect(result?.isError).toBe(true);
    expect(result?.text).toContain("没拍成");
    expect(fixture.repositories.mediaAssets.items).toHaveLength(0);
  });
});

describe("ChatToolRegistry", () => {
  function provider(name: string, definitionNames: string[], answer: string): ChatToolProvider {
    const definitions: LlmTool[] = definitionNames.map((toolName) => ({
      name: toolName,
      description: toolName,
      parameters: { type: "object" },
    }));
    return {
      definitions: async () => definitions,
      execute: async (_ownerId, toolCall) =>
        toolCall.name === name ? { text: answer, sources: [], isError: false } : null,
    };
  }

  it("merges definitions and dispatches calls to the owning tool", async () => {
    const registry = new ChatToolRegistry([
      provider("web_search", ["web_search"], "搜索"),
      provider("generate_image", ["generate_image"], "拍照"),
    ]);
    expect((await registry.definitions("owner")).map((tool) => tool.name)).toEqual([
      "web_search",
      "generate_image",
    ]);
    const context: ChatToolContext = { conversationId: "c", characterId: "ch" };
    await expect(
      registry.execute("owner", { id: "1", name: "generate_image", arguments: "{}" }, { context }),
    ).resolves.toMatchObject({ text: "拍照" });
    await expect(
      registry.execute("owner", { id: "2", name: "unknown", arguments: "{}" }, { context }),
    ).resolves.toMatchObject({ isError: true });
  });
});
