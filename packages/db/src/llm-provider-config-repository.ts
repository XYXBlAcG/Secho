import type { LlmProviderConfig, LlmProviderConfigRepository } from "@secho/core";
import { and, asc, eq } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { llmProviderConfigs } from "./schema/index.ts";

type LlmProviderConfigRow = typeof llmProviderConfigs.$inferSelect;

function toRecord(row: LlmProviderConfigRow): LlmProviderConfig {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    provider: row.provider,
    baseUrl: row.baseUrl,
    model: row.model,
    apiKeyCiphertext: row.apiKeyCiphertext,
    apiKeyHint: row.apiKeyHint,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PostgresLlmProviderConfigRepository implements LlmProviderConfigRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async listByUser(userId: string): Promise<LlmProviderConfig[]> {
    const rows = await this.db
      .select()
      .from(llmProviderConfigs)
      .where(eq(llmProviderConfigs.userId, userId))
      .orderBy(asc(llmProviderConfigs.createdAt), asc(llmProviderConfigs.id));
    return rows.map(toRecord);
  }

  async findById(id: string): Promise<LlmProviderConfig | null> {
    const rows = await this.db
      .select()
      .from(llmProviderConfigs)
      .where(eq(llmProviderConfigs.id, id))
      .limit(1);
    const row = rows[0];
    return row ? toRecord(row) : null;
  }

  async findActiveByUser(userId: string): Promise<LlmProviderConfig | null> {
    const rows = await this.db
      .select()
      .from(llmProviderConfigs)
      .where(and(eq(llmProviderConfigs.userId, userId), eq(llmProviderConfigs.isActive, true)))
      .orderBy(asc(llmProviderConfigs.updatedAt))
      .limit(1);
    const row = rows[0];
    return row ? toRecord(row) : null;
  }

  async create(config: LlmProviderConfig): Promise<LlmProviderConfig> {
    const rows = await this.db
      .insert(llmProviderConfigs)
      .values({
        id: config.id,
        userId: config.userId,
        name: config.name,
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: config.model,
        apiKeyCiphertext: config.apiKeyCiphertext,
        apiKeyHint: config.apiKeyHint,
        isActive: config.isActive,
        createdAt: config.createdAt,
        updatedAt: config.updatedAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("创建 Provider 配置失败");
    return toRecord(row);
  }

  async update(config: LlmProviderConfig): Promise<LlmProviderConfig> {
    const rows = await this.db
      .update(llmProviderConfigs)
      .set({
        name: config.name,
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: config.model,
        apiKeyCiphertext: config.apiKeyCiphertext,
        apiKeyHint: config.apiKeyHint,
        isActive: config.isActive,
        updatedAt: config.updatedAt,
      })
      .where(eq(llmProviderConfigs.id, config.id))
      .returning();
    const row = rows[0];
    if (!row) throw new Error("更新 Provider 配置失败");
    return toRecord(row);
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(llmProviderConfigs).where(eq(llmProviderConfigs.id, id));
  }

  async deleteAllByUser(userId: string): Promise<void> {
    await this.db.delete(llmProviderConfigs).where(eq(llmProviderConfigs.userId, userId));
  }

  async activate(userId: string, id: string): Promise<LlmProviderConfig | null> {
    return this.db.transaction(async (tx) => {
      const targets = await tx
        .select()
        .from(llmProviderConfigs)
        .where(and(eq(llmProviderConfigs.id, id), eq(llmProviderConfigs.userId, userId)))
        .limit(1);
      if (!targets[0]) return null;
      await tx
        .update(llmProviderConfigs)
        .set({ isActive: false })
        .where(and(eq(llmProviderConfigs.userId, userId), eq(llmProviderConfigs.isActive, true)));
      const rows = await tx
        .update(llmProviderConfigs)
        .set({ isActive: true })
        .where(eq(llmProviderConfigs.id, id))
        .returning();
      const row = rows[0];
      return row ? toRecord(row) : null;
    });
  }
}
