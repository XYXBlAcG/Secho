import type { MemoryDerivation, MemoryDerivationRepository } from "@secho/core";
import { eq, sql } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { memoryDerivations } from "./schema/index.ts";

export class PostgresMemoryDerivationRepository implements MemoryDerivationRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insertMany(derivations: MemoryDerivation[]): Promise<void> {
    if (derivations.length === 0) return;
    await this.db.insert(memoryDerivations).values(derivations).onConflictDoNothing();
  }

  async listDerivedIds(sourceMemoryId: string): Promise<string[]> {
    const rows = await this.db
      .select({ derivedMemoryId: memoryDerivations.derivedMemoryId })
      .from(memoryDerivations)
      .where(eq(memoryDerivations.sourceMemoryId, sourceMemoryId))
      .orderBy(memoryDerivations.derivedMemoryId);
    return rows.map((row) => row.derivedMemoryId);
  }

  async listDescendantDerivedIds(sourceMemoryId: string): Promise<string[]> {
    const result = await this.db.execute<{ derivedMemoryId: string }>(sql`
      with recursive descendants as (
        select derived_memory_id, source_memory_id
        from memory_derivations
        where source_memory_id = ${sourceMemoryId}
        union
        select d.derived_memory_id, d.source_memory_id
        from memory_derivations d
        join descendants c on d.source_memory_id = c.derived_memory_id
      )
      select derived_memory_id as "derivedMemoryId"
      from descendants
      order by derived_memory_id
    `);
    return result.rows.map((row) => row.derivedMemoryId);
  }
}
