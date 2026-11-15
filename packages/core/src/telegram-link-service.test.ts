import { describe, expect, it } from "vitest";
import { ChatServiceError } from "./errors.ts";
import { TelegramLinkService } from "./telegram-link-service.ts";
import { TelegramSettingsService } from "./telegram-settings-service.ts";
import { createSecretCipher } from "./crypto.ts";
import {
  createFixedClock,
  createSequentialIds,
  InMemoryTelegramRepository,
} from "./testing/in-memory.ts";

const MATERIAL = "0123456789abcdef0123456789abcdef";
const BOT_TOKEN = "123456789:AAH4xKmZq3T9wYtExampleTokenValue";

function createFixture() {
  const telegram = new InMemoryTelegramRepository();
  const clock = createFixedClock();
  const ids = createSequentialIds("link");
  const settings = new TelegramSettingsService({
    settings: telegram,
    cipher: createSecretCipher(MATERIAL),
    clock,
  });
  const links = new TelegramLinkService({ telegram, ids, clock });
  return { telegram, clock, settings, links };
}

async function configure(fixture: ReturnType<typeof createFixture>): Promise<void> {
  await fixture.settings.save({ botToken: BOT_TOKEN }, "admin");
}

describe("TelegramLinkService", () => {
  it("refuses to create a bind code before a bot token is configured", async () => {
    const { links } = createFixture();
    await expect(links.createBindCode("user-1")).rejects.toMatchObject({
      code: "telegram_not_configured",
    });
  });

  it("creates a six character uppercase code with a ten minute ttl", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const created = await fixture.links.createBindCode("user-1");
    expect(created.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(new Date(created.expiresAt).getTime()).toBe(
      fixture.clock.now().getTime() + 10 * 60 * 1000,
    );
  });

  it("reuses the unexpired unused code of the same user", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const first = await fixture.links.createBindCode("user-1");
    fixture.clock.advance(9 * 60 * 1000);
    expect(await fixture.links.createBindCode("user-1")).toEqual(first);
  });

  it("issues a new code once the previous one expired", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const first = await fixture.links.createBindCode("user-1");
    fixture.clock.advance(10 * 60 * 1000);
    const second = await fixture.links.createBindCode("user-1");
    expect(second.code).not.toBe(first.code);
    expect(new Date(second.expiresAt).getTime()).toBeGreaterThan(
      new Date(first.expiresAt).getTime(),
    );
  });

  it("redeems a valid code and creates an active link", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const created = await fixture.links.createBindCode("user-1");
    const link = await fixture.links.redeem(created.code, "100200300", "alice");
    expect(link).toMatchObject({
      id: "link-1",
      userId: "user-1",
      chatId: "100200300",
      username: "alice",
      status: "active",
      revokedAt: null,
      linkedAt: fixture.clock.now(),
    });
    expect(await fixture.links.listLinks("user-1")).toEqual([
      {
        id: "link-1",
        chatId: "100200300",
        username: "alice",
        status: "active",
        linkedAt: fixture.clock.now().toISOString(),
        revokedAt: null,
      },
    ]);
    expect(await fixture.links.listLinks("user-2")).toEqual([]);
  });

  it("normalizes the code typed by the user", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const created = await fixture.links.createBindCode("user-1");
    const link = await fixture.links.redeem(` ${created.code.toLowerCase()} `, "100200300", null);
    expect(link.userId).toBe("user-1");
    expect(link.username).toBeNull();
  });

  it("rejects unknown and expired codes", async () => {
    const fixture = createFixture();
    await configure(fixture);
    await expect(fixture.links.redeem("ZZZZZZ", "100200300", null)).rejects.toMatchObject({
      code: "invalid_bind_code",
    });
    const created = await fixture.links.createBindCode("user-1");
    fixture.clock.advance(10 * 60 * 1000);
    await expect(fixture.links.redeem(created.code, "100200300", null)).rejects.toMatchObject({
      code: "invalid_bind_code",
    });
  });

  it("returns the existing link when the same chat redeems the used code again", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const created = await fixture.links.createBindCode("user-1");
    const first = await fixture.links.redeem(created.code, "100200300", "alice");
    const again = await fixture.links.redeem(created.code, "100200300", "alice");
    expect(again.id).toBe(first.id);
    expect(await fixture.links.listLinks("user-1")).toHaveLength(1);
  });

  it("rejects a used code when the chat is not bound to the code owner", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const created = await fixture.links.createBindCode("user-1");
    await fixture.links.redeem(created.code, "100200300", "alice");
    await expect(fixture.links.redeem(created.code, "400500600", null)).rejects.toMatchObject({
      code: "invalid_bind_code",
    });
  });

  it("rejects binding a chat that already belongs to another user", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const first = await fixture.links.createBindCode("user-1");
    await fixture.links.redeem(first.code, "100200300", "alice");
    const second = await fixture.links.createBindCode("user-2");
    await expect(fixture.links.redeem(second.code, "100200300", "alice")).rejects.toMatchObject({
      code: "chat_already_linked",
    });
  });

  it("rejects rebinding a revoked chat with the used or a fresh code", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const created = await fixture.links.createBindCode("user-1");
    const link = await fixture.links.redeem(created.code, "100200300", "alice");
    await fixture.links.revoke("user-1", link.id);
    await expect(fixture.links.redeem(created.code, "100200300", "alice")).rejects.toMatchObject({
      code: "invalid_bind_code",
    });
    const fresh = await fixture.links.createBindCode("user-1");
    await expect(fixture.links.redeem(fresh.code, "100200300", "alice")).rejects.toMatchObject({
      code: "chat_already_linked",
    });
    expect(await fixture.links.listLinks("user-1")).toHaveLength(1);
  });

  it("finds a chat link including its revoked state", async () => {
    const fixture = createFixture();
    await configure(fixture);
    expect(await fixture.links.findByChatId("100200300")).toBeNull();
    const created = await fixture.links.createBindCode("user-1");
    const link = await fixture.links.redeem(created.code, "100200300", "alice");
    expect(await fixture.links.findByChatId("100200300")).toEqual(link);
    await fixture.links.revoke("user-1", link.id);
    expect(await fixture.links.findByChatId("100200300")).toMatchObject({ status: "revoked" });
  });

  it("revokes only the link of the requesting user", async () => {
    const fixture = createFixture();
    await configure(fixture);
    const created = await fixture.links.createBindCode("user-1");
    const link = await fixture.links.redeem(created.code, "100200300", "alice");

    await expect(fixture.links.revoke("user-2", link.id)).rejects.toMatchObject({
      code: "link_not_found",
    });

    fixture.clock.advance(1000);
    await fixture.links.revoke("user-1", link.id);
    const [revoked] = await fixture.links.listLinks("user-1");
    if (revoked === undefined) throw new Error("缺少解绑后的链接");
    expect(revoked.status).toBe("revoked");
    expect(revoked.revokedAt).toBe(fixture.clock.now().toISOString());

    await expect(fixture.links.revoke("user-1", link.id)).rejects.toMatchObject({
      code: "link_not_found",
    });
  });

  it("exposes the error type used by the HTTP layer", async () => {
    const fixture = createFixture();
    await expect(fixture.links.createBindCode("user-1")).rejects.toBeInstanceOf(ChatServiceError);
  });
});
