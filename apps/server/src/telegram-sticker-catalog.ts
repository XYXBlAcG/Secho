import { CHAT_STICKER_EMOJI } from "@secho/contracts";
import type { ChatStickerIntent } from "@secho/contracts";
import type { TelegramClient } from "@secho/telegram";

export interface StickerCatalog {
  resolve(intent: string): Promise<string | null>;
}

export interface StickerCatalogLogger {
  warn(context: Record<string, unknown>, message: string): void;
}

export interface TelegramStickerCatalogOptions {
  pack: string | null;
  client: Pick<TelegramClient, "getStickerSet">;
  logger: StickerCatalogLogger;
}

export class TelegramStickerCatalog implements StickerCatalog {
  private readonly pack: string | null;
  private readonly client: Pick<TelegramClient, "getStickerSet">;
  private readonly logger: StickerCatalogLogger;
  private fileIdsByEmoji: Map<string, string> | null = null;
  private pendingLoad: Promise<Map<string, string> | null> | null = null;

  constructor(options: TelegramStickerCatalogOptions) {
    this.pack = options.pack;
    this.client = options.client;
    this.logger = options.logger;
  }

  async resolve(intent: string): Promise<string | null> {
    const pack = this.pack;
    if (pack === null) return null;
    if (!Object.hasOwn(CHAT_STICKER_EMOJI, intent)) return null;
    const fileIds = await this.load(pack);
    return fileIds?.get(CHAT_STICKER_EMOJI[intent as ChatStickerIntent]) ?? null;
  }

  private load(pack: string): Promise<Map<string, string> | null> {
    if (this.fileIdsByEmoji !== null) return Promise.resolve(this.fileIdsByEmoji);
    if (this.pendingLoad !== null) return this.pendingLoad;
    const pendingLoad = this.client
      .getStickerSet(pack)
      .then((set) => {
        const fileIds = new Map<string, string>();
        for (const sticker of set.stickers) {
          if (sticker.emoji === undefined || fileIds.has(sticker.emoji)) continue;
          fileIds.set(sticker.emoji, sticker.file_id);
        }
        this.fileIdsByEmoji = fileIds;
        return fileIds;
      })
      .catch((error: unknown) => {
        this.logger.warn({ pack, err: error }, "读取 Telegram 贴纸集失败，下次回复重新尝试");
        return null;
      })
      .finally(() => {
        this.pendingLoad = null;
      });
    this.pendingLoad = pendingLoad;
    return pendingLoad;
  }
}
