import { describe, expect, it } from "vitest";
import type { LoreEntry } from "./entities.ts";
import { selectLoreEntries } from "./lorebook.ts";

function lore(overrides: Partial<LoreEntry> = {}): LoreEntry {
  return {
    id: overrides.id ?? "lore-1",
    characterVersionId: "version-1",
    keys: ["书店"],
    secondaryKeys: [],
    content: "书店在旧城区，晚上十点打烊。",
    enabled: true,
    constant: false,
    selective: false,
    insertionOrder: 0,
    position: "before_char",
    caseSensitive: false,
    name: "书店",
    ...overrides,
  };
}

describe("selectLoreEntries", () => {
  it("matches keyword entries against the recent text", () => {
    const selected = selectLoreEntries([lore()], { text: "今晚去书店看看" });
    expect(selected.map((entry) => entry.id)).toEqual(["lore-1"]);
  });

  it("always includes constant entries", () => {
    const selected = selectLoreEntries([lore({ constant: true })], { text: "无关内容" });
    expect(selected).toHaveLength(1);
  });

  it("requires secondary keys for selective entries", () => {
    const entry = lore({ keys: ["书店"], secondaryKeys: ["打烊"], selective: true });
    expect(selectLoreEntries([entry], { text: "去书店" })).toEqual([]);
    expect(selectLoreEntries([entry], { text: "去书店，快打烊了" }).map((item) => item.id)).toEqual(
      ["lore-1"],
    );
  });

  it("ignores disabled entries and empty content", () => {
    expect(selectLoreEntries([lore({ enabled: false })], { text: "书店" })).toEqual([]);
    expect(selectLoreEntries([lore({ content: "  " })], { text: "书店" })).toEqual([]);
  });

  it("respects the character budget and entry cap", () => {
    const entries = Array.from({ length: 4 }, (_, index) =>
      lore({ id: `lore-${index}`, content: "x".repeat(60) }),
    );
    const selected = selectLoreEntries(entries, { text: "书店", maxChars: 130 });
    expect(selected).toHaveLength(2);
    const capped = selectLoreEntries(entries, { text: "书店", maxEntries: 1 });
    expect(capped).toHaveLength(1);
  });

  it("sorts matches by insertion order for rendering", () => {
    const entries = [
      lore({ id: "later", insertionOrder: 10 }),
      lore({ id: "earlier", insertionOrder: 1 }),
    ];
    expect(selectLoreEntries(entries, { text: "书店" }).map((entry) => entry.id)).toEqual([
      "earlier",
      "later",
    ]);
  });

  it("supports case sensitive matching", () => {
    const entry = lore({ keys: ["Tavern"], caseSensitive: true });
    expect(selectLoreEntries([entry], { text: "the tavern" })).toEqual([]);
    expect(selectLoreEntries([entry], { text: "the Tavern" })).toHaveLength(1);
  });
});
