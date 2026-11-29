import { describe, expect, it } from "vitest";
import { OpenAICompatibleProvider } from "@secho/contracts";
import {
  ChatGenerationService,
  ChatToolRegistry,
  SearchToolService,
  createSecretCipher,
} from "@secho/core";
import { createCoreFixture } from "../../core/src/testing/in-memory.ts";

describe("chat generation and tools", () => {
  it("executes a model tool call, includes the result, and accounts for every model step", async () => {
    const f = createCoreFixture();
    const bodies: Array<Record<string, unknown>> = [];
    const provider = new OpenAICompatibleProvider({
      baseUrl: "https://model.test/v1",
      apiKey: "key",
      model: "test",
      fetch: async (_url, init) => {
        bodies.push(
          JSON.parse(typeof init?.body === "string" ? init.body : "null") as Record<
            string,
            unknown
          >,
        );
        return modelResponse(
          bodies.length === 1
            ? {
                content: null,
                tool_calls: [
                  {
                    id: "q1",
                    type: "function",
                    function: {
                      name: "web_search",
                      arguments: JSON.stringify({ query: "塔露拉", objective: "官方上线日期" }),
                    },
                  },
                ],
              }
            : { content: "是的，博士。" },
        );
      },
    });
    const search = new SearchToolService({
      settings: f.repositories.searchSettings,
      cipher: createSecretCipher("test-material-012345678901234567890123"),
      clock: f.clock,
      provider: {
        call: async () => ({
          text: "官方公告：2026-11-01 塔露拉作为限定干员登场",
          sources: [
            {
              url: "https://ak.hypergryph.com/news/0787",
              title: "官方公告",
              retrievedAt: f.clock.now().toISOString(),
            },
          ],
          isError: false,
        }),
      },
    });
    const steps: unknown[] = [];
    const result = await new ChatGenerationService(new ChatToolRegistry([search])).generate({
      ownerId: "user",
      runtime: { model: "test", provider },
      request: {
        model: "test",
        messages: [{ role: "user", content: "查一下塔露拉是不是上岛了" }],
        maxOutputTokens: 100,
      },
      toolContext: { conversationId: "tool-test", characterId: "tool-test" },
      contextWindow: 10000,
      onTrace: async (trace) => {
        steps.push(trace);
      },
    });
    expect(result.text).toBe("是的，博士。");
    expect(result.usage.totalTokens).toBe(60);
    expect(result.sources).toHaveLength(1);
    expect(JSON.stringify(bodies[1])).toContain("tool_call_id");
    expect(steps).toHaveLength(3);
  });
  it("bounds repeated search requests and never publishes their draft text", async () => {
    const f = createCoreFixture();
    let count = 0;
    const provider = new OpenAICompatibleProvider({
      baseUrl: "https://model.test/v1",
      apiKey: "key",
      model: "test",
      fetch: async () => {
        count++;
        return modelResponse({
          content: "草稿",
          tool_calls: [
            {
              id: String(count),
              type: "function",
              function: { name: "web_search", arguments: '{"query":"q","objective":"o"}' },
            },
          ],
        });
      },
    });
    const search = new SearchToolService({
      settings: f.repositories.searchSettings,
      cipher: createSecretCipher("test-material-012345678901234567890123"),
      clock: f.clock,
      provider: { call: async () => ({ text: "result", sources: [], isError: false }) },
    });
    await expect(
      new ChatGenerationService(new ChatToolRegistry([search])).generate({
        ownerId: "u",
        runtime: { model: "test", provider },
        request: { messages: [{ role: "user", content: "q" }], maxOutputTokens: 100 },
        toolContext: { conversationId: "tool-test", characterId: "tool-test" },
        contextWindow: 10000,
        onTrace: async () => {},
      }),
    ).rejects.toThrow();
    expect(count).toBe(4);
  });
});

function modelResponse(message: {
  content: string | null;
  tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
}) {
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content: message.content, tool_calls: message.tool_calls?.map((call, index) => ({ ...call, index })) } }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } })}\n\ndata: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } },
  );
}

describe("tool cancellation", () => {
  it("aborts the tool wait and never continues with its late result", async () => {
    const f = createCoreFixture();
    const controller = new AbortController();
    let calls = 0;
    const provider = new OpenAICompatibleProvider({
      baseUrl: "https://model.test/v1",
      apiKey: "key",
      model: "test",
      fetch: async () => {
        calls++;
        return modelResponse({
          content: "还不能公开",
          tool_calls: [
            {
              id: "c",
              type: "function",
              function: {
                name: "web_search",
                arguments: '{"query":"官方公告","objective":"核对"}',
              },
            },
          ],
        });
      },
    });
    const search = new SearchToolService({
      settings: f.repositories.searchSettings,
      cipher: createSecretCipher("test-material-012345678901234567890123"),
      clock: f.clock,
      provider: {
        call: async (_name, _args, _key, signal) => {
          controller.abort();
          signal!.throwIfAborted();
          return { text: "late", sources: [], isError: false };
        },
      },
    });
    const trace: unknown[] = [];
    await expect(
      new ChatGenerationService(new ChatToolRegistry([search])).generate({
        ownerId: "u",
        runtime: { model: "test", provider },
        request: {
          model: "test",
          messages: [{ role: "user", content: "q" }],
          maxOutputTokens: 100,
          signal: controller.signal,
        },
        toolContext: { conversationId: "tool-test", characterId: "tool-test" },
        contextWindow: 10000,
        onTrace: async (item) => {
          trace.push(item);
        },
      }),
    ).rejects.toThrow();
    expect(calls).toBe(1);
    expect(trace).toHaveLength(1);
  });
});
