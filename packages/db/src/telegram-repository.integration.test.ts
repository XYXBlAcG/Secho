import { randomUUID } from "node:crypto";
import type {
  Repositories,
  TelegramBindCode,
  TelegramBotSettingsRecord,
  TelegramLink,
} from "@secho/core";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createDatabase } from "./client.ts";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import { telegramBotSettings, users } from "./schema/index.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

let db: Database;
let pool: Pool;
let repositories: Repositories;

beforeAll(() => {
  const handle = createDatabase(databaseUrl);
  db = handle.db;
  pool = handle.pool;
  repositories = createRepositories(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query("truncate users, telegram_bot_settings cascade");
});

async function createUser(label: string): Promise<string> {
  const id = randomUUID();
  await db.insert(users).values({ id, name: label, email: `${id}@example.com` });
  return id;
}

const baseTime = new Date("2026-11-15T00:00:00.000Z");

function bindCode(userId: string, code: string, overrides: Partial<TelegramBindCode> = {}) {
  return {
    code,
    userId,
    expiresAt: new Date(baseTime.getTime() + 10 * 60 * 1000),
    usedAt: null,
    createdAt: baseTime,
    ...overrides,
  };
}

function link(userId: string, chatId: string, overrides: Partial<TelegramLink> = {}): TelegramLink {
  return {
    id: randomUUID(),
    userId,
    chatId,
    username: "alice",
    status: "active",
    activeConversationId: null,
    linkedAt: baseTime,
    revokedAt: null,
    ...overrides,
  };
}

describe("Postgres telegram repository", () => {
  it("stores the encrypted bot settings as a singleton", async () => {
    const owner = await createUser("admin");
    const record: TelegramBotSettingsRecord = {
      id: "singleton",
      tokenCiphertext: "v1.iv.tag.ciphertext",
      tokenHint: "…alue",
      updatedBy: owner,
      updatedAt: baseTime,
    };
    const saved = await repositories.telegram.upsertSettings(record);
    expect(saved).toEqual(record);
    expect(await repositories.telegram.findSettings()).toEqual(record);

    const replaced = await repositories.telegram.upsertSettings({
      ...record,
      tokenCiphertext: "v1.iv2.tag2.ciphertext2",
      tokenHint: "…0000",
      updatedAt: new Date(baseTime.getTime() + 1000),
    });
    expect(replaced.tokenCiphertext).toBe("v1.iv2.tag2.ciphertext2");
    const rows = await db.select().from(telegramBotSettings);
    expect(rows).toHaveLength(1);

    await repositories.telegram.deleteSettings();
    expect(await repositories.telegram.findSettings()).toBeNull();
  });

  it("round trips chat ids as exact decimal strings", async () => {
    const user = await createUser("owner");
    const privateChatId = "7123456789012345";
    const groupChatId = "-1001234567890";
    const first = link(user, privateChatId);
    const second = link(user, groupChatId, { username: null });
    expect(await repositories.telegram.createBindCode(bindCode(user, "AAAAAA"))).toBe(true);
    expect(
      await repositories.telegram.redeemBindCode({ code: "AAAAAA", link: first, now: baseTime }),
    ).toEqual(first);
    await repositories.telegram.createBindCode(bindCode(user, "BBBBBB"));
    await repositories.telegram.redeemBindCode({ code: "BBBBBB", link: second, now: baseTime });

    expect(await repositories.telegram.findLinkByChatId(privateChatId)).toEqual(first);
    expect(await repositories.telegram.findLinkByChatId(groupChatId)).toEqual(second);
    expect(await repositories.telegram.findLinkByChatId("123")).toBeNull();
  });

  it("lists links of a single user newest first", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const earlier = link(owner, "100", { linkedAt: baseTime });
    const later = link(owner, "200", {
      linkedAt: new Date(baseTime.getTime() + 5000),
      username: null,
    });
    const foreign = link(other, "300");
    await repositories.telegram.createBindCode(bindCode(owner, "AAAAAA"));
    await repositories.telegram.createBindCode(bindCode(owner, "BBBBBB"));
    await repositories.telegram.createBindCode(bindCode(other, "CCCCCC"));
    await repositories.telegram.redeemBindCode({ code: "AAAAAA", link: earlier, now: baseTime });
    await repositories.telegram.redeemBindCode({ code: "BBBBBB", link: later, now: baseTime });
    await repositories.telegram.redeemBindCode({ code: "CCCCCC", link: foreign, now: baseTime });

    expect(await repositories.telegram.listLinksByUser(owner)).toEqual([later, earlier]);
    expect(await repositories.telegram.listLinksByUser(other)).toEqual([foreign]);
  });

  it("creates a bind code once and finds the active code of a user", async () => {
    const user = await createUser("owner");
    const created = bindCode(user, "ABC234");
    expect(await repositories.telegram.createBindCode(created)).toBe(true);
    expect(
      await repositories.telegram.createBindCode({ ...created, userId: await createUser("rival") }),
    ).toBe(false);
    expect(await repositories.telegram.findBindCode("ABC234")).toEqual(created);
    expect(await repositories.telegram.findBindCode("ZZZ999")).toBeNull();
    expect(await repositories.telegram.findActiveBindCode(user, baseTime)).toEqual(created);
    expect(
      await repositories.telegram.findActiveBindCode(
        user,
        new Date(baseTime.getTime() + 11 * 60 * 1000),
      ),
    ).toBeNull();
  });

  it("redeems a bind code exactly once", async () => {
    const user = await createUser("owner");
    await repositories.telegram.createBindCode(bindCode(user, "ABC234"));
    const redeemed = link(user, "100200300");
    expect(
      await repositories.telegram.redeemBindCode({ code: "ABC234", link: redeemed, now: baseTime }),
    ).toEqual(redeemed);
    expect(
      await repositories.telegram.redeemBindCode({ code: "ABC234", link: redeemed, now: baseTime }),
    ).toBeNull();
    const record = await repositories.telegram.findBindCode("ABC234");
    expect(record?.usedAt).toEqual(baseTime);
  });

  it("rejects expired or foreign bind codes when redeeming", async () => {
    const user = await createUser("owner");
    const rival = await createUser("rival");
    await repositories.telegram.createBindCode(
      bindCode(user, "ABC234", {
        expiresAt: new Date(baseTime.getTime() - 1000),
      }),
    );
    await repositories.telegram.createBindCode(bindCode(user, "XYZ789"));
    expect(
      await repositories.telegram.redeemBindCode({
        code: "ABC234",
        link: link(user, "100"),
        now: baseTime,
      }),
    ).toBeNull();
    expect(
      await repositories.telegram.redeemBindCode({
        code: "XYZ789",
        link: link(rival, "100"),
        now: baseTime,
      }),
    ).toBeNull();
  });

  it("revokes only active links owned by the user", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const target = link(owner, "100200300");
    await repositories.telegram.createBindCode(bindCode(owner, "ABC234"));
    await repositories.telegram.redeemBindCode({ code: "ABC234", link: target, now: baseTime });

    const revokedAt = new Date(baseTime.getTime() + 60_000);
    expect(await repositories.telegram.revokeLink(other, target.id, revokedAt)).toBeNull();
    const revoked = await repositories.telegram.revokeLink(owner, target.id, revokedAt);
    expect(revoked).toEqual({ ...target, status: "revoked", revokedAt });
    expect(await repositories.telegram.revokeLink(owner, target.id, revokedAt)).toBeNull();
    expect(await repositories.telegram.findLinkByChatId(target.chatId)).toEqual(revoked);
  });
});
