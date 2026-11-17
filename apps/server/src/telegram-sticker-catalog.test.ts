import type { TelegramStickerSet } from "@secho/telegram";
import { describe, expect, it } from "vitest";
import { TelegramStickerCatalog } from "./telegram-sticker-catalog.ts";

interface WarningRecord {
  context: Record<string, unknown>;
  message: string;
}

class FakeStickerClient {
  readonly calls: string[] = [];
  readonly sets = new Map<string, TelegramStickerSet>();
  readonly failures: Error[] = [];

  async getStickerSet(name: string): Promise<TelegramStickerSet> {
    this.calls.push(name);
    const failure = this.failures.shift();
    if (failure !== undefined) throw failure;
    return this.sets.get(name) ?? { name, stickers: [] };
  }
}

class FakeLogger {
  readonly warnings: WarningRecord[] = [];

  warn(context: Record<string, unknown>, message: string): void {
    this.warnings.push({ context, message });
  }
}

const PACK_A = "secho_emotions";
const PACK_B = "secho_books";

const PACK_A_SET: TelegramStickerSet = {
  name: PACK_A,
  stickers: [
    {
      file_id: "happy-a",
      emoji: "😄",
      format: "static",
      thumbnail: { file_id: "happy-a-thumb", width: 128, height: 128 },
    },
    { file_id: "happy-a-second", emoji: "😄", format: "static" },
    { file_id: "sad-a", emoji: "🥺", format: "static" },
    { file_id: "no-emoji", format: "static" },
  ],
};

const PACK_B_SET: TelegramStickerSet = {
  name: PACK_B,
  stickers: [
    { file_id: "happy-b", emoji: "😄", format: "static" },
    { file_id: "proud-b", emoji: "😏", format: "static" },
  ],
};

function createCatalog() {
  const client = new FakeStickerClient();
  client.sets.set(PACK_A, PACK_A_SET);
  client.sets.set(PACK_B, PACK_B_SET);
  const logger = new FakeLogger();
  const catalog = new TelegramStickerCatalog({ client, logger });
  return { catalog, client, logger };
}

describe("TelegramStickerCatalog", () => {
  it("skips resolution entirely without candidate packs", async () => {
    const { catalog, client } = createCatalog();
    await expect(catalog.resolve("开心", [])).resolves.toBeNull();
    expect(client.calls).toEqual([]);
  });

  it("skips unknown intents without loading a sticker set", async () => {
    const { catalog, client } = createCatalog();
    await expect(catalog.resolve("happy", [PACK_A])).resolves.toBeNull();
    expect(client.calls).toEqual([]);
  });

  it("maps intents through emoji and keeps the first sticker per emoji", async () => {
    const { catalog, client } = createCatalog();
    await expect(catalog.resolve("开心", [PACK_A])).resolves.toBe("happy-a");
    await expect(catalog.resolve("委屈", [PACK_A])).resolves.toBe("sad-a");
    expect(client.calls).toEqual([PACK_A]);
  });

  it("resolves in pack order and stops at the first hit", async () => {
    const { catalog, client } = createCatalog();
    await expect(catalog.resolve("开心", [PACK_A, PACK_B])).resolves.toBe("happy-a");
    expect(client.calls).toEqual([PACK_A]);
  });

  it("falls through to later packs when the emoji is missing", async () => {
    const { catalog, client } = createCatalog();
    await expect(catalog.resolve("得意", [PACK_A, PACK_B])).resolves.toBe("proud-b");
    expect(client.calls).toEqual([PACK_A, PACK_B]);
  });

  it("returns null when no pack maps the intent emoji", async () => {
    const { catalog } = createCatalog();
    await expect(catalog.resolve("生气", [PACK_A, PACK_B])).resolves.toBeNull();
  });

  it("caches every loaded pack across resolves", async () => {
    const { catalog, client } = createCatalog();
    await expect(catalog.resolve("得意", [PACK_A, PACK_B])).resolves.toBe("proud-b");
    await expect(catalog.resolve("开心", [PACK_B, PACK_A])).resolves.toBe("happy-b");
    await expect(catalog.resolve("委屈", [PACK_B, PACK_A])).resolves.toBe("sad-a");
    expect(client.calls).toEqual([PACK_A, PACK_B]);
  });

  it("keeps trying later packs after a load failure and retries the failed pack next time", async () => {
    const { catalog, client, logger } = createCatalog();
    client.failures.push(new Error("network down"));
    await expect(catalog.resolve("开心", [PACK_A, PACK_B])).resolves.toBe("happy-b");
    expect(client.calls).toEqual([PACK_A, PACK_B]);
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]?.context.pack).toBe(PACK_A);
    await expect(catalog.resolve("委屈", [PACK_A, PACK_B])).resolves.toBe("sad-a");
    expect(client.calls).toEqual([PACK_A, PACK_B, PACK_A]);
  });

  it("shares a single load per pack between concurrent resolves", async () => {
    const client = new FakeStickerClient();
    let release: (set: TelegramStickerSet) => void = () => undefined;
    const catalog = new TelegramStickerCatalog({
      client: {
        getStickerSet: (name: string) => {
          client.calls.push(name);
          return new Promise<TelegramStickerSet>((resolve) => {
            release = resolve;
          });
        },
      },
      logger: new FakeLogger(),
    });
    const first = catalog.resolve("开心", [PACK_A, PACK_B]);
    const second = catalog.resolve("委屈", [PACK_A, PACK_B]);
    await Promise.resolve();
    release(PACK_A_SET);
    await expect(first).resolves.toBe("happy-a");
    await expect(second).resolves.toBe("sad-a");
    expect(client.calls).toEqual([PACK_A]);
  });

  it("resolves the concrete sticker asset with pack order, format and preview", async () => {
    const { catalog } = createCatalog();

    await expect(catalog.resolveAsset("开心", [PACK_B, PACK_A])).resolves.toEqual({
      pack: PACK_B,
      emoji: "😄",
      intent: "开心",
      fileId: "happy-b",
      format: "static",
      previewFileId: null,
    });
    await expect(catalog.resolveAsset("开心", [PACK_A, PACK_B])).resolves.toEqual({
      pack: PACK_A,
      emoji: "😄",
      intent: "开心",
      fileId: "happy-a",
      format: "static",
      previewFileId: "happy-a-thumb",
    });
    await expect(catalog.resolveAsset("未知意图", [PACK_A])).resolves.toBeNull();
    await expect(catalog.resolveAsset("开心", [])).resolves.toBeNull();
  });
});
