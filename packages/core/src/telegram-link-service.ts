import { randomInt } from "node:crypto";
import type { TelegramBindCodeDto, TelegramLinkDto } from "@secho/contracts";
import { ChatServiceError } from "./errors.ts";
import type { TelegramBindCode, TelegramLink } from "./entities.ts";
import type { Clock, IdGenerator, TelegramRepository } from "./ports.ts";

const BIND_CODE_TTL_MS = 10 * 60 * 1000;
const BIND_CODE_LENGTH = 6;
const BIND_CODE_ATTEMPTS = 3;
const BIND_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function createCode(): string {
  let code = "";
  for (let index = 0; index < BIND_CODE_LENGTH; index += 1)
    code += BIND_CODE_ALPHABET[randomInt(BIND_CODE_ALPHABET.length)];
  return code;
}

function toLinkDto(link: TelegramLink): TelegramLinkDto {
  return {
    id: link.id,
    chatId: link.chatId,
    username: link.username,
    status: link.status,
    linkedAt: link.linkedAt.toISOString(),
    revokedAt: link.revokedAt === null ? null : link.revokedAt.toISOString(),
  };
}

export interface TelegramLinkDependencies {
  telegram: TelegramRepository;
  ids: IdGenerator;
  clock: Clock;
}

export class TelegramLinkService {
  private readonly deps: TelegramLinkDependencies;

  constructor(deps: TelegramLinkDependencies) {
    this.deps = deps;
  }

  async createBindCode(userId: string): Promise<TelegramBindCodeDto> {
    const settings = await this.deps.telegram.findSettings();
    if (settings === null)
      throw new ChatServiceError(
        "telegram_not_configured",
        "尚未配置 Telegram Bot Token，请先在设置页填写",
      );
    const now = this.deps.clock.now();
    const existing = await this.deps.telegram.findActiveBindCode(userId, now);
    if (existing !== null)
      return { code: existing.code, expiresAt: existing.expiresAt.toISOString() };
    for (let attempt = 0; attempt < BIND_CODE_ATTEMPTS; attempt += 1) {
      const record: TelegramBindCode = {
        code: createCode(),
        userId,
        expiresAt: new Date(now.getTime() + BIND_CODE_TTL_MS),
        usedAt: null,
        createdAt: now,
      };
      if (await this.deps.telegram.createBindCode(record))
        return { code: record.code, expiresAt: record.expiresAt.toISOString() };
    }
    throw new Error("生成 Telegram 绑定码失败");
  }

  async listLinks(userId: string): Promise<TelegramLinkDto[]> {
    const links = await this.deps.telegram.listLinksByUser(userId);
    return links.map(toLinkDto);
  }

  async findByChatId(chatId: string): Promise<TelegramLink | null> {
    return this.deps.telegram.findLinkByChatId(chatId);
  }

  async setActiveConversation(
    userId: string,
    linkId: string,
    conversationId: string | null,
  ): Promise<TelegramLink> {
    const links = await this.deps.telegram.listLinksByUser(userId);
    const target = links.find((link) => link.id === linkId && link.status === "active");
    if (!target) throw new ChatServiceError("link_not_found", "Telegram 绑定不存在");
    const updated = await this.deps.telegram.setActiveConversation(linkId, conversationId);
    if (!updated) throw new ChatServiceError("link_not_found", "Telegram 绑定不存在");
    return updated;
  }

  async revoke(userId: string, linkId: string): Promise<void> {
    const revoked = await this.deps.telegram.revokeLink(userId, linkId, this.deps.clock.now());
    if (revoked === null) throw new ChatServiceError("link_not_found", "Telegram 绑定不存在");
  }

  async redeem(code: string, chatId: string, username: string | null): Promise<TelegramLink> {
    const now = this.deps.clock.now();
    const record = await this.deps.telegram.findBindCode(code.trim().toUpperCase());
    if (record === null || record.expiresAt.getTime() <= now.getTime())
      throw new ChatServiceError("invalid_bind_code", "绑定码无效或已过期");
    const existing = await this.deps.telegram.findLinkByChatId(chatId);
    if (record.usedAt !== null) {
      if (existing !== null && existing.userId === record.userId && existing.status === "active")
        return existing;
      throw new ChatServiceError("invalid_bind_code", "绑定码已被使用");
    }
    if (existing !== null) {
      if (existing.userId === record.userId && existing.status === "active") return existing;
      throw new ChatServiceError("chat_already_linked", "该 Telegram 聊天已绑定账号");
    }
    const link: TelegramLink = {
      id: this.deps.ids.next(),
      userId: record.userId,
      chatId,
      username,
      status: "active",
      activeConversationId: null,
      linkedAt: now,
      revokedAt: null,
    };
    const redeemed = await this.deps.telegram.redeemBindCode({ code: record.code, link, now });
    if (redeemed === null) throw new ChatServiceError("invalid_bind_code", "绑定码无效或已过期");
    return redeemed;
  }
}
