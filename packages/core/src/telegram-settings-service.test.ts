import { describe, expect, it } from "vitest";
import { createSecretCipher } from "./crypto.ts";
import { TelegramSettingsService } from "./telegram-settings-service.ts";
import { createFixedClock } from "./testing/in-memory.ts";
import { InMemoryTelegramRepository } from "./testing/in-memory.ts";

const MATERIAL = "0123456789abcdef0123456789abcdef";
const BOT_TOKEN = "123456789:AAH4xKmZq3T9wYtExampleTokenValue";

function createService() {
  const telegram = new InMemoryTelegramRepository();
  const clock = createFixedClock();
  const service = new TelegramSettingsService({
    settings: telegram,
    cipher: createSecretCipher(MATERIAL),
    clock,
  });
  return { service, telegram, clock };
}

describe("TelegramSettingsService", () => {
  it("reports no token before anything is saved", async () => {
    const { service } = createService();
    expect(await service.get()).toEqual({ hasToken: false, tokenHint: null, updatedAt: null });
  });

  it("encrypts the token and only exposes the last four characters", async () => {
    const { service, telegram, clock } = createService();
    const saved = await service.save({ botToken: BOT_TOKEN }, "user-1");
    expect(saved).toEqual({
      hasToken: true,
      tokenHint: "…alue",
      updatedAt: clock.now().toISOString(),
    });
    expect(JSON.stringify(saved)).not.toContain(BOT_TOKEN);
    const record = await telegram.findSettings();
    if (record === null) throw new Error("缺少 Bot 设置");
    expect(record.tokenCiphertext).not.toContain(BOT_TOKEN);
    expect(record.updatedBy).toBe("user-1");
    expect(createSecretCipher(MATERIAL).decrypt(record.tokenCiphertext)).toBe(BOT_TOKEN);
  });

  it("decrypts the stored token for the gateway", async () => {
    const { service } = createService();
    expect(await service.getToken()).toBeNull();
    await service.save({ botToken: BOT_TOKEN }, "user-1");
    expect(await service.getToken()).toBe(BOT_TOKEN);
    await service.clear();
    expect(await service.getToken()).toBeNull();
  });

  it("updates the singleton record on save and clears it on clear", async () => {
    const { service, telegram, clock } = createService();
    await service.save({ botToken: BOT_TOKEN }, "user-1");
    clock.advance(60_000);
    const replacedToken = "987654321:BBH4xKmZq3T9wYtReplacedToken";
    await service.save({ botToken: replacedToken }, "user-2");
    const record = await telegram.findSettings();
    if (record === null) throw new Error("缺少 Bot 设置");
    expect(record.id).toBe("singleton");
    expect(createSecretCipher(MATERIAL).decrypt(record.tokenCiphertext)).toBe(replacedToken);
    expect(record.updatedBy).toBe("user-2");

    await service.clear();
    expect(await service.get()).toEqual({ hasToken: false, tokenHint: null, updatedAt: null });
    expect(telegram.settings).toBeNull();
  });
});
