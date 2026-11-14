import type { UserCharacterAddress, UserCharacterAddressRepository } from "@secho/core";
import { and, eq } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { userCharacterAddresses } from "./schema/index.ts";

function toAddress(row: typeof userCharacterAddresses.$inferSelect): UserCharacterAddress {
  return {
    userId: row.userId,
    characterId: row.characterId,
    address: row.address,
    updatedAt: row.updatedAt,
  };
}

export class PostgresUserCharacterAddressRepository implements UserCharacterAddressRepository {
  private readonly db: DbExecutor;

  constructor(db: DbExecutor) {
    this.db = db;
  }

  async findByUserAndCharacter(
    userId: string,
    characterId: string,
  ): Promise<UserCharacterAddress | null> {
    const rows = await this.db
      .select()
      .from(userCharacterAddresses)
      .where(
        and(
          eq(userCharacterAddresses.userId, userId),
          eq(userCharacterAddresses.characterId, characterId),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? toAddress(row) : null;
  }

  async upsert(record: UserCharacterAddress): Promise<UserCharacterAddress> {
    const rows = await this.db
      .insert(userCharacterAddresses)
      .values({
        userId: record.userId,
        characterId: record.characterId,
        address: record.address,
        updatedAt: record.updatedAt,
      })
      .onConflictDoUpdate({
        target: [userCharacterAddresses.userId, userCharacterAddresses.characterId],
        set: { address: record.address, updatedAt: record.updatedAt },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("保存称呼失败");
    return toAddress(row);
  }

  async delete(userId: string, characterId: string): Promise<void> {
    await this.db
      .delete(userCharacterAddresses)
      .where(
        and(
          eq(userCharacterAddresses.userId, userId),
          eq(userCharacterAddresses.characterId, characterId),
        ),
      );
  }
}
