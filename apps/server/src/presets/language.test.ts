import { describe, expect, it } from "vitest";
import type { CharacterProfile } from "@secho/contracts";
import { characterPresets } from "./index.ts";

const FORBIDDEN_WORDING = ["算账", "接住", "结算", "账单", "先审一遍", "审一遍"];
const DUPLICATED_PROTOCOL_RULES = ["只发", "不写动作", "旁白", "只写实际"];

function profileText(profile: CharacterProfile | null | undefined): string {
  if (profile === undefined || profile === null) return "";
  const pragmatics = profile.pragmatics;
  return [
    profile.speechStyle,
    pragmatics?.register,
    ...(pragmatics?.strategies ?? []).flatMap((strategy) => [strategy.when, strategy.example]),
    pragmatics?.rhetoric,
    pragmatics?.slang,
    pragmatics?.repair,
    profile.counterpart?.sharedKnowledge,
    ...(profile.counterpart?.userVoice ?? []),
    ...profile.exampleDialogues.flatMap((dialogue) => [dialogue.user, dialogue.assistant]),
  ]
    .filter((text): text is string => typeof text === "string")
    .join("\n");
}

describe("built-in preset language", () => {
  it.each(characterPresets)("$name avoids banned wording", (preset) => {
    const text = profileText(preset.profile);
    for (const word of FORBIDDEN_WORDING) expect(text).not.toContain(word);
  });

  it.each(characterPresets)("$name keeps protocol rules out of the character sheet", (preset) => {
    const speechStyle = preset.profile?.speechStyle ?? "";
    for (const rule of DUPLICATED_PROTOCOL_RULES) expect(speechStyle).not.toContain(rule);
  });

  it.each(characterPresets)("$name ships unique strategy ids and usable examples", (preset) => {
    const strategies = preset.profile?.pragmatics?.strategies ?? [];
    expect(strategies.length).toBeGreaterThanOrEqual(4);
    expect(new Set(strategies.map((strategy) => strategy.id)).size).toBe(strategies.length);
    for (const strategy of strategies) {
      expect(strategy.when.length).toBeGreaterThan(0);
      expect(strategy.example.length).toBeGreaterThan(4);
    }
  });

  it.each(characterPresets)("$name names its counterpart and gives user lines", (preset) => {
    const counterpart = preset.profile?.counterpart;
    expect(counterpart?.name.length ?? 0).toBeGreaterThan(0);
    expect(counterpart?.userVoice.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});
