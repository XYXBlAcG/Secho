import type { MemoryDto, MemoryKind } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  MEMORY_KIND_LABELS,
  MEMORY_KIND_ORDER,
  groupMemoriesByKind,
  isSensitiveMemory,
  parseMemoryEditInput,
  resolveSnapshotMemories,
} from "./memory.ts";

const CHARACTER_ID = "11111111-1111-4111-8111-111111111111";

function memory(id: string, kind: MemoryKind, overrides: Partial<MemoryDto> = {}): MemoryDto {
  return {
    id,
    characterId: CHARACTER_ID,
    realm: "companion",
    kind,
    scope: "character_user",
    content: `${id} 的内容`,
    importance: 5,
    confidence: 0.8,
    sensitivity: "normal",
    status: "active",
    sourceMessageIds: [],
    createdAt: "2026-11-15T00:00:00.000Z",
    updatedAt: "2026-11-15T00:00:00.000Z",
    ...overrides,
  };
}

describe("记忆 kind", () => {
  it("固定顺序覆盖全部 kind", () => {
    expect(MEMORY_KIND_ORDER).toEqual([
      "boundary",
      "preference",
      "fact",
      "promise",
      "relationship_event",
      "episode",
      "summary",
    ]);
  });

  it("中文标签单一来源", () => {
    expect(MEMORY_KIND_LABELS).toEqual({
      boundary: "边界",
      preference: "偏好",
      fact: "事实",
      promise: "承诺",
      relationship_event: "关系",
      episode: "事件",
      summary: "摘要",
    });
  });
});

describe("按 kind 分组", () => {
  it("按固定顺序输出非空分组，组内保持原顺序", () => {
    const groups = groupMemoriesByKind([
      memory("episode-1", "episode"),
      memory("fact-1", "fact"),
      memory("boundary-1", "boundary"),
      memory("preference-1", "preference"),
      memory("preference-2", "preference"),
    ]);
    expect(groups.map((group) => group.kind)).toEqual([
      "boundary",
      "preference",
      "fact",
      "episode",
    ]);
    expect(groups.map((group) => group.label)).toEqual(["边界", "偏好", "事实", "事件"]);
    expect(groups[1]?.memories.map((item) => item.id)).toEqual(["preference-1", "preference-2"]);
  });

  it("空列表返回空数组", () => {
    expect(groupMemoriesByKind([])).toEqual([]);
  });
});

describe("敏感标记", () => {
  it("仅 sensitive 与 secret 需要标记", () => {
    expect(isSensitiveMemory("normal")).toBe(false);
    expect(isSensitiveMemory("sensitive")).toBe(true);
    expect(isSensitiveMemory("secret")).toBe(true);
  });
});

describe("编辑校验", () => {
  it("去空白后返回待更新字段", () => {
    expect(parseMemoryEditInput({ content: "  对方喜欢热牛奶  ", importance: 7 })).toEqual({
      input: { content: "对方喜欢热牛奶", importance: 7 },
      error: null,
    });
  });

  it("内容不能为空或超出长度", () => {
    expect(parseMemoryEditInput({ content: "   ", importance: 5 }).input).toBeNull();
    expect(parseMemoryEditInput({ content: "  ", importance: 5 }).error).not.toBeNull();
    expect(parseMemoryEditInput({ content: "记".repeat(501), importance: 5 }).input).toBeNull();
    expect(parseMemoryEditInput({ content: "记".repeat(500), importance: 5 }).input).toEqual({
      content: "记".repeat(500),
      importance: 5,
    });
  });

  it("重要性必须是 1-10 的整数", () => {
    expect(parseMemoryEditInput({ content: "内容", importance: 0 }).input).toBeNull();
    expect(parseMemoryEditInput({ content: "内容", importance: 11 }).input).toBeNull();
    expect(parseMemoryEditInput({ content: "内容", importance: 7.5 }).input).toBeNull();
    expect(parseMemoryEditInput({ content: "内容", importance: 1 }).input).toEqual({
      content: "内容",
      importance: 1,
    });
    expect(parseMemoryEditInput({ content: "内容", importance: 10 }).input).toEqual({
      content: "内容",
      importance: 10,
    });
  });
});

describe("快照记忆映射", () => {
  const memories = [
    memory("a", "fact", { content: "A 内容" }),
    memory("b", "preference", { content: "B 内容" }),
  ];

  it("按快照顺序映射内容", () => {
    expect(resolveSnapshotMemories(["b", "a"], memories).map((item) => item.content)).toEqual([
      "B 内容",
      "A 内容",
    ]);
  });

  it("忽略缺失的记忆 id", () => {
    expect(resolveSnapshotMemories(["a", "missing"], memories).map((item) => item.id)).toEqual([
      "a",
    ]);
  });

  it("空 id 列表返回空数组", () => {
    expect(resolveSnapshotMemories([], memories)).toEqual([]);
  });
});
