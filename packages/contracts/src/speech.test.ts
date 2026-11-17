import { describe, expect, it } from "vitest";
import { characterProfileSchema } from "./characters.ts";
import { speechProfileSchema } from "./speech.ts";
import { fragmentReply, planChatDelivery } from "./chat-delivery.ts";

const bursty = () =>
  speechProfileSchema.parse({ cadence: "bursty", fragmentRate: 1, punctuationless: 1 });

describe("speech profile and delivery", () => {
  it("has restrained defaults and rejects invalid rates", () => {
    expect(speechProfileSchema.parse({}).typoRate).toBe(0);
    expect(speechProfileSchema.safeParse({ fragmentRate: 1.1 }).success).toBe(false);
    expect(characterProfileSchema.parse({ speech: { cadence: "slow" } }).speech?.cadence).toBe(
      "slow",
    );
  });
  it("fragments conversational Chinese without losing words or splitting URLs and decimals", () => {
    const raw =
      "我已经到门口了，今天想吃拉面。你要不要一起？网址是https://example.com/a?q=1.25，价格12.5元。";
    const parts = fragmentReply(raw, bursty(), "telegram");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.length).toBeLessThanOrEqual(4);
    expect(
      parts
        .map((p) => p.text)
        .join("")
        .replace(/[，。？\s]/g, ""),
    ).toBe(raw.replace(/[，。？\s]/g, ""));
    expect(parts.some((p) => p.text.includes("https://example.com/a?q=1.25"))).toBe(true);
    expect(parts.some((p) => p.text.includes("12.5"))).toBe(true);
  });
  it("keeps measured and slow language intact and honors explicit delays without leaking markers", () => {
    const raw = "先说一句。<secho:split><secho:delay:1200>再补一句。";
    expect(fragmentReply(raw, speechProfileSchema.parse({ cadence: "slow" }), "telegram")).toEqual([
      { text: "先说一句。", delayMs: 0 },
      { text: "再补一句。", delayMs: 1200 },
    ]);
    expect(fragmentReply(raw, bursty(), "web")).toEqual([
      { text: "先说一句。\n再补一句。", delayMs: 0 },
    ]);
  });
  it("keeps comma-connected thoughts together and removes only joining punctuation at bubble boundaries", () => {
    const long = "如果你今天真的不想出门，就在家里等我，我晚点再过来，你不用急着回答。";
    expect(fragmentReply(long, bursty(), "telegram")).toEqual([
      { text: long.slice(0, -1), delayMs: 0 },
    ]);
    const raw = "我刚到家，<secho:split>先把东西放一下、<secho:split>你吃过了吗？";
    expect(fragmentReply(raw, bursty(), "telegram").map((part) => part.text)).toEqual([
      "我刚到家",
      "先把东西放一下",
      "你吃过了吗？",
    ]);
    expect(
      fragmentReply("你来吗？我还没决定。<secho:split>等一下。", bursty(), "telegram"),
    ).toHaveLength(2);
    expect(
      fragmentReply("你好！<secho:split>hello!", bursty(), "telegram").map((part) => part.text),
    ).toEqual(["你好！", "hello!"]);
    const quoted = "她说的是「先等等，」";
    expect(fragmentReply(quoted, bursty(), "telegram")[0]?.text).toBe(quoted);
  });
  it("caps logical fragments and retains all overflow content", () => {
    const raw = Array.from({ length: 8 }, (_, i) => `第${i}句`).join("<secho:split>");
    const parts = fragmentReply(raw, bursty(), "telegram");
    expect(parts).toHaveLength(4);
    for (let i = 0; i < 8; i++) expect(parts.map((p) => p.text).join(" ")).toContain(`第${i}句`);
  });
  it("plans typing before each send, respects delay, stays deterministic and differentiates cadence", () => {
    const raw = "第一条。<secho:split><secho:delay:1200>第二条。";
    const plan = planChatDelivery(raw, bursty(), "telegram");
    expect(plan).toEqual(planChatDelivery(raw, bursty(), "telegram"));
    expect(plan[0]!.typingAfterMs).toBe(0);
    expect(plan[0]!.sendAfterMs).toBeGreaterThan(0);
    expect(plan[1]!.typingAfterMs - plan[0]!.sendAfterMs).toBeGreaterThanOrEqual(1200);
    expect(plan[1]!.sendAfterMs).toBeGreaterThan(plan[1]!.typingAfterMs);
    const slow = planChatDelivery(
      "你好。",
      speechProfileSchema.parse({ cadence: "slow" }),
      "telegram",
    );
    const fast = planChatDelivery("你好。", bursty(), "telegram");
    expect(slow[0]!.sendAfterMs).toBeGreaterThan(fast[0]!.sendAfterMs);
  });
});
