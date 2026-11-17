import type { CharacterDto, ConversationDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  conversationPreview,
  conversationTitle,
  conversationsForCharacter,
  latestConversationByCharacter,
  sortConversationsByActivity,
} from "./conversations.ts";
import { formatConversationTime } from "./time.ts";

const BASE_ISO = "2026-01-01T08:00:00.000Z";

function conversation(
  overrides: Partial<ConversationDto> & Pick<ConversationDto, "id">,
): ConversationDto {
  return {
    characterId: "00000000-0000-4000-8000-000000000001",
    characterVersionId: "00000000-0000-4000-8000-000000000002",
    mode: "companion",
    title: null,
    activeLeafMessageId: null,
    lastMessageAt: null,
    lastMessagePreview: null,
    createdAt: BASE_ISO,
    ...overrides,
  };
}

function character(id: string, name: string): CharacterDto {
  return {
    id,
    name,
    nickname: null,
    visibility: "private",
    personaFrozen: false,
    currentVersion: {
      id: "00000000-0000-4000-8000-000000000010",
      version: 1,
      core: {
        description: "设定",
        personality: "",
        scenario: "",
        firstMessage: "",
        exampleDialogue: "",
      },
      profile: null,
      attributeWeights: {},
      createdAt: BASE_ISO,
    },
    createdAt: BASE_ISO,
  };
}

describe("sortConversationsByActivity", () => {
  it("orders by last message time and falls back to creation time", () => {
    const older = conversation({
      id: "a",
      createdAt: "2026-01-01T08:00:00.000Z",
      lastMessageAt: "2026-01-02T08:00:00.000Z",
    });
    const newer = conversation({
      id: "b",
      createdAt: "2026-01-01T09:00:00.000Z",
      lastMessageAt: "2026-01-03T08:00:00.000Z",
    });
    const empty = conversation({ id: "c", createdAt: "2026-01-02T12:00:00.000Z" });

    expect(sortConversationsByActivity([older, empty, newer]).map((item) => item.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
  });

  it("keeps the input order stable for identical timestamps", () => {
    const first = conversation({ id: "a" });
    const second = conversation({ id: "b" });
    expect(sortConversationsByActivity([second, first]).map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("does not mutate the input", () => {
    const items = [
      conversation({ id: "a" }),
      conversation({ id: "b", lastMessageAt: "2026-01-05T08:00:00.000Z" }),
    ];
    sortConversationsByActivity(items);
    expect(items.map((item) => item.id)).toEqual(["a", "b"]);
  });
});

describe("latestConversationByCharacter", () => {
  it("picks the most recent conversation for each character", () => {
    const latest = latestConversationByCharacter([
      conversation({
        id: "a1",
        characterId: "c1",
        lastMessageAt: "2026-01-02T08:00:00.000Z",
      }),
      conversation({
        id: "a2",
        characterId: "c1",
        lastMessageAt: "2026-01-04T08:00:00.000Z",
      }),
      conversation({
        id: "b1",
        characterId: "c2",
        lastMessageAt: "2026-01-03T08:00:00.000Z",
      }),
    ]);

    expect(latest.get("c1")?.id).toBe("a2");
    expect(latest.get("c2")?.id).toBe("b1");
    expect(latest.size).toBe(2);
  });
});

describe("conversationsForCharacter", () => {
  it("filters and sorts conversations of a single character", () => {
    const items = conversationsForCharacter(
      [
        conversation({ id: "a1", characterId: "c1", createdAt: "2026-01-01T08:00:00.000Z" }),
        conversation({
          id: "a2",
          characterId: "c1",
          lastMessageAt: "2026-01-06T08:00:00.000Z",
        }),
        conversation({ id: "b1", characterId: "c2" }),
      ],
      "c1",
    );

    expect(items.map((item) => item.id)).toEqual(["a2", "a1"]);
  });
});

describe("conversationTitle", () => {
  it("prefers the character name", () => {
    const characters = new Map([["c1", character("c1", "八奈见杏菜")]]);
    expect(
      conversationTitle(conversation({ id: "a", characterId: "c1", title: "旧标题" }), characters),
    ).toBe("八奈见杏菜");
  });

  it("falls back to the conversation title and then a placeholder", () => {
    const characters = new Map<string, CharacterDto>();
    expect(conversationTitle(conversation({ id: "a", title: "旧标题" }), characters)).toBe(
      "旧标题",
    );
    expect(conversationTitle(conversation({ id: "b" }), characters)).toBe("角色");
  });
});

describe("conversationPreview", () => {
  it("uses the last message preview when present", () => {
    expect(
      conversationPreview(
        conversation({
          id: "a",
          lastMessageAt: "2026-01-02T08:00:00.000Z",
          lastMessagePreview: "今天也一起回家吧",
        }),
      ),
    ).toBe("今天也一起回家吧");
  });

  it("describes conversations without messages", () => {
    expect(conversationPreview(conversation({ id: "a" }))).toBe("还没有消息");
    expect(
      conversationPreview(conversation({ id: "b", lastMessageAt: "2026-01-02T08:00:00.000Z" })),
    ).toBe("（无内容）");
  });
});

describe("formatConversationTime", () => {
  const now = new Date("2026-01-05T12:00:00");

  it("shows the clock time for today", () => {
    expect(formatConversationTime("2026-01-05T09:30:00", now)).toBe("09:30");
  });

  it("shows 昨天 for the previous day", () => {
    expect(formatConversationTime("2026-01-04T23:00:00", now)).toBe("昨天");
  });

  it("shows month and day for older dates in the same year", () => {
    expect(formatConversationTime("2026-01-02T08:00:00", now)).toBe("1月2日");
  });

  it("shows the year for dates from another year", () => {
    expect(formatConversationTime("2025-12-31T08:00:00+08:00", now)).toBe("2025年12月31日");
  });
});
