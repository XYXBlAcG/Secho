import { describe, expect, it } from "vitest";
import { buildAmiyaCases, buildCharacterDialogueCases } from "../scripts/eval-import.ts";

describe("eval import builders", () => {
  it("pairs baseline and candidate turns with context for the dialogue dataset", () => {
    const sessions = [
      {
        stage: "baseline",
        character: "senjougahara_hitagi",
        scenario: "ordinary",
        channel: "web",
        turns: [
          { user: "今天有空吗？", raw: "有。", publicText: "有。" },
          { user: "陪我去书店。", raw: "行吧。", publicText: "行吧。" },
        ],
      },
      {
        stage: "candidate",
        character: "senjougahara_hitagi",
        scenario: "ordinary",
        channel: "web",
        turns: [
          { user: "今天有空吗？", raw: "嗯。", publicText: "嗯。" },
          { user: "陪我去书店。", raw: "你挑书，我站着。", publicText: "你挑书，我站着。" },
        ],
      },
      {
        stage: "turns-before",
        character: "senjougahara_hitagi",
        scenario: "turn-batches",
        channel: "telegram",
        turns: [{ user: "在吗", raw: "在。", publicText: "在。" }],
      },
      {
        stage: "turns-refined",
        character: "senjougahara_hitagi",
        scenario: "turn-batches",
        channel: "telegram",
        turns: [{ user: "在吗", raw: "我在。", publicText: "我在。" }],
      },
    ];

    const cases = buildCharacterDialogueCases({ sessions });

    expect(cases).toHaveLength(3);
    const second = cases.find((item) => item.caseKey.endsWith("/2"));
    expect(second?.characterName).toBe("战场原黑仪");
    expect(second?.counterpartName).toBe("阿良良木历");
    expect(second?.prehistory).toEqual([
      { speaker: "user", text: "今天有空吗？" },
      { speaker: "character", text: "有。" },
    ]);
    expect(second?.samples.map((sample) => sample.deliveredText)).toEqual([
      "行吧。",
      "你挑书，我站着。",
    ]);
    const refined = cases.find((item) => item.caseKey.includes("turns-before-turns-refined"));
    expect(refined?.samples.map((sample) => sample.deliveredText)).toEqual(["在。", "我在。"]);
  });

  it("pairs the first two versions of each amiya scenario", () => {
    const sessions = [
      {
        label: "v1/rest",
        messages: [
          { senderType: "user", content: "早点休息。" },
          { senderType: "character", content: "嗯，博士也是。" },
        ],
        snapshots: [{ template_version: "chat-v12" }],
      },
      {
        label: "v2/rest",
        messages: [
          { senderType: "user", content: "早点休息。" },
          { senderType: "character", content: "好。您也早点睡。" },
        ],
        snapshots: [{ template_version: "chat-v13" }],
      },
      {
        label: "v1/talulah",
        messages: [{ senderType: "user", content: "塔露拉上岛了吗？" }],
      },
    ];

    const cases = buildAmiyaCases({ sessions });

    expect(cases).toHaveLength(1);
    expect(cases[0]?.caseKey).toBe("amiya-search-vision/rest");
    expect(cases[0]?.samples.map((sample) => sample.deliveredText)).toEqual([
      "嗯，博士也是。",
      "好。您也早点睡。",
    ]);
    expect(cases[0]?.samples.map((sample) => sample.variantLabel)).toEqual(["v1", "v2"]);
  });
});
