import { IMAGE_MAX_COUNT } from "@secho/contracts";
import type {
  ImageAttachmentDto,
  ChatChannel,
  ChatTurnStatusDto,
  MessageDto,
} from "@secho/contracts";
import { toMessageDto } from "./dto.ts";
import type { ChatTurn, Message } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import type { ServiceDependencies } from "./ports.ts";

export interface AcceptChatInput {
  ownerId: string;
  conversationId: string;
  content: string;
  imageIds?: string[];
  inputKey: string;
  channel?: ChatChannel;
  telegramChatId?: string;
}

export class ChatTurnCoordinator {
  private readonly deps: ServiceDependencies;
  constructor(deps: ServiceDependencies) {
    this.deps = deps;
  }

  async accept(input: AcceptChatInput): Promise<MessageDto> {
    return this.deps.unitOfWork.run(async (r) => {
      const conversation = await r.conversations.lock(input.conversationId);
      if (!conversation || conversation.ownerId !== input.ownerId)
        throw new ChatServiceError("conversation_not_found", "会话不存在");
      const inputKey = `${input.ownerId}/${input.conversationId}/${input.inputKey}`;
      const existing = await r.messages.findByInputKey(inputKey);
      if (existing) return toMessageDto(existing);
      const ids = [...new Set(input.imageIds ?? [])];
      if (
        ids.length !== (input.imageIds ?? []).length ||
        ids.length > IMAGE_MAX_COUNT ||
        (!input.content.trim() && !ids.length)
      )
        throw new ChatServiceError("invalid_input", "输入文字或添加图片");
      const images: ImageAttachmentDto[] = [];
      for (const id of ids) {
        const image = await r.attachments.find(id);
        if (!image || image.ownerId !== input.ownerId || image.conversationId !== conversation.id)
          throw new ChatServiceError("invalid_input", "图片不属于当前会话");
        images.push({
          id,
          mediaType: image.mediaType,
          width: image.width,
          height: image.height,
          sha256: image.sha256,
        });
      }
      const pendingPath = await r.messages.listPathTo(conversation.activeLeafMessageId);
      let pendingImages = images.length;
      for (const message of pendingPath.toReversed()) {
        if (message.senderType !== "user" || message.roleState) break;
        pendingImages += message.attachments?.length ?? 0;
      }
      if (pendingImages > IMAGE_MAX_COUNT)
        throw new ChatServiceError("invalid_input", "一轮最多发送4张图片");
      const now = this.deps.clock.now();
      const previous = await r.chatTurns.find(conversation.id);
      const continuing =
        previous !== null &&
        (previous.status === "pending" || previous.status === "generating") &&
        previous.leafMessageId === conversation.activeLeafMessageId;
      const first = continuing ? previous.firstReceivedAt : now;
      const interruptions = continuing ? previous.interruptions + (previous.leaseUntil ? 1 : 0) : 0;
      const message: Message = {
        id: this.deps.ids.next(),
        conversationId: conversation.id,
        parentId: conversation.activeLeafMessageId,
        senderType: "user",
        senderId: input.ownerId,
        content: input.content,
        ...(images.length ? { attachments: images } : {}),
        inputKey,
        promptSnapshotId: null,
        createdAt: now,
      };
      await r.messages.insert(message);
      await r.attachments.link(message.id, ids);
      await r.conversations.setActiveLeaf(conversation.id, message.id);
      await r.chatTurns.save({
        conversationId: conversation.id,
        revision: (previous?.revision ?? 0) + 1,
        leafMessageId: message.id,
        channel: input.channel ?? "web",
        telegramChatId: input.telegramChatId ?? null,
        firstReceivedAt: first,
        lastReceivedAt: now,
        dueAt: new Date(
          interruptions >= 2
            ? now.getTime() + 1500
            : Math.min(now.getTime() + 1500, first.getTime() + 5000),
        ),
        leaseUntil: previous?.leaseUntil ?? null,
        status: "pending",
        interruptions,
        error: null,
      });
      return toMessageDto(message);
    });
  }

  async claim(conversationId: string, force = false): Promise<ChatTurn | null> {
    return this.deps.unitOfWork.run(async (r) => {
      const conversation = await r.conversations.lock(conversationId);
      if (!conversation) return null;
      const turn = await r.chatTurns.find(conversationId);
      const now = this.deps.clock.now();
      if (
        !turn ||
        turn.status === "idle" ||
        turn.status === "failed" ||
        (!force && turn.dueAt > now) ||
        (turn.leaseUntil !== null && turn.leaseUntil > now)
      )
        return null;
      if (turn.leafMessageId !== conversation.activeLeafMessageId) {
        await r.chatTurns.save({ ...turn, status: "idle", leaseUntil: null });
        return null;
      }
      const claimed = {
        ...turn,
        status: "generating" as const,
        leaseUntil: new Date(now.getTime() + 300_000),
      };
      await r.chatTurns.save(claimed);
      return claimed;
    });
  }

  async refresh(claim: ChatTurn): Promise<boolean> {
    const current = await this.deps.repositories.chatTurns.find(claim.conversationId);
    if (
      !current ||
      current.revision !== claim.revision ||
      current.leaseUntil?.getTime() !== claim.leaseUntil?.getTime()
    )
      return false;
    if (
      current.leaseUntil &&
      current.leaseUntil.getTime() - this.deps.clock.now().getTime() >= 60_000
    )
      return true;
    return this.deps.unitOfWork.run(async (r) => {
      if (!(await r.conversations.lock(claim.conversationId))) return false;
      const turn = await r.chatTurns.find(claim.conversationId);
      if (
        !turn ||
        turn.revision !== claim.revision ||
        turn.leaseUntil?.getTime() !== claim.leaseUntil?.getTime()
      )
        return false;
      claim.leaseUntil = new Date(this.deps.clock.now().getTime() + 300_000);
      await r.chatTurns.save({ ...turn, leaseUntil: claim.leaseUntil });
      return true;
    });
  }

  async release(claim: ChatTurn, error: string | null): Promise<void> {
    await this.deps.unitOfWork.run(async (r) => {
      if (!(await r.conversations.lock(claim.conversationId))) return;
      const current = await r.chatTurns.find(claim.conversationId);
      if (!current || current.leaseUntil?.getTime() !== claim.leaseUntil?.getTime()) return;
      if (error && current.revision === claim.revision && current.telegramChatId) {
        const now = this.deps.clock.now();
        await r.telegramGateway.enqueueOutbound({
          id: this.deps.ids.next(),
          conversationId: current.conversationId,
          chatId: current.telegramChatId,
          kind: "text",
          text: "生成回复失败，请稍后重试。",
          stickerFileId: null,
          replyToMessageId: null,
          status: "pending",
          attempts: 0,
          nextAttemptAt: now,
          lastError: null,
          createdAt: now,
          sentAt: null,
        });
      }
      await r.chatTurns.save({
        ...current,
        leaseUntil: null,
        status:
          current.status === "idle"
            ? "idle"
            : current.revision === claim.revision
              ? error
                ? "failed"
                : "idle"
              : "pending",
        error,
      });
    });
  }

  async cancelPending(
    ownerId: string,
    conversationId: string,
    telegramChatId: string,
  ): Promise<void> {
    await this.deps.unitOfWork.run(async (r) => {
      const conversation = await r.conversations.lock(conversationId);
      if (!conversation || conversation.ownerId !== ownerId) return;
      const turn = await r.chatTurns.find(conversationId);
      if (
        !turn ||
        turn.telegramChatId !== telegramChatId ||
        turn.status === "idle" ||
        turn.status === "failed"
      )
        return;
      await r.chatTurns.save({ ...turn, revision: turn.revision + 1, status: "idle", error: null });
    });
  }

  async retry(ownerId: string, conversationId: string): Promise<void> {
    await this.deps.unitOfWork.run(async (r) => {
      const conversation = await r.conversations.lock(conversationId);
      if (!conversation || conversation.ownerId !== ownerId)
        throw new ChatServiceError("conversation_not_found", "会话不存在");
      const turn = await r.chatTurns.find(conversationId);
      if (
        !turn ||
        turn.status !== "failed" ||
        turn.leafMessageId !== conversation.activeLeafMessageId
      )
        return;
      await r.chatTurns.save({
        ...turn,
        revision: turn.revision + 1,
        status: "pending",
        error: null,
        leaseUntil: null,
        dueAt: this.deps.clock.now(),
      });
    });
  }

  async claimRegenerate(
    ownerId: string,
    conversationId: string,
    messageId: string,
    channel: ChatChannel,
  ): Promise<ChatTurn> {
    return this.deps.unitOfWork.run(async (r) => {
      const conversation = await r.conversations.lock(conversationId);
      if (!conversation || conversation.ownerId !== ownerId)
        throw new ChatServiceError("conversation_not_found", "会话不存在");
      const target = await r.messages.findById(messageId);
      if (
        !target ||
        target.id !== conversation.activeLeafMessageId ||
        target.senderType !== "character" ||
        !target.parentId
      )
        throw new ChatServiceError(
          "regenerate_target_invalid",
          "只能重新生成当前分支的最新一条回复",
        );
      const previous = await r.chatTurns.find(conversation.id);
      const now = this.deps.clock.now();
      if (previous?.leaseUntil && previous.leaseUntil > now)
        throw new ChatServiceError("conversation_busy", "对方正在回复，请稍候");
      const claim: ChatTurn = {
        conversationId: conversation.id,
        revision: (previous?.revision ?? 0) + 1,
        leafMessageId: target.id,
        channel,
        telegramChatId: null,
        firstReceivedAt: now,
        lastReceivedAt: now,
        dueAt: now,
        leaseUntil: new Date(now.getTime() + 300_000),
        status: "generating",
        interruptions: 0,
        error: null,
      };
      await r.chatTurns.save(claim);
      return claim;
    });
  }

  async status(ownerId: string, conversationId: string): Promise<ChatTurnStatusDto> {
    const conversation = await this.deps.repositories.conversations.findById(conversationId);
    if (!conversation || conversation.ownerId !== ownerId)
      throw new ChatServiceError("conversation_not_found", "会话不存在");
    const turn = await this.deps.repositories.chatTurns.find(conversationId);
    return {
      activeLeafMessageId: conversation.activeLeafMessageId,
      status: turn?.status ?? "idle",
      error: turn?.error ?? null,
    };
  }
}
