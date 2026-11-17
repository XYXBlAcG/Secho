import { randomUUID } from "node:crypto";
import type { CharacterCore } from "@secho/contracts";
import type { Repositories, TraitUpdate } from "@secho/core";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createDatabase } from "./client.ts";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import { users } from "./schema/index.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

const core: CharacterCore = {
  description: "安静的女仆。",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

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
  await pool.query("truncate users cascade");
});

async function createCharacter(ownerId: string): Promise<string> {
  const character = await repositories.characters.createWithVersion({
    id: randomUUID(),
    ownerId,
    name: "小满",
    nickname: null,
    personaFrozen: false,
    versionId: randomUUID(),
    core,
    profile: null,
    attributeWeights: {},
    sourceCard: {},
    loreEntries: [],
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
  });
  return character.id;
}

function traitUpdate(
  userId: string,
  characterId: string,
  attributeId: string,
  beforeWeight: number,
  afterWeight: number,
): TraitUpdate {
  return {
    id: randomUUID(),
    userId,
    characterId,
    attributeId,
    beforeWeight,
    afterWeight,
    reason: "测试",
    evidenceIds: [],
    approvedBy: "auto",
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
  };
}

describe("PostgresTraitRepository.aggregateDeltas", () => {
  it("sums every delta per attribute", async () => {
    const userId = randomUUID();
    await db.insert(users).values({ id: userId, name: "人格用户", email: `${userId}@example.com` });
    const characterId = await createCharacter(userId);

    await repositories.traits.appendUpdates([
      traitUpdate(userId, characterId, "gentle", 50, 60),
      traitUpdate(userId, characterId, "gentle", 60, 65),
      traitUpdate(userId, characterId, "gentle", 65, 62),
      traitUpdate(userId, characterId, "curious", 20, 22),
    ]);

    await expect(repositories.traits.aggregateDeltas(userId, characterId)).resolves.toEqual({
      gentle: 12,
      curious: 2,
    });
  });

  it("returns an empty projection when the ledger is empty", async () => {
    const userId = randomUUID();
    await db.insert(users).values({ id: userId, name: "人格用户", email: `${userId}@example.com` });
    const characterId = await createCharacter(userId);

    await expect(repositories.traits.aggregateDeltas(userId, characterId)).resolves.toEqual({});
  });

  it("scopes the projection by owner and character", async () => {
    const userId = randomUUID();
    const otherUserId = randomUUID();
    await db.insert(users).values([
      { id: userId, name: "人格用户", email: `${userId}@example.com` },
      { id: otherUserId, name: "其他用户", email: `${otherUserId}@example.com` },
    ]);
    const characterId = await createCharacter(userId);
    const otherCharacterId = await createCharacter(userId);
    const foreignCharacterId = await createCharacter(otherUserId);

    await repositories.traits.appendUpdates([
      traitUpdate(userId, characterId, "gentle", 50, 55),
      traitUpdate(userId, otherCharacterId, "gentle", 50, 70),
      traitUpdate(otherUserId, foreignCharacterId, "gentle", 50, 90),
    ]);

    await expect(repositories.traits.aggregateDeltas(userId, characterId)).resolves.toEqual({
      gentle: 5,
    });
  });
});
