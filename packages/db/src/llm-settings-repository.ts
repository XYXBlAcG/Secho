import type { LlmProviderSettingsRecord, LlmProviderSettingsRepository } from "@secho/core";
import { eq } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { llmProviderSettings } from "./schema/index.ts";

function toRecord(row: typeof llmProviderSettings.$inferSelect): LlmProviderSettingsRecord {
  return {
    id: row.id,
    userId: row.userId,
    provider: row.provider,
    baseUrl: row.baseUrl,
    model: row.model,
    apiKeyCiphertext: row.apiKeyCiphertext,
    apiKeyHint: row.apiKeyHint,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PostgresLlmProviderSettingsRepository implements LlmProviderSettingsRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async findByUserId(userId: string): Promise<LlmProviderSettingsRecord | null> {
    const rows = await this.db
      .select()
      .from(llmProviderSettings)
      .where(eq(llmProviderSettings.userId, userId))
      .limit(1);
    const row = rows[0];
    return row ? toRecord(row) : null;
  }

  async upsert(record: LlmProviderSettingsRecord): Promise<LlmProviderSettingsRecord> {
    const rows = await this.db
      .insert(llmProviderSettings)
      .values({
        id: record.id,
        userId: record.userId,
        provider: record.provider,
        baseUrl: record.baseUrl,
        model: record.model,
        apiKeyCiphertext: record.apiKeyCiphertext,
        apiKeyHint: record.apiKeyHint,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      })
      .onConflictDoUpdate({
        target: llmProviderSettings.userId,
        set: {
          provider: record.provider,
          baseUrl: record.baseUrl,
          model: record.model,
          apiKeyCiphertext: record.apiKeyCiphertext,
          apiKeyHint: record.apiKeyHint,
          updatedAt: record.updatedAt,
        },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存模型设置失败");
    return toRecord(row);
  }

  async deleteByUserId(userId: string): Promise<void> {
    await this.db.delete(llmProviderSettings).where(eq(llmProviderSettings.userId, userId));
  }
}
