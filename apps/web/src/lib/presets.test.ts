import { describe, expect, it } from "vitest";
import { PRESET_VISIBLE_TAG_COUNT, summarizePresetTags } from "./presets.ts";

describe("summarizePresetTags", () => {
  it("shows at most the visible tag count", () => {
    expect(PRESET_VISIBLE_TAG_COUNT).toBe(2);
    expect(summarizePresetTags(["青春", "傲娇", "败犬"])).toEqual({
      visible: ["青春", "傲娇"],
      hiddenCount: 1,
    });
  });

  it("keeps short tag lists intact", () => {
    expect(summarizePresetTags(["日常"])).toEqual({ visible: ["日常"], hiddenCount: 0 });
    expect(summarizePresetTags([])).toEqual({ visible: [], hiddenCount: 0 });
  });
});
