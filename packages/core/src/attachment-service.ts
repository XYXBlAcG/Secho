import { createHash } from "node:crypto";
import { IMAGE_MAX_BYTES, type ImageAttachmentDto } from "@secho/contracts";
import type { Clock, IdGenerator, ImageProcessor, Repositories, UnitOfWork } from "./ports.ts";
import type { ImageAttachment } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";

export interface AttachmentDependencies {
  repositories: Repositories;
  unitOfWork: UnitOfWork;
  processor: ImageProcessor;
  ids: IdGenerator;
  clock: Clock;
}
export class AttachmentService {
  private readonly deps: AttachmentDependencies;
  constructor(deps: AttachmentDependencies) {
    this.deps = deps;
  }

  async upload(
    ownerId: string,
    conversationId: string,
    original: Uint8Array,
    sourceKey?: string,
  ): Promise<ImageAttachmentDto> {
    const conversation = await this.deps.repositories.conversations.findById(conversationId);
    if (!conversation || conversation.ownerId !== ownerId)
      throw new ChatServiceError("conversation_not_found", "会话不存在");
    if (!original.byteLength || original.byteLength > IMAGE_MAX_BYTES)
      throw new ChatServiceError("invalid_input", "图片不能超过10MB");
    const processed = await this.deps.processor.process(original);
    return this.deps.unitOfWork.run(async (r) => {
      const active = await r.conversations.lock(conversationId);
      if (!active || active.ownerId !== ownerId)
        throw new ChatServiceError("conversation_not_found", "会话不存在");
      const existing = sourceKey
        ? await r.attachments.findBySource(conversationId, sourceKey)
        : null;
      const image: ImageAttachment = existing ?? {
        ...processed,
        id: this.deps.ids.next(),
        ownerId,
        conversationId,
        original,
        sha256: createHash("sha256").update(processed.data).digest("hex"),
        sourceKey: sourceKey ?? null,
        createdAt: this.deps.clock.now(),
      };
      if (!existing) await r.attachments.insert(image);
      return {
        id: image.id,
        mediaType: image.mediaType,
        width: image.width,
        height: image.height,
        sha256: image.sha256,
      };
    });
  }

  async get(ownerId: string, id: string): Promise<ImageAttachment> {
    const image = await this.deps.repositories.attachments.find(id);
    if (!image || image.ownerId !== ownerId)
      throw new ChatServiceError("invalid_input", "图片不存在");
    return image;
  }

  async cleanup(): Promise<number> {
    return this.deps.repositories.attachments.deleteExpiredDrafts(
      new Date(this.deps.clock.now().getTime() - 24 * 3600000),
    );
  }
}
