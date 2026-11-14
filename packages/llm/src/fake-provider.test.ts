import { describe, expect, it } from "vitest";
import { LlmError, estimateTokens } from "@chatbot/contracts";
import type { LlmRequest } from "@chatbot/contracts";
import { FakeLlmProvider } from "./fake-provider.ts";

const provider = new FakeLlmProvider();

const request: LlmRequest = {
  messages: [
    { role: "user", content: "今天好累" },
    { role: "assistant", content: "发生了什么" },
    { role: "user", content: "想早点休息" },
  ],
};

describe("FakeLlmProvider", () => {
  it("replies deterministically with the last user message", async () => {
    const first = await provider.generateText(request);
    const second = await provider.generateText(request);

    expect(first.text).toBe("（演示模式）我听见你说：“想早点休息”。");
    expect(second.text).toBe(first.text);
    expect(first.usage).toMatchObject({
      estimated: true,
      outputTokens: estimateTokens(first.text),
    });
  });

  it("streams the same reply in chunks", async () => {
    const expected = await provider.generateText(request);
    const stream = await provider.streamText(request);

    const deltas: string[] = [];
    for await (const delta of stream.textStream) deltas.push(delta);
    const usage = await stream.usage;

    expect(deltas.length).toBeGreaterThan(0);
    expect(deltas.every((delta) => delta.length > 0 && delta.length <= 4)).toBe(true);
    expect(deltas.join("")).toBe(expected.text);
    expect(usage).toMatchObject({
      estimated: true,
      outputTokens: estimateTokens(expected.text),
    });
  });

  it("rejects structured output as invalid-output", async () => {
    await expect(provider.generateObject(request, {} as never)).rejects.toBeInstanceOf(LlmError);
    await expect(provider.generateObject(request, {} as never)).rejects.toMatchObject({
      code: "invalid-output",
    });
  });
});
