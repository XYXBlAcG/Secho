import { randomUUID } from "node:crypto";
import type { LlmProviderConfig } from "@secho/core";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "../../../test/database-safety.ts";
import { createDatabase } from "./client.ts";
import type { Database } from "./client.ts";
import { createRepositories } from "./repositories.ts";
import { users } from "./schema/index.ts";

const databaseUrl = resolveTestDatabaseUrl(process.env);

const baseTime = new Date("2026-11-16T00:00:00.000Z");

let db: Database;
let pool: Pool;
let repositories: ReturnType<typeof createRepositories>;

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

async function createUser(label: string): Promise<string> {
  const id = randomUUID();
  await db.insert(users).values({ id, name: label, email: `${id}@example.com` });
  return id;
}

function config(userId: string, patch: Partial<LlmProviderConfig> = {}): LlmProviderConfig {
  return {
    id: randomUUID(),
    userId,
    name: "默认配置",
    provider: "openai-compatible",
    baseUrl: "https://api.example.com/v1",
    model: "model-a",
    apiKeyCiphertext: "v1.ciphertext",
    apiKeyHint: "…1234",
    isActive: false,
    createdAt: baseTime,
    updatedAt: baseTime,
    ...patch,
  };
}

describe("PostgresLlmProviderConfigRepository", () => {
  it("creates, lists and finds configs per user", async () => {
    const userId = await createUser("owner");
    const active = await repositories.llmProviderConfigs.create(config(userId, { isActive: true }));
    const second = await repositories.llmProviderConfigs.create(
      config(userId, {
        name: "备用",
        model: "model-b",
        apiKeyCiphertext: null,
        apiKeyHint: null,
        createdAt: new Date(baseTime.getTime() + 1000),
      }),
    );

    const listed = await repositories.llmProviderConfigs.listByUser(userId);
    expect(listed.map((item) => item.id)).toEqual([active.id, second.id]);
    await expect(repositories.llmProviderConfigs.findById(second.id)).resolves.toMatchObject({
      name: "备用",
      model: "model-b",
      apiKeyCiphertext: null,
    });
    await expect(repositories.llmProviderConfigs.findActiveByUser(userId)).resolves.toMatchObject({
      id: active.id,
    });
  });

  it("updates every mutable field", async () => {
    const userId = await createUser("owner");
    const created = await repositories.llmProviderConfigs.create(
      config(userId, { isActive: true }),
    );
    const updated = await repositories.llmProviderConfigs.update({
      ...created,
      name: "工作",
      provider: "ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "llama3",
      apiKeyCiphertext: null,
      apiKeyHint: null,
      updatedAt: new Date(baseTime.getTime() + 5000),
    });
    expect(updated).toMatchObject({
      id: created.id,
      name: "工作",
      provider: "ollama",
      model: "llama3",
      apiKeyCiphertext: null,
      isActive: true,
    });
    await expect(repositories.llmProviderConfigs.findActiveByUser(userId)).resolves.toMatchObject({
      model: "llama3",
    });
  });

  it("enforces unique config names per user", async () => {
    const userId = await createUser("owner");
    await repositories.llmProviderConfigs.create(config(userId));
    await expect(repositories.llmProviderConfigs.create(config(userId))).rejects.toMatchObject({
      cause: { code: "23505" },
    });
  });

  it("keeps a single active config when activating", async () => {
    const userId = await createUser("owner");
    const first = await repositories.llmProviderConfigs.create(config(userId, { isActive: true }));
    const second = await repositories.llmProviderConfigs.create(
      config(userId, { name: "备用", createdAt: new Date(baseTime.getTime() + 1000) }),
    );

    const activated = await repositories.llmProviderConfigs.activate(userId, second.id);
    expect(activated).toMatchObject({ id: second.id, isActive: true });
    const listed = await repositories.llmProviderConfigs.listByUser(userId);
    expect(listed.filter((item) => item.isActive).map((item) => item.id)).toEqual([second.id]);
    expect(listed.find((item) => item.id === first.id)?.isActive).toBe(false);
  });

  it("refuses to activate a config owned by another user without changing active state", async () => {
    const ownerId = await createUser("owner");
    const otherId = await createUser("other");
    const ownerConfig = await repositories.llmProviderConfigs.create(
      config(ownerId, { isActive: true }),
    );
    const foreignConfig = await repositories.llmProviderConfigs.create(config(otherId));

    await expect(
      repositories.llmProviderConfigs.activate(ownerId, foreignConfig.id),
    ).resolves.toBeNull();
    await expect(repositories.llmProviderConfigs.findActiveByUser(ownerId)).resolves.toMatchObject({
      id: ownerConfig.id,
      isActive: true,
    });
  });

  it("deletes single configs and all configs of a user", async () => {
    const userId = await createUser("owner");
    const first = await repositories.llmProviderConfigs.create(config(userId));
    const second = await repositories.llmProviderConfigs.create(config(userId, { name: "备用" }));
    await repositories.llmProviderConfigs.delete(first.id);
    await expect(repositories.llmProviderConfigs.listByUser(userId)).resolves.toMatchObject([
      { id: second.id },
    ]);
    await repositories.llmProviderConfigs.deleteAllByUser(userId);
    await expect(repositories.llmProviderConfigs.listByUser(userId)).resolves.toEqual([]);
  });

  it("cascades configs when the user is deleted", async () => {
    const userId = await createUser("owner");
    await repositories.llmProviderConfigs.create(config(userId, { isActive: true }));
    await pool.query("delete from users where id = $1", [userId]);
    const remaining = await pool.query("select id from llm_provider_configs where user_id = $1", [
      userId,
    ]);
    expect(remaining.rowCount).toBe(0);
  });

  it("maps the active config through the settings adapter", async () => {
    const userId = await createUser("owner");
    const created = await repositories.llmProviderConfigs.create(
      config(userId, { isActive: true }),
    );
    await expect(repositories.llmSettings.findByUserId(userId)).resolves.toMatchObject({
      id: created.id,
      userId,
      provider: "openai-compatible",
      model: "model-a",
      apiKeyCiphertext: "v1.ciphertext",
    });
    const saved = await repositories.llmSettings.upsert({
      id: created.id,
      userId,
      provider: "fake",
      baseUrl: null,
      model: "fake-model",
      apiKeyCiphertext: null,
      apiKeyHint: null,
      createdAt: created.createdAt,
      updatedAt: new Date(baseTime.getTime() + 1000),
    });
    expect(saved).toMatchObject({ id: created.id, provider: "fake", model: "fake-model" });
    const stored = await repositories.llmProviderConfigs.listByUser(userId);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ name: "默认配置", isActive: true, provider: "fake" });

    await repositories.llmSettings.deleteByUserId(userId);
    await expect(repositories.llmProviderConfigs.listByUser(userId)).resolves.toEqual([]);
  });

  it("does not let the settings adapter fall back to an inactive config", async () => {
    const userId = await createUser("owner");
    await repositories.llmProviderConfigs.create(config(userId, { isActive: true }));
    const inactive = await repositories.llmProviderConfigs.create(
      config(userId, { name: "备用", createdAt: new Date(baseTime.getTime() + 1000) }),
    );
    await repositories.llmProviderConfigs.activate(userId, inactive.id);
    await expect(repositories.llmSettings.findByUserId(userId)).resolves.toMatchObject({
      id: inactive.id,
    });
  });
});
