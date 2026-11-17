import type { CharacterRepository, ConversationRepository } from "@secho/core";
import type { TelegramStickerSet } from "@secho/telegram";
import { describe, expect, it } from "vitest";
import { StickerPreviewService } from "./sticker-preview-service.ts";

const CONVERSATION_ID = "11111111-1111-4111-8111-111111111111";
const CHARACTER_ID = "22222222-2222-4222-8222-222222222222";
const OWNER_ID = "owner-1";

const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 1, 2, 3,
]);

class FakeStickerClient {
  readonly stickerSets = new Map<string, TelegramStickerSet>();
  readonly downloads: string[] = [];
  failure: Error | null = null;

  async getStickerSet(name: string): Promise<TelegramStickerSet> {
    return this.stickerSets.get(name) ?? { name, stickers: [] };
  }

  async downloadFile(fileId: string): Promise<Uint8Array> {
    this.downloads.push(fileId);
    if (this.failure !== null) throw this.failure;
    return WEBP_BYTES;
  }
}

function createService(options: {
  token?: string | null;
  packs?: string[];
  globalPack?: string | null;
  now?: () => number;
  ownerId?: string;
}) {
  const client = new FakeStickerClient();
  client.stickerSets.set("test_pack", {
    name: "test_pack",
    stickers: [
      {
        file_id: "happy-file",
        emoji: "😄",
        format: "static",
        thumbnail: { file_id: "happy-thumb" },
      },
    ],
  });
  const conversations = {
    findById: async (id: string) =>
      id === CONVERSATION_ID
        ? {
            id,
            ownerId: options.ownerId ?? OWNER_ID,
            characterId: CHARACTER_ID,
            characterVersionId: "version-1",
            mode: "companion" as const,
            title: null,
            activeLeafMessageId: null,
            memoryCursorMessageId: null,
            createdAt: new Date(),
          }
        : null,
  } as unknown as ConversationRepository;
  const characters = {
    findVersion: async (id: string) =>
      id === "version-1"
        ? {
            id,
            characterId: CHARACTER_ID,
            version: 1,
            core: {
              description: "",
              personality: "",
              scenario: "",
              firstMessage: "",
              exampleDialogue: "",
            },
            profile: {
              greetingVariants: [],
              quirks: [],
              exampleDialogues: [],
              stickerPacks: options.packs ?? ["test_pack"],
            },
            attributeWeights: {},
            sourceCard: {},
            createdAt: new Date(),
          }
        : null,
  } as unknown as CharacterRepository;
  let cachedClient: FakeStickerClient | null = null;
  const service = new StickerPreviewService({
    conversations,
    characters,
    getToken: async () => (options.token === undefined ? "token" : options.token),
    clientFactory: () => {
      cachedClient ??= client;
      return cachedClient;
    },
    globalPack: options.globalPack ?? null,
    logger: { warn() {} },
    now: options.now ?? (() => 1_000),
    ttlMs: 10_000,
  });
  return { service, client };
}

describe("StickerPreviewService", () => {
  it("returns the resolved preview bytes and caches them", async () => {
    const { service, client } = createService({});

    const preview = await service.preview(OWNER_ID, CONVERSATION_ID, "开心");

    expect(preview?.mediaType).toBe("image/webp");
    expect(Array.from(preview?.bytes ?? [])).toEqual(Array.from(WEBP_BYTES));
    expect(client.downloads).toEqual(["happy-thumb"]);
    await service.preview(OWNER_ID, CONVERSATION_ID, "开心");
    expect(client.downloads).toEqual(["happy-thumb"]);
  });

  it("refetches after the cache expires", async () => {
    let now = 1_000;
    const { service, client } = createService({ now: () => now });
    await service.preview(OWNER_ID, CONVERSATION_ID, "开心");
    now += 20_000;

    await service.preview(OWNER_ID, CONVERSATION_ID, "开心");

    expect(client.downloads).toHaveLength(2);
  });

  it("stays hidden without a token, a pack, a matching emoji or the right owner", async () => {
    const noToken = createService({ token: null });
    await expect(noToken.service.preview(OWNER_ID, CONVERSATION_ID, "开心")).resolves.toBeNull();

    const noPack = createService({ packs: [] });
    await expect(noPack.service.preview(OWNER_ID, CONVERSATION_ID, "开心")).resolves.toBeNull();

    const noEmoji = createService({});
    await expect(noEmoji.service.preview(OWNER_ID, CONVERSATION_ID, "晚安")).resolves.toBeNull();

    const stranger = createService({ ownerId: "owner-2" });
    await expect(stranger.service.preview(OWNER_ID, CONVERSATION_ID, "开心")).resolves.toBeNull();
  });

  it("uses the global pack as a fallback", async () => {
    const { service, client } = createService({ packs: [], globalPack: "test_pack" });

    const preview = await service.preview(OWNER_ID, CONVERSATION_ID, "开心");

    expect(preview?.bytes).toHaveLength(WEBP_BYTES.length);
    expect(client.downloads).toEqual(["happy-thumb"]);
  });
});
