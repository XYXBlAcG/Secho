import { describe, expect, it } from "vitest";
import { SearchToolService } from "./search-tool-service.ts";
import { createSecretCipher } from "./crypto.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

describe("search tools and encrypted settings", () => {
  it("encrypts credentials, validates public queries and respects disabled settings", async () => {
    const f = createCoreFixture();
    const calls: unknown[] = [];
    const search = new SearchToolService({
      settings: f.repositories.searchSettings,
      clock: f.clock,
      cipher: createSecretCipher("search-test-secret-01234567890123456789"),
      provider: {
        call: async (...args) => {
          calls.push(args);
          return { text: "evidence", sources: [], isError: false };
        },
      },
    });
    expect(await search.definitions("u")).toHaveLength(2);
    expect(
      await search.saveSettings("u", { enabled: true, apiKey: "secret-exa-key" }),
    ).not.toHaveProperty("apiKey");
    expect((await f.repositories.searchSettings.find("u"))!.apiKeyCiphertext).not.toContain(
      "secret-exa-key",
    );
    const call = {
      id: "x",
      name: "web_search",
      arguments: '{"query":"官方公告","objective":"核对日期"}',
    };
    const context = { conversationId: "conversation-1", characterId: "character-1" };
    expect((await search.execute("u", call, { context }))?.isError).toBe(false);
    expect(calls[0]).toEqual([
      "web_search_exa",
      { query: "官方公告", objective: "核对日期", numResults: 3 },
      "secret-exa-key",
      undefined,
    ]);
    expect(
      (
        await search.execute(
          "u",
          {
            ...call,
            name: "read_web_page",
            arguments: '{"urls":["file:///etc/passwd"]}',
          },
          { context },
        )
      )?.isError,
    ).toBe(true);
    await search.saveSettings("u", { enabled: false });
    expect(await search.definitions("u")).toEqual([]);
    expect((await search.execute("u", call, { context }))?.isError).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
