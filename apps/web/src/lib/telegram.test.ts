import type { TelegramLinkDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  formatBindCodeCountdown,
  isBindCodeExpired,
  sortTelegramLinks,
  telegramChatLabel,
  telegramLinkStatusLabel,
  telegramTokenLabel,
  validateTelegramBotToken,
} from "./telegram.ts";

const NOW = Date.parse("2026-11-15T08:00:00.000Z");

const TOKEN = "123456789:AAFakeBotTokenForE2E-abcdef123456";

function link(
  id: string,
  status: TelegramLinkDto["status"],
  linkedAt: string,
  overrides: Partial<TelegramLinkDto> = {},
): TelegramLinkDto {
  return {
    id,
    chatId: "900000123456",
    username: "secho_user",
    status,
    linkedAt,
    revokedAt: status === "revoked" ? "2026-11-15T07:30:00.000Z" : null,
    ...overrides,
  };
}

describe("telegramTokenLabel", () => {
  it("只展示末四位 hint", () => {
    expect(telegramTokenLabel("…3456")).toBe("已保存 …3456");
  });

  it("缺少 hint 时退化为已保存", () => {
    expect(telegramTokenLabel(null)).toBe("已保存 Bot Token");
  });
});

describe("validateTelegramBotToken", () => {
  it("空值提示粘贴", () => {
    expect(validateTelegramBotToken("")).toBe("粘贴 Bot Token");
    expect(validateTelegramBotToken("   ")).toBe("粘贴 Bot Token");
  });

  it("长度不符合契约时提示格式不正确", () => {
    expect(validateTelegramBotToken("123:abc")).toBe("Token 格式不正确");
    expect(validateTelegramBotToken("a".repeat(201))).toBe("Token 格式不正确");
  });

  it("合法 Token 去除首尾空白后通过", () => {
    expect(validateTelegramBotToken(`  ${TOKEN}  `)).toBeNull();
  });
});

describe("telegramChatLabel", () => {
  it("优先展示 @username", () => {
    expect(telegramChatLabel(link("1", "active", "2026-11-15T07:00:00.000Z"))).toBe("@secho_user");
  });

  it("无 username 时 chatId 只保留末四位", () => {
    expect(
      telegramChatLabel(link("1", "active", "2026-11-15T07:00:00.000Z", { username: null })),
    ).toBe("…3456");
  });
});

describe("telegramLinkStatusLabel", () => {
  it("状态文案单一来源", () => {
    expect(telegramLinkStatusLabel("active")).toBe("已绑定");
    expect(telegramLinkStatusLabel("revoked")).toBe("已解绑");
  });
});

describe("sortTelegramLinks", () => {
  it("active 优先，同状态按 linkedAt 倒序，且不修改入参", () => {
    const links = [
      link("old-active", "active", "2026-11-15T06:00:00.000Z"),
      link("revoked", "revoked", "2026-11-15T07:50:00.000Z"),
      link("new-active", "active", "2026-11-15T07:40:00.000Z"),
    ];
    expect(sortTelegramLinks(links).map((item) => item.id)).toEqual([
      "new-active",
      "old-active",
      "revoked",
    ]);
    expect(links.map((item) => item.id)).toEqual(["old-active", "revoked", "new-active"]);
  });
});

describe("绑定码倒计时", () => {
  it("按秒向上取整显示剩余时间", () => {
    const expiresAt = new Date(NOW + 10 * 60 * 1000).toISOString();
    expect(formatBindCodeCountdown(expiresAt, NOW)).toBe("剩余 10:00");
    expect(formatBindCodeCountdown(expiresAt, NOW + 1000)).toBe("剩余 9:59");
    expect(formatBindCodeCountdown(expiresAt, NOW + 599_000)).toBe("剩余 0:01");
  });

  it("到期与过期后显示已过期", () => {
    const expiresAt = new Date(NOW + 5000).toISOString();
    expect(isBindCodeExpired(expiresAt, NOW)).toBe(false);
    expect(isBindCodeExpired(expiresAt, NOW + 5000)).toBe(true);
    expect(formatBindCodeCountdown(expiresAt, NOW + 5000)).toBe("已过期");
    expect(formatBindCodeCountdown(expiresAt, NOW + 60_000)).toBe("已过期");
  });
});
