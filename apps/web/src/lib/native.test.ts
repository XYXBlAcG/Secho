import { describe, expect, it } from "vitest";
import { appendAssistantDelta, displayAssistantText } from "./native.ts";

describe("displayAssistantText", () => {
  it("removes full-width and half-width action parentheticals", () => {
    expect(displayAssistantText("（轻轻叹气）今天有点累。(smiles) 不过没事。")).toBe(
      "今天有点累。 不过没事。",
    );
  });

  it("leaves ordinary sentences unchanged", () => {
    expect(displayAssistantText("今天天气不错，要不要一起出去走走？")).toBe(
      "今天天气不错，要不要一起出去走走？",
    );
  });

  it("folds split markers into line breaks without enabling multiple messages", () => {
    expect(displayAssistantText("第一句。<secho:split>第二句。")).toBe("第一句。\n第二句。");
  });

  it("removes sticker markers", () => {
    expect(displayAssistantText("给你<secho:sticker:happy>一个抱抱。")).toBe("给你一个抱抱。");
  });

  it("unwraps emoji markers and keeps their content", () => {
    expect(displayAssistantText("晚安<secho:emoji:🌙>。")).toBe("晚安🌙。");
  });

  it("returns an empty string for empty or marker-only replies", () => {
    expect(displayAssistantText("")).toBe("");
    expect(displayAssistantText("<secho:sticker:happy>")).toBe("");
    expect(displayAssistantText(" （点头） ")).toBe("");
  });

  it("strips actions that span the whole reply without breaking surrounding lines", () => {
    expect(displayAssistantText("（走到窗边）\n外面在下雨。\n（转头）")).toBe("外面在下雨。");
  });
});

describe("appendAssistantDelta", () => {
  it("concatenates raw deltas without sanitizing across chunk boundaries", () => {
    const raw = appendAssistantDelta("（笑", "）早上好。");
    expect(raw).toBe("（笑）早上好。");
    expect(displayAssistantText(raw)).toBe("早上好。");
  });

  it("keeps raw protocol markers for display-time sanitization", () => {
    const raw = appendAssistantDelta("句子。", "<secho:split>下一句。");
    expect(raw).toBe("句子。<secho:split>下一句。");
    expect(displayAssistantText(raw)).toBe("句子。\n下一句。");
  });
});
