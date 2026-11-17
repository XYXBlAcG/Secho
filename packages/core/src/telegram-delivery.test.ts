import { describe, expect, it } from "vitest";
import { planChatDelivery, speechProfileSchema } from "@secho/contracts";
import { buildTelegramReplyMessages, splitTelegramText } from "./telegram-delivery.ts";

const now = new Date("2026-11-16T00:00:00Z");

describe("Telegram delivery lifecycle", () => {
  it("persists typing and sending separately and keeps a later supplement ordered", () => {
    let id = 0;
    const plan = planChatDelivery(
      "先说一句。<secho:split><secho:delay:1200>再补一句。",
      speechProfileSchema.parse({ cadence: "measured" }),
      "telegram",
    );
    const messages = buildTelegramReplyMessages(plan, {
      chatId: "42",
      now,
      ids: { next: () => String(++id) },
    });
    expect(messages.map((message) => message.kind)).toEqual(["typing", "text", "typing", "text"]);
    expect(messages.map((message) => message.createdAt.getTime())).toEqual(
      [...messages.map((message) => message.createdAt.getTime())].sort((a, b) => a - b),
    );
    expect(messages[1]!.createdAt.getTime()).toBeGreaterThan(messages[0]!.createdAt.getTime());
    expect(
      messages[2]!.createdAt.getTime() - messages[1]!.createdAt.getTime(),
    ).toBeGreaterThanOrEqual(1200);
    expect(
      messages.filter((message) => message.kind === "text").map((message) => message.text),
    ).toEqual(["先说一句。", "再补一句。"]);
  });
  it("chunks transport limits without splitting surrogate pairs or losing content", () => {
    const text = `${"a".repeat(4095)}😀${"b".repeat(4096)}`;
    const chunks = splitTelegramText(text);
    expect(chunks.join("")).toBe(text);
    expect(chunks.every((chunk) => chunk.length <= 4096)).toBe(true);
    expect(chunks[0]).toHaveLength(4095);
  });
});
