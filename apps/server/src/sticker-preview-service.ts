import { CHAT_STICKER_EMOJI } from "@secho/contracts";
import type { ChatStickerIntent } from "@secho/contracts";
import type { CharacterRepository, ConversationRepository } from "@secho/core";
import type { TelegramClient } from "@secho/telegram";
import { TelegramStickerCatalog } from "./telegram-sticker-catalog.ts";

export interface StickerPreview {
  bytes: Uint8Array;
  mediaType: string;
}

export interface StickerPreviewLogger {
  warn(context: Record<string, unknown>, message: string): void;
}

export interface StickerPreviewDependencies {
  conversations: ConversationRepository;
  characters: CharacterRepository;
  getToken: () => Promise<string | null>;
  clientFactory: (token: string) => Pick<TelegramClient, "getStickerSet" | "downloadFile">;
  globalPack: string | null;
  logger: StickerPreviewLogger;
  now: () => number;
  ttlMs?: number;
  maxBytes?: number;
}

const DEFAULT_TTL_MS = 30 * 60_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 200;

interface CacheEntry extends StickerPreview {
  expiresAt: number;
}

function detectMediaType(bytes: Uint8Array): string {
  if (bytes.length >= 12) {
    const riff = String.fromCharCode(...bytes.subarray(0, 4));
    const webp = String.fromCharCode(...bytes.subarray(8, 12));
    if (riff === "RIFF" && webp === "WEBP") return "image/webp";
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  return "application/octet-stream";
}

export class StickerPreviewService {
  private readonly deps: StickerPreviewDependencies;
  private readonly cache = new Map<string, CacheEntry>();
  private client: Pick<TelegramClient, "getStickerSet" | "downloadFile"> | null = null;
  private catalog: TelegramStickerCatalog | null = null;
  private clientToken: string | null = null;

  constructor(deps: StickerPreviewDependencies) {
    this.deps = deps;
  }

  async preview(
    ownerId: string,
    conversationId: string,
    intent: ChatStickerIntent,
  ): Promise<StickerPreview | null> {
    const conversation = await this.deps.conversations.findById(conversationId);
    if (conversation === null || conversation.ownerId !== ownerId) return null;
    const version = await this.deps.characters.findVersion(conversation.characterVersionId);
    const packs = [
      ...new Set([
        ...(version?.profile?.stickerPacks ?? []),
        ...(this.deps.globalPack === null ? [] : [this.deps.globalPack]),
      ]),
    ];
    if (packs.length === 0) return null;
    const token = await this.deps.getToken();
    if (token === null) return null;
    const client = this.ensureClient(token);
    const catalog = this.ensureCatalog(client);
    const asset = await catalog.resolveAsset(intent, packs);
    if (asset === null) return null;
    const cacheKey = `${asset.pack}:${CHAT_STICKER_EMOJI[intent]}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined && cached.expiresAt > this.deps.now()) return cached;
    const bytes = await client.downloadFile(
      asset.previewFileId ?? asset.fileId,
      this.deps.maxBytes ?? DEFAULT_MAX_BYTES,
    );
    const entry: CacheEntry = {
      bytes,
      mediaType: detectMediaType(bytes),
      expiresAt: this.deps.now() + (this.deps.ttlMs ?? DEFAULT_TTL_MS),
    };
    this.store(cacheKey, entry);
    return entry;
  }

  private store(key: string, entry: CacheEntry): void {
    this.cache.set(key, entry);
    if (this.cache.size <= MAX_CACHE_ENTRIES) return;
    const now = this.deps.now();
    for (const [cachedKey, cached] of this.cache) {
      if (cached.expiresAt <= now) this.cache.delete(cachedKey);
    }
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private ensureClient(token: string): Pick<TelegramClient, "getStickerSet" | "downloadFile"> {
    if (this.client !== null && this.clientToken === token) return this.client;
    this.client = this.deps.clientFactory(token);
    this.clientToken = token;
    this.catalog = null;
    return this.client;
  }

  private ensureCatalog(
    client: Pick<TelegramClient, "getStickerSet" | "downloadFile">,
  ): TelegramStickerCatalog {
    if (this.catalog !== null) return this.catalog;
    this.catalog = new TelegramStickerCatalog({
      client: { getStickerSet: (pack) => client.getStickerSet(pack) },
      logger: this.deps.logger,
    });
    return this.catalog;
  }
}
