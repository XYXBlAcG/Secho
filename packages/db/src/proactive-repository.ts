import type {
  ProactiveFeedback,
  ProactiveFeedbackRepository,
  ProactivePreferences,
  ProactivePreferencesRepository,
  ProactiveRecentRating,
  ProactiveTrigger,
  ProactiveTriggerRepository,
} from "@secho/core";
import { and, count, desc, eq, gte, isNotNull } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { proactiveFeedback, proactivePreferences, proactiveTriggers } from "./schema/index.ts";

type ProactivePreferencesRow = typeof proactivePreferences.$inferSelect;
type ProactiveTriggerRow = typeof proactiveTriggers.$inferSelect;
type ProactiveFeedbackRow = typeof proactiveFeedback.$inferSelect;

function toProactivePreferences(row: ProactivePreferencesRow): ProactivePreferences {
  return {
    userId: row.userId,
    characterId: row.characterId,
    enabled: row.enabled,
    frequency: row.frequency,
    quietStart: row.quietStart,
    quietEnd: row.quietEnd,
    timezone: row.timezone,
    pausedUntil: row.pausedUntil,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toProactiveTrigger(row: ProactiveTriggerRow): ProactiveTrigger {
  return {
    id: row.id,
    userId: row.userId,
    characterId: row.characterId,
    conversationId: row.conversationId,
    kind: row.kind,
    reason: row.reason,
    score: Number(row.score),
    status: row.status,
    messageId: row.messageId,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    sentAt: row.sentAt,
  };
}

function toProactiveFeedback(row: ProactiveFeedbackRow): ProactiveFeedback {
  return {
    id: row.id,
    userId: row.userId,
    characterId: row.characterId,
    messageId: row.messageId,
    triggerId: row.triggerId,
    rating: row.rating,
    note: row.note,
    createdAt: row.createdAt,
  };
}

export class PostgresProactivePreferencesRepository implements ProactivePreferencesRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async find(userId: string, characterId: string): Promise<ProactivePreferences | null> {
    const rows = await this.db
      .select()
      .from(proactivePreferences)
      .where(
        and(
          eq(proactivePreferences.userId, userId),
          eq(proactivePreferences.characterId, characterId),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? toProactivePreferences(row) : null;
  }

  async upsert(preferences: ProactivePreferences): Promise<ProactivePreferences> {
    const rows = await this.db
      .insert(proactivePreferences)
      .values({
        userId: preferences.userId,
        characterId: preferences.characterId,
        enabled: preferences.enabled,
        frequency: preferences.frequency,
        quietStart: preferences.quietStart,
        quietEnd: preferences.quietEnd,
        timezone: preferences.timezone,
        pausedUntil: preferences.pausedUntil,
        createdAt: preferences.createdAt,
        updatedAt: preferences.updatedAt,
      })
      .onConflictDoUpdate({
        target: [proactivePreferences.userId, proactivePreferences.characterId],
        set: {
          enabled: preferences.enabled,
          frequency: preferences.frequency,
          quietStart: preferences.quietStart,
          quietEnd: preferences.quietEnd,
          timezone: preferences.timezone,
          pausedUntil: preferences.pausedUntil,
          updatedAt: preferences.updatedAt,
        },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存主动消息偏好失败");
    return toProactivePreferences(row);
  }
}

export class PostgresProactiveTriggerRepository implements ProactiveTriggerRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insert(trigger: ProactiveTrigger): Promise<ProactiveTrigger> {
    const rows = await this.db
      .insert(proactiveTriggers)
      .values({
        id: trigger.id,
        userId: trigger.userId,
        characterId: trigger.characterId,
        conversationId: trigger.conversationId,
        kind: trigger.kind,
        reason: trigger.reason,
        score: String(trigger.score),
        status: trigger.status,
        messageId: trigger.messageId,
        createdAt: trigger.createdAt,
        decidedAt: trigger.decidedAt,
        sentAt: trigger.sentAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存主动触发失败");
    return toProactiveTrigger(row);
  }

  async findById(triggerId: string): Promise<ProactiveTrigger | null> {
    const rows = await this.db
      .select()
      .from(proactiveTriggers)
      .where(eq(proactiveTriggers.id, triggerId))
      .limit(1);
    const row = rows[0];
    return row ? toProactiveTrigger(row) : null;
  }

  async listByCharacter(
    userId: string,
    characterId: string,
    limit: number,
  ): Promise<ProactiveTrigger[]> {
    const rows = await this.db
      .select()
      .from(proactiveTriggers)
      .where(
        and(eq(proactiveTriggers.userId, userId), eq(proactiveTriggers.characterId, characterId)),
      )
      .orderBy(desc(proactiveTriggers.createdAt))
      .limit(limit);
    return rows.map(toProactiveTrigger);
  }

  async countSentSince(userId: string, characterId: string, since: Date): Promise<number> {
    const rows = await this.db
      .select({ total: count() })
      .from(proactiveTriggers)
      .where(
        and(
          eq(proactiveTriggers.userId, userId),
          eq(proactiveTriggers.characterId, characterId),
          eq(proactiveTriggers.status, "sent"),
          gte(proactiveTriggers.sentAt, since),
        ),
      );
    return rows[0]?.total ?? 0;
  }

  async lastSentAt(userId: string, characterId: string): Promise<Date | null> {
    const rows = await this.db
      .select({ sentAt: proactiveTriggers.sentAt })
      .from(proactiveTriggers)
      .where(
        and(
          eq(proactiveTriggers.userId, userId),
          eq(proactiveTriggers.characterId, characterId),
          eq(proactiveTriggers.status, "sent"),
          isNotNull(proactiveTriggers.sentAt),
        ),
      )
      .orderBy(desc(proactiveTriggers.sentAt))
      .limit(1);
    return rows[0]?.sentAt ?? null;
  }

  async markStatus(
    triggerId: string,
    status: ProactiveTrigger["status"],
    at: Date,
  ): Promise<ProactiveTrigger | null> {
    const rows = await this.db
      .update(proactiveTriggers)
      .set({
        status,
        decidedAt: at,
        ...(status === "sent" ? { sentAt: at } : {}),
      })
      .where(eq(proactiveTriggers.id, triggerId))
      .returning();
    const row = rows[0];
    return row ? toProactiveTrigger(row) : null;
  }

  async updateMessageId(triggerId: string, messageId: string): Promise<ProactiveTrigger | null> {
    const rows = await this.db
      .update(proactiveTriggers)
      .set({ messageId })
      .where(eq(proactiveTriggers.id, triggerId))
      .returning();
    const row = rows[0];
    return row ? toProactiveTrigger(row) : null;
  }
}

export class PostgresProactiveFeedbackRepository implements ProactiveFeedbackRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insert(feedback: ProactiveFeedback): Promise<ProactiveFeedback> {
    const rows = await this.db
      .insert(proactiveFeedback)
      .values({
        id: feedback.id,
        userId: feedback.userId,
        characterId: feedback.characterId,
        messageId: feedback.messageId,
        triggerId: feedback.triggerId,
        rating: feedback.rating,
        note: feedback.note,
        createdAt: feedback.createdAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存主动消息反馈失败");
    return toProactiveFeedback(row);
  }

  async findByMessage(userId: string, messageId: string): Promise<ProactiveFeedback | null> {
    const rows = await this.db
      .select()
      .from(proactiveFeedback)
      .where(and(eq(proactiveFeedback.userId, userId), eq(proactiveFeedback.messageId, messageId)))
      .limit(1);
    const row = rows[0];
    return row ? toProactiveFeedback(row) : null;
  }

  async listByTrigger(triggerId: string): Promise<ProactiveFeedback[]> {
    const rows = await this.db
      .select()
      .from(proactiveFeedback)
      .where(eq(proactiveFeedback.triggerId, triggerId))
      .orderBy(desc(proactiveFeedback.createdAt));
    return rows.map(toProactiveFeedback);
  }

  async listRecentRatings(
    userId: string,
    characterId: string,
    since: Date,
  ): Promise<ProactiveRecentRating[]> {
    const rows = await this.db
      .select({
        kind: proactiveTriggers.kind,
        rating: proactiveFeedback.rating,
        createdAt: proactiveFeedback.createdAt,
      })
      .from(proactiveFeedback)
      .innerJoin(proactiveTriggers, eq(proactiveFeedback.triggerId, proactiveTriggers.id))
      .where(
        and(
          eq(proactiveFeedback.userId, userId),
          eq(proactiveFeedback.characterId, characterId),
          gte(proactiveFeedback.createdAt, since),
        ),
      )
      .orderBy(desc(proactiveFeedback.createdAt))
      .limit(100);
    return rows.map((row) => ({ kind: row.kind, rating: row.rating, createdAt: row.createdAt }));
  }
}
