import { CHAT_STICKER_EMOJI } from "@secho/contracts";
import type { ChatStickerIntent } from "@secho/contracts";
import type { TelegramClient, TelegramStickerFormat } from "@secho/telegram";

export interface StickerAsset {
  pack: string;
  emoji: string;
  intent: string;
  fileId: string;
  format: TelegramStickerFormat;
  previewFileId: string | null;
}

export interface StickerCatalog {
  resolve(intent: string, packs: readonly string[]): Promise<string | null>;
  resolveAsset(intent: string, packs: readonly string[]): Promise<StickerAsset | null>;
}

interface StickerEntry {
  fileId: string;
  format: TelegramStickerFormat;
  previewFileId: string | null;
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
  private readonly entriesByEmojiByPack = new Map<string, Map<string, StickerEntry>>();
  private readonly pendingLoads = new Map<string, Promise<Map<string, StickerEntry> | null>>();

  constructor(options: TelegramStickerCatalogOptions) {
    this.client = options.client;
    this.logger = options.logger;
  }

  async resolve(intent: string, packs: readonly string[]): Promise<string | null> {
    const asset = await this.resolveAsset(intent, packs);
    return asset?.fileId ?? null;
  }

  async resolveAsset(intent: string, packs: readonly string[]): Promise<StickerAsset | null> {
    if (packs.length === 0) return null;
    if (!Object.hasOwn(CHAT_STICKER_EMOJI, intent)) return null;
    const emoji = CHAT_STICKER_EMOJI[intent as ChatStickerIntent];
    for (const pack of packs) {
      const entries = await this.load(pack);
      const entry = entries?.get(emoji);
      if (entry === undefined) continue;
      return {
        pack,
        emoji,
        intent,
        fileId: entry.fileId,
        format: entry.format,
        previewFileId: entry.previewFileId,
      };
    }
    return null;
  }

  private load(pack: string): Promise<Map<string, StickerEntry> | null> {
    const cached = this.entriesByEmojiByPack.get(pack);
    if (cached !== undefined) return Promise.resolve(cached);
    const pending = this.pendingLoads.get(pack);
    if (pending !== undefined) return pending;
    const pendingLoad = this.client
      .getStickerSet(pack)
      .then((set) => {
        const entries = new Map<string, StickerEntry>();
        for (const sticker of set.stickers) {
          if (sticker.emoji === undefined || entries.has(sticker.emoji)) continue;
          entries.set(sticker.emoji, {
            fileId: sticker.file_id,
            format: sticker.format,
            previewFileId: sticker.thumbnail?.file_id ?? null,
          });
        }
        this.entriesByEmojiByPack.set(pack, entries);
        return entries;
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
