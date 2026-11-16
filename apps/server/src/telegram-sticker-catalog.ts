import { CHAT_STICKER_EMOJI } from "@secho/contracts";
import type { ChatStickerIntent } from "@secho/contracts";
import type { TelegramClient } from "@secho/telegram";

export interface StickerCatalog {
  resolve(intent: string, packs: readonly string[]): Promise<string | null>;
}

export interface StickerCatalogLogger {
  warn(context: Record<string, unknown>, message: string): void;
}

export interface TelegramStickerCatalogOptions {
  client: Pick<TelegramClient, "getStickerSet">;
  logger: StickerCatalogLogger;
}

export class TelegramStickerCatalog implements StickerCatalog {
  private readonly client: Pick<TelegramClient, "getStickerSet">;
  private readonly logger: StickerCatalogLogger;
  private readonly fileIdsByEmojiByPack = new Map<string, Map<string, string>>();
  private readonly pendingLoads = new Map<string, Promise<Map<string, string> | null>>();

  constructor(options: TelegramStickerCatalogOptions) {
    this.client = options.client;
    this.logger = options.logger;
  }

  async resolve(intent: string, packs: readonly string[]): Promise<string | null> {
    if (packs.length === 0) return null;
    if (!Object.hasOwn(CHAT_STICKER_EMOJI, intent)) return null;
    const emoji = CHAT_STICKER_EMOJI[intent as ChatStickerIntent];
    for (const pack of packs) {
      const fileIds = await this.load(pack);
      const fileId = fileIds?.get(emoji);
      if (fileId !== undefined) return fileId;
    }
    return null;
  }

  private load(pack: string): Promise<Map<string, string> | null> {
    const cached = this.fileIdsByEmojiByPack.get(pack);
    if (cached !== undefined) return Promise.resolve(cached);
    const pending = this.pendingLoads.get(pack);
    if (pending !== undefined) return pending;
    const pendingLoad = this.client
      .getStickerSet(pack)
      .then((set) => {
        const fileIds = new Map<string, string>();
        for (const sticker of set.stickers) {
          if (sticker.emoji === undefined || fileIds.has(sticker.emoji)) continue;
          fileIds.set(sticker.emoji, sticker.file_id);
        }
        this.fileIdsByEmojiByPack.set(pack, fileIds);
        return fileIds;
      })
      .catch((error: unknown) => {
        this.logger.warn({ pack, err: error }, "读取 Telegram 贴纸集失败，下次回复重新尝试");
        return null;
      })
      .finally(() => {
        this.pendingLoads.delete(pack);
      });
    this.pendingLoads.set(pack, pendingLoad);
    return pendingLoad;
  }
}
