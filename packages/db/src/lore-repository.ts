import type { LoreEntry, LoreEntryRepository } from "@secho/core";
import { asc, eq } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { loreEntries } from "./schema/index.ts";

function toLoreEntry(row: typeof loreEntries.$inferSelect): LoreEntry {
  return {
    id: row.id,
    characterVersionId: row.characterVersionId,
    keys: row.keys,
    secondaryKeys: row.secondaryKeys,
    content: row.content,
    enabled: row.enabled,
    constant: row.constant,
    selective: row.selective,
    insertionOrder: row.insertionOrder,
    position: row.position,
    caseSensitive: row.caseSensitive,
    name: row.name,
  };
}

export class PostgresLoreEntryRepository implements LoreEntryRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async listByCharacterVersion(characterVersionId: string): Promise<LoreEntry[]> {
    const rows = await this.db
      .select()
      .from(loreEntries)
      .where(eq(loreEntries.characterVersionId, characterVersionId))
      .orderBy(asc(loreEntries.insertionOrder), asc(loreEntries.id));
    return rows.map(toLoreEntry);
  }
}
