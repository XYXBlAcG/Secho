import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlmProvider } from "../packages/llm/src/provider.ts";
import { BudgetedEvalProvider, type EvalLedger } from "../scripts/eval-usage-budget.ts";

const config = {
  provider: "opencode-go" as const,
  baseUrl: null,
  apiKey: "test",
  model: "deepseek-v4.1-flash",
  timeoutMs: 1000,
  contextWindow: 32768,
  reservedOutput: 1024,
  maxOutputTokens: 300,
  temperature: 0.9,
};
const request = {
  model: config.model,
  messages: [{ role: "user" as const, content: "早上好" }],
  maxOutputTokens: 300,
};
function ledger(): EvalLedger {
  return { calls: [], halted: false };
}
afterEach(() => vi.unstubAllGlobals());

describe("BudgetedEvalProvider", () => {
  it("records a reservation before real provider transport and settles reported usage", async () => {
    const state = ledger();
    const snapshots: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        expect(state.calls).toHaveLength(1);
        expect(state.calls[0]?.status).toBe("reserved");
        return new Response(
          JSON.stringify({
            model: config.model,
            choices: [{ message: { content: "早。" } }],
            usage: { prompt_tokens: 30, completion_tokens: 5, total_tokens: 35 },
          }),
        );
      }),
    );
    const provider = new BudgetedEvalProvider(createLlmProvider(config), state, async () => {
      snapshots.push(state.calls.length);
    });
    await provider.generateText(request);
    expect(provider.chargedTokens).toBe(35);
    expect(state.calls[0]?.status).toBe("completed");
    expect(snapshots).toHaveLength(2);
  });

  it("refuses a different model before transport", async () => {
    const transport = vi.fn();
    vi.stubGlobal("fetch", transport);
    const provider = new BudgetedEvalProvider(createLlmProvider(config), ledger(), async () => {});
    await expect(provider.generateText({ ...request, model: "other" })).rejects.toThrow("模型");
    expect(transport).not.toHaveBeenCalled();
  });

  it("enforces both persisted call and conservative token reservations before transport", async () => {
    const transport = vi.fn();
    vi.stubGlobal("fetch", transport);
    const state = ledger();
    const provider = new BudgetedEvalProvider(createLlmProvider(config), state, async () => {}, {
      calls: 0,
      tokens: 600000,
    });
    await expect(provider.generateText(request)).rejects.toThrow("上限");
    const small = new BudgetedEvalProvider(createLlmProvider(config), state, async () => {}, {
      calls: 160,
      tokens: 50,
    });
    await expect(small.generateText(request)).rejects.toThrow("上限");
    expect(transport).not.toHaveBeenCalled();
  });

  it("halts on estimated usage and keeps the entire reservation charged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ choices: [{ message: { content: "早。" } }] })),
      ),
    );
    const state = ledger();
    const provider = new BudgetedEvalProvider(createLlmProvider(config), state, async () => {});
    await expect(provider.generateText(request)).rejects.toThrow("usage");
    expect(state.halted).toBe(true);
    expect(provider.chargedTokens).toBe(state.calls[0]?.reservedTokens);
    await expect(provider.generateText(request)).rejects.toThrow("停止");
    expect(state.calls).toHaveLength(1);
  });
});
