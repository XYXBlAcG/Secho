import type { RelationshipRepository, RelationshipState } from "@secho/core";
import { and, eq } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { relationshipStates } from "./schema/index.ts";

type RelationshipRow = typeof relationshipStates.$inferSelect;

function toRelationshipState(row: RelationshipRow): RelationshipState {
  return {
    userId: row.userId,
    characterId: row.characterId,
    familiarity: row.familiarity,
    trust: row.trust,
    affection: row.affection,
    tension: row.tension,
    stage: row.stage,
    intent: row.intent,
    interactionCount: row.interactionCount,
    lastInteractionAt: row.lastInteractionAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PostgresRelationshipRepository implements RelationshipRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async find(userId: string, characterId: string): Promise<RelationshipState | null> {
    const rows = await this.db
      .select()
      .from(relationshipStates)
      .where(
        and(eq(relationshipStates.userId, userId), eq(relationshipStates.characterId, characterId)),
      )
      .limit(1);
    const row = rows[0];
    return row ? toRelationshipState(row) : null;
  }

  async upsert(state: RelationshipState): Promise<RelationshipState> {
    const rows = await this.db
      .insert(relationshipStates)
      .values({
        userId: state.userId,
        characterId: state.characterId,
        familiarity: state.familiarity,
        trust: state.trust,
        affection: state.affection,
        tension: state.tension,
        stage: state.stage,
        intent: state.intent,
        interactionCount: state.interactionCount,
        lastInteractionAt: state.lastInteractionAt,
        createdAt: state.createdAt,
        updatedAt: state.updatedAt,
      })
      .onConflictDoUpdate({
        target: [relationshipStates.userId, relationshipStates.characterId],
        set: {
          familiarity: state.familiarity,
          trust: state.trust,
          affection: state.affection,
          tension: state.tension,
          stage: state.stage,
          intent: state.intent,
          interactionCount: state.interactionCount,
          lastInteractionAt: state.lastInteractionAt,
          createdAt: state.createdAt,
          updatedAt: state.updatedAt,
        },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存关系状态失败");
    return toRelationshipState(row);
  }
}
