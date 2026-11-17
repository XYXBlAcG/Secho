import type {
  AttachmentRepository,
  ImageAttachment,
  SearchSettings,
  SearchSettingsRepository,
} from "@secho/core";
import type { ImageAttachmentDto } from "@secho/contracts";
import { and, asc, eq, inArray, lt, notExists } from "drizzle-orm";
import type { DbExecutor } from "./executor.ts";
import { imageAttachments, messageAttachments, searchSettings } from "./schema/index.ts";

export class PostgresAttachmentRepository implements AttachmentRepository {
  private readonly db: DbExecutor;
  constructor(db: DbExecutor) {
    this.db = db;
  }
  async insert(image: ImageAttachment): Promise<void> {
    await this.db.insert(imageAttachments).values(image);
  }
  async find(id: string): Promise<ImageAttachment | null> {
    const [row] = await this.db.select().from(imageAttachments).where(eq(imageAttachments.id, id));
    return row ?? null;
  }
  async findBySource(conversationId: string, sourceKey: string): Promise<ImageAttachment | null> {
    const [row] = await this.db
      .select()
      .from(imageAttachments)
      .where(
        and(
          eq(imageAttachments.conversationId, conversationId),
          eq(imageAttachments.sourceKey, sourceKey),
        ),
      );
    return row ?? null;
  }
  async link(messageId: string, ids: readonly string[]): Promise<void> {
    if (ids.length)
      await this.db
        .insert(messageAttachments)
        .values(ids.map((attachmentId, position) => ({ messageId, attachmentId, position })));
  }
  async infosByMessages(ids: readonly string[]): Promise<Map<string, ImageAttachmentDto[]>> {
    const result = new Map<string, ImageAttachmentDto[]>();
    if (!ids.length) return result;
    const rows = await this.db
      .select({
        messageId: messageAttachments.messageId,
        id: imageAttachments.id,
        mediaType: imageAttachments.mediaType,
        width: imageAttachments.width,
        height: imageAttachments.height,
        sha256: imageAttachments.sha256,
      })
      .from(messageAttachments)
      .innerJoin(imageAttachments, eq(imageAttachments.id, messageAttachments.attachmentId))
      .where(inArray(messageAttachments.messageId, [...ids]))
      .orderBy(asc(messageAttachments.position));
    for (const { messageId, ...image } of rows)
      result.set(messageId, [...(result.get(messageId) ?? []), image]);
    return result;
  }
  async deleteExpiredDrafts(before: Date): Promise<number> {
    const rows = await this.db
      .delete(imageAttachments)
      .where(
        and(
          lt(imageAttachments.createdAt, before),
          notExists(
            this.db
              .select({ id: messageAttachments.attachmentId })
              .from(messageAttachments)
              .where(eq(messageAttachments.attachmentId, imageAttachments.id)),
          ),
        ),
      )
      .returning({ id: imageAttachments.id });
    return rows.length;
  }
}
export class PostgresSearchSettingsRepository implements SearchSettingsRepository {
  private readonly db: DbExecutor;
  constructor(db: DbExecutor) {
    this.db = db;
  }
  async find(userId: string): Promise<SearchSettings | null> {
    const [row] = await this.db
      .select()
      .from(searchSettings)
      .where(eq(searchSettings.userId, userId));
    return row ?? null;
  }
  async save(settings: SearchSettings): Promise<void> {
    await this.db
      .insert(searchSettings)
      .values(settings)
      .onConflictDoUpdate({ target: searchSettings.userId, set: settings });
  }
}
