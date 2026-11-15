import type { ProfileReview, ProfileReviewRepository } from "@secho/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { profileReviews } from "./schema/index.ts";

function toReview(row: typeof profileReviews.$inferSelect): ProfileReview {
  return {
    id: row.id,
    userId: row.userId,
    characterId: row.characterId,
    content: row.content,
    memoryIds: row.memoryIds,
    sensitivity: row.sensitivity,
    status: row.status,
    createdAt: row.createdAt,
    reviewedAt: row.reviewedAt,
    invalidatedAt: row.invalidatedAt,
  };
}

export class PostgresProfileReviewRepository implements ProfileReviewRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async insert(review: ProfileReview): Promise<ProfileReview> {
    const rows = await this.db
      .insert(profileReviews)
      .values({
        id: review.id,
        userId: review.userId,
        characterId: review.characterId,
        content: review.content,
        memoryIds: review.memoryIds,
        sensitivity: review.sensitivity,
        createdAt: review.createdAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("创建画像审阅失败");
    return toReview(row);
  }

  async findById(reviewId: string): Promise<ProfileReview | null> {
    const rows = await this.db
      .select()
      .from(profileReviews)
      .where(eq(profileReviews.id, reviewId))
      .limit(1);
    const row = rows[0];
    return row ? toReview(row) : null;
  }

  async listPending(userId: string, characterId: string): Promise<ProfileReview[]> {
    const rows = await this.db
      .select()
      .from(profileReviews)
      .where(
        and(
          eq(profileReviews.userId, userId),
          eq(profileReviews.characterId, characterId),
          eq(profileReviews.status, "pending"),
          isNull(profileReviews.invalidatedAt),
        ),
      )
      .orderBy(profileReviews.createdAt);
    return rows.map(toReview);
  }

  async updateStatus(
    reviewId: string,
    status: ProfileReview["status"],
    reviewedAt: Date,
  ): Promise<ProfileReview> {
    const rows = await this.db
      .update(profileReviews)
      .set({ status, reviewedAt })
      .where(eq(profileReviews.id, reviewId))
      .returning();
    const row = rows[0];
    if (!row) throw new Error("画像审阅不存在");
    return toReview(row);
  }

  async markInvalidatedByMemoryIds(memoryIds: string[], at: Date): Promise<number> {
    let invalidated = 0;
    for (const memoryId of memoryIds) {
      const rows = await this.db
        .update(profileReviews)
        .set({ invalidatedAt: at })
        .where(
          and(isNull(profileReviews.invalidatedAt), sql`${profileReviews.memoryIds} ? ${memoryId}`),
        )
        .returning({ id: profileReviews.id });
      invalidated += rows.length;
    }
    return invalidated;
  }
}
