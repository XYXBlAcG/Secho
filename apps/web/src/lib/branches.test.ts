import { describe, expect, it } from "vitest";
import { adjacentBranchId, adjacentBranchIndex, branchPositionLabel } from "./branches.ts";

const branches = {
  index: 1,
  total: 3,
  branches: [{ id: "a" }, { id: "b" }, { id: "c" }],
};

describe("branchPositionLabel", () => {
  it("以 1 为起点展示", () => {
    expect(branchPositionLabel(0, 2)).toBe("1/2");
    expect(branchPositionLabel(1, 2)).toBe("2/2");
  });
});

describe("adjacentBranchIndex", () => {
  it("在首尾之间循环", () => {
    expect(adjacentBranchIndex(0, 3, -1)).toBe(2);
    expect(adjacentBranchIndex(0, 3, 1)).toBe(1);
    expect(adjacentBranchIndex(2, 3, 1)).toBe(0);
    expect(adjacentBranchIndex(2, 3, -1)).toBe(1);
  });

  it("没有兄弟分支时不可导航", () => {
    expect(adjacentBranchIndex(0, 1, 1)).toBeNull();
    expect(adjacentBranchIndex(0, 1, -1)).toBeNull();
  });

  it("越界索引不可导航", () => {
    expect(adjacentBranchIndex(-1, 3, 1)).toBeNull();
    expect(adjacentBranchIndex(3, 3, 1)).toBeNull();
  });
});

describe("adjacentBranchId", () => {
  it("返回目标兄弟消息 id", () => {
    expect(adjacentBranchId(branches, -1)).toBe("a");
    expect(adjacentBranchId(branches, 1)).toBe("c");
  });

  it("单分支返回 null", () => {
    expect(adjacentBranchId({ index: 0, total: 1, branches: [{ id: "a" }] }, 1)).toBeNull();
  });
});
