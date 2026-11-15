import type { ProfileReviewDto, ProfileReviewStatus } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { normalizeProfileReviewContent, visibleProfileReviews } from "./profile-review.ts";

const CHARACTER_ID = "11111111-1111-4111-8111-111111111111";

function review(
  id: string,
  createdAt: string,
  status: ProfileReviewStatus = "pending",
  content = `${id} 的内容`,
): ProfileReviewDto {
  return {
    id,
    characterId: CHARACTER_ID,
    content,
    sensitivity: "normal",
    status,
    createdAt,
    reviewedAt: status === "pending" ? null : "2026-11-15T12:00:00.000Z",
  };
}

describe("待审阅画像排序", () => {
  it("按 createdAt 倒序，最新在前", () => {
    const visible = visibleProfileReviews([
      review("older", "2026-11-01T08:00:00.000Z"),
      review("newest", "2026-11-15T08:00:00.000Z"),
      review("middle", "2026-11-08T08:00:00.000Z"),
    ]);
    expect(visible.map((item) => item.id)).toEqual(["newest", "middle", "older"]);
  });

  it("相同时间保持原顺序且不修改入参", () => {
    const input = [
      review("first", "2026-11-15T08:00:00.000Z"),
      review("second", "2026-11-15T08:00:00.000Z"),
    ];
    expect(visibleProfileReviews(input).map((item) => item.id)).toEqual(["first", "second"]);
    expect(input.map((item) => item.id)).toEqual(["first", "second"]);
  });

  it("空列表返回空数组", () => {
    expect(visibleProfileReviews([])).toEqual([]);
  });
});

describe("待审阅画像过滤", () => {
  it("只保留 pending 状态", () => {
    const visible = visibleProfileReviews([
      review("pending", "2026-11-15T08:00:00.000Z", "pending"),
      review("accepted", "2026-11-15T09:00:00.000Z", "accepted"),
      review("dismissed", "2026-11-15T10:00:00.000Z", "dismissed"),
    ]);
    expect(visible.map((item) => item.id)).toEqual(["pending"]);
  });

  it("过滤后再排序", () => {
    const visible = visibleProfileReviews([
      review("accepted-new", "2026-11-15T12:00:00.000Z", "accepted"),
      review("pending-old", "2026-11-01T08:00:00.000Z"),
      review("pending-new", "2026-11-15T08:00:00.000Z"),
    ]);
    expect(visible.map((item) => item.id)).toEqual(["pending-new", "pending-old"]);
  });
});

describe("画像内容换行", () => {
  it("统一 CRLF 与 CR 为 LF", () => {
    expect(normalizeProfileReviewContent("你叫阿澄。\r\n你住在杭州。\r你养了一只猫。")).toBe(
      "你叫阿澄。\n你住在杭州。\n你养了一只猫。",
    );
  });

  it("去掉首尾空白但保留行内与空行", () => {
    expect(normalizeProfileReviewContent("\n  你叫阿澄。\n\n  你晚上喝热牛奶。  \n")).toBe(
      "你叫阿澄。\n\n  你晚上喝热牛奶。",
    );
  });

  it("纯空白内容返回空字符串", () => {
    expect(normalizeProfileReviewContent(" \r\n\t ")).toBe("");
  });
});
