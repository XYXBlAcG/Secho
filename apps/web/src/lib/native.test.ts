import { CHAT_STICKER_EMOJI, CHAT_STICKER_INTENTS } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  appendAssistantDelta,
  displayAssistantText,
  renderStickerIntentMarkers,
} from "./native.ts";

describe("renderStickerIntentMarkers", () => {
  it("renders every known sticker intent as its emoji", () => {
    expect(
      CHAT_STICKER_INTENTS.map((intent) => renderStickerIntentMarkers(`<secho:sticker:${intent}>`)),
    ).toEqual(CHAT_STICKER_INTENTS.map((intent) => CHAT_STICKER_EMOJI[intent]));
  });

  it("drops unknown sticker intents", () => {
    expect(renderStickerIntentMarkers("给你<secho:sticker:happy>一个抱抱。")).toBe(
      "给你一个抱抱。",
    );
  });

  it("ignores whitespace around the intent", () => {
    expect(renderStickerIntentMarkers("<secho:sticker: 开心 >")).toBe("😄");
  });

  it("keeps sticker order and surrounding text", () => {
    expect(renderStickerIntentMarkers("<secho:sticker:开心>你好<secho:sticker:害羞>")).toBe(
      "😄你好😳",
    );
  });

  it("leaves non-sticker markers untouched", () => {
    expect(renderStickerIntentMarkers("晚安<secho:emoji:🌙><secho:split>")).toBe(
      "晚安<secho:emoji:🌙><secho:split>",
    );
  });
});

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

  it("renders sticker intents as emoji", () => {
    expect(displayAssistantText("给你<secho:sticker:开心>一个抱抱。")).toBe("给你😄一个抱抱。");
  });

  it("drops unknown sticker intent markers", () => {
    expect(displayAssistantText("给你<secho:sticker:happy>一个抱抱。")).toBe("给你一个抱抱。");
  });

  it("keeps sticker emoji and their order while stripping actions", () => {
    expect(
      displayAssistantText("（点头）<secho:sticker:开心>你好<secho:sticker:委屈>（低头）"),
    ).toBe("😄你好🥺");
  });

  it("renders sticker-only replies as emoji", () => {
    expect(displayAssistantText("<secho:sticker:晚安>")).toBe("🌙");
    expect(displayAssistantText("<secho:sticker:开心><secho:sticker:委屈>")).toBe("😄🥺");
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

it("hides complete and partial delay protocol while streaming", () => {
  expect(displayAssistantText("先说一句<secho:delay:12")).toBe("先说一句");
  expect(displayAssistantText("先说一句<secho:split><secho:delay:1200>再补一句")).toBe(
    "先说一句\n再补一句",
  );
});
