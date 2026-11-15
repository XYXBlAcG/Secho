import type { TraitEvidence, TraitRepository, TraitUpdate } from "@secho/core";
import { and, desc, eq, sql } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { traitEvidence, traitUpdates } from "./schema/index.ts";

type TraitEvidenceRow = typeof traitEvidence.$inferSelect;
type TraitUpdateRow = typeof traitUpdates.$inferSelect;

function toTraitEvidence(row: TraitEvidenceRow): TraitEvidence {
  return {
    id: row.id,
    userId: row.userId,
    characterId: row.characterId,
    attributeId: row.attributeId,
    direction: row.direction,
    strength: row.strength,
    confidence: row.confidence,
    kind: row.kind,
    sourceMessageIds: row.sourceMessageIds,
    note: row.note,
    createdAt: row.createdAt,
  };
}

function toTraitUpdate(row: TraitUpdateRow): TraitUpdate {
  return {
    id: row.id,
    userId: row.userId,
    characterId: row.characterId,
    attributeId: row.attributeId,
    beforeWeight: row.beforeWeight,
    afterWeight: row.afterWeight,
    reason: row.reason,
    evidenceIds: row.evidenceIds,
    approvedBy: row.approvedBy,
    createdAt: row.createdAt,
  };
}

export class PostgresTraitRepository implements TraitRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async appendEvidence(evidence: TraitEvidence): Promise<void> {
    await this.db.insert(traitEvidence).values({
      id: evidence.id,
      userId: evidence.userId,
      characterId: evidence.characterId,
      attributeId: evidence.attributeId,
      direction: evidence.direction,
      strength: evidence.strength,
      confidence: evidence.confidence,
      kind: evidence.kind,
      sourceMessageIds: evidence.sourceMessageIds,
      note: evidence.note,
      createdAt: evidence.createdAt,
    });
  }

  async appendUpdates(updates: TraitUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    await this.db.insert(traitUpdates).values(
      updates.map((update) => ({
        id: update.id,
        userId: update.userId,
        characterId: update.characterId,
        attributeId: update.attributeId,
        beforeWeight: update.beforeWeight,
        afterWeight: update.afterWeight,
        reason: update.reason,
        evidenceIds: update.evidenceIds,
        approvedBy: update.approvedBy,
        createdAt: update.createdAt,
      })),
    );
  }

  async aggregateDeltas(userId: string, characterId: string): Promise<Record<string, number>> {
    const rows = await this.db
      .select({
        attributeId: traitUpdates.attributeId,
        delta: sql<string>`sum(${traitUpdates.afterWeight} - ${traitUpdates.beforeWeight})`,
      })
      .from(traitUpdates)
      .where(and(eq(traitUpdates.userId, userId), eq(traitUpdates.characterId, characterId)))
      .groupBy(traitUpdates.attributeId);
    const deltas: Record<string, number> = {};
    for (const row of rows) deltas[row.attributeId] = Number(row.delta);
    return deltas;
  }

  async listEvidence(userId: string, characterId: string, limit: number): Promise<TraitEvidence[]> {
    const rows = await this.db
      .select()
      .from(traitEvidence)
      .where(and(eq(traitEvidence.userId, userId), eq(traitEvidence.characterId, characterId)))
      .orderBy(desc(traitEvidence.createdAt))
      .limit(limit);
    return rows.map(toTraitEvidence);
  }

  async listUpdates(userId: string, characterId: string, limit: number): Promise<TraitUpdate[]> {
    const rows = await this.db
      .select()
      .from(traitUpdates)
      .where(and(eq(traitUpdates.userId, userId), eq(traitUpdates.characterId, characterId)))
      .orderBy(desc(traitUpdates.createdAt))
      .limit(limit);
    return rows.map(toTraitUpdate);
  }

  async findUpdate(updateId: string): Promise<TraitUpdate | null> {
    const rows = await this.db
      .select()
      .from(traitUpdates)
      .where(eq(traitUpdates.id, updateId))
      .limit(1);
    const row = rows[0];
    return row ? toTraitUpdate(row) : null;
  }

  async listPairs(): Promise<Array<{ userId: string; characterId: string }>> {
    return this.db
      .selectDistinct({ userId: traitUpdates.userId, characterId: traitUpdates.characterId })
      .from(traitUpdates);
  }
}
