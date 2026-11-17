import { describe, expect, it } from "vitest";
import {
  CHAT_STICKER_INTENTS,
  chatChannelSchema,
  extractStickerIntents,
  getChatNativeProtocolRules,
  splitChatReply,
  stripActionText,
  stripChatMarkers,
} from "./chat-native.ts";

describe("chat native helpers", () => {
  it("removes full width and half width action spans", () => {
    expect(stripActionText("（歪头）刚才说到哪了？(笑)继续。")).toBe("刚才说到哪了？继续。");
    expect(stripActionText("（轻轻叹气）\n\n再说一次。")).toBe("再说一次。");
  });

  it("keeps text when no action spans exist", () => {
    expect(stripActionText("今天吃什么？")).toBe("今天吃什么？");
  });

  it("splits replies on the split marker and cleans each segment", () => {
    const segments = splitChatReply(
      "温水，你来了。（挥手）<secho:split>面包给你。<secho:split>所以，今天陪我吗？",
      { allowMultiple: true },
    );
    expect(segments).toEqual(["温水，你来了。", "面包给你。", "所以，今天陪我吗？"]);
  });

  it("collapses to a single cleaned message when multiple messages are disabled", () => {
    const segments = splitChatReply("第一段。<secho:split>第二段。（笑）", {
      allowMultiple: false,
    });
    expect(segments).toEqual(["第一段。\n第二段。"]);
  });

  it("strips markers and returns emoji characters", () => {
    expect(stripChatMarkers("好啊<secho:emoji:🥺>")).toBe("好啊🥺");
  });

  it("extracts unique sticker intents", () => {
    expect(
      extractStickerIntents("开心<secho:sticker:开心><secho:sticker:开心><secho:sticker:吃饭>"),
    ).toEqual(["开心", "吃饭"]);
  });

  it("strips sticker markers and keeps emoji content when segmenting is allowed", () => {
    const segments = splitChatReply(
      "好啊<secho:emoji:🥺><secho:split><secho:sticker:开心>第二段。<secho:split><secho:sticker:晚安>",
      { allowMultiple: true },
    );
    expect(segments).toEqual(["好啊🥺", "第二段。"]);
  });
});

describe("chat channel", () => {
  it("accepts only web and telegram", () => {
    expect(chatChannelSchema.parse("web")).toBe("web");
    expect(chatChannelSchema.parse("telegram")).toBe("telegram");
    expect(chatChannelSchema.safeParse("stage").success).toBe(false);
  });

  it("lists the supported sticker intents in display order", () => {
    expect(CHAT_STICKER_INTENTS).toEqual([
      "开心",
      "委屈",
      "得意",
      "害羞",
      "无语",
      "吃饭",
      "生气",
      "晚安",
    ]);
  });
});

describe("getChatNativeProtocolRules", () => {
  const webRules = getChatNativeProtocolRules("web");
  const telegramRules = getChatNativeProtocolRules("telegram");

  it("keeps web replies in a single message without split markers", () => {
    expect(webRules).toContain("只输出一条");
    expect(webRules).toContain("不要输出 <secho:split>");
    expect(webRules).not.toContain("最多 4 段");
    expect(webRules).not.toContain("<secho:sticker:");
  });

  it("enables short multi message replies, split markers and stickers on telegram", () => {
    expect(telegramRules).toContain("最多 4 段");
    expect(telegramRules).toContain("<secho:split>");
    expect(telegramRules).toContain("贴纸");
    expect(telegramRules).toContain("<secho:sticker:开心>");
    expect(telegramRules).not.toContain("只输出一条");
  });

  it("forbids bracket actions, narration and setting explanations on every channel", () => {
    for (const rules of [webRules, telegramRules]) {
      expect(rules).toContain("不要写括号动作");
      expect(rules).toContain("旁白");
      expect(rules).toContain("不要解释设定");
      expect(rules).toContain("emoji");
    }
  });

  it("differs between channels", () => {
    expect(webRules).not.toBe(telegramRules);
  });

  it("applies speech habits only to the channels that deliver them", () => {
    const speech = {
      cadence: "bursty" as const,
      fragmentRate: 0.8,
      punctuationless: 0.6,
      typoRate: 0,
      emojiRate: 0.2,
      stickerRate: 0.25,
      fillers: ["诶", "可是"],
    };
    const web = getChatNativeProtocolRules("web", speech);
    const telegram = getChatNativeProtocolRules("telegram", speech);
    expect(web).toContain("语气词参考：诶、可是");
    expect(web).toContain("普通emoji偶尔用");
    expect(web).not.toContain("轻快连发");
    expect(web).not.toContain("贴纸只在情绪合适时用");
    expect(telegram).toContain("轻快连发");
    expect(telegram).toContain("贴纸只在情绪合适时用");
  });
});
