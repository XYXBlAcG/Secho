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

const PACK = "secho_emotions";
const STICKER_SET: TelegramStickerSet = {
  name: PACK,
  stickers: [
    { file_id: "happy-1", emoji: "😄" },
    { file_id: "happy-2", emoji: "😄" },
    { file_id: "sad-1", emoji: "🥺" },
    { file_id: "no-emoji" },
  ],
};

function createCatalog(pack: string | null, client = new FakeStickerClient()) {
  const logger = new FakeLogger();
  client.sets.set(PACK, STICKER_SET);
  const catalog = new TelegramStickerCatalog({ pack, client, logger });
  return { catalog, client, logger };
}

describe("TelegramStickerCatalog", () => {
  it("skips resolution entirely without a configured pack", async () => {
    const { catalog, client } = createCatalog(null);
    await expect(catalog.resolve("开心")).resolves.toBeNull();
    expect(client.calls).toEqual([]);
  });

  it("skips unknown intents without loading the sticker set", async () => {
    const { catalog, client } = createCatalog(PACK);
    await expect(catalog.resolve("happy")).resolves.toBeNull();
    expect(client.calls).toEqual([]);
  });

  it("maps intents through emoji and keeps the first sticker per emoji", async () => {
    const { catalog, client } = createCatalog(PACK);
    await expect(catalog.resolve("开心")).resolves.toBe("happy-1");
    await expect(catalog.resolve("委屈")).resolves.toBe("sad-1");
    expect(client.calls).toEqual([PACK]);
  });

  it("caches the sticker set after the first successful load", async () => {
    const { catalog, client } = createCatalog(PACK);
    await catalog.resolve("开心");
    await catalog.resolve("得意");
    await catalog.resolve("吃饭");
    expect(client.calls).toEqual([PACK]);
  });

  it("returns null on load failure and retries on the next resolve", async () => {
    const { catalog, client, logger } = createCatalog(PACK);
    client.failures.push(new Error("network down"));
    await expect(catalog.resolve("开心")).resolves.toBeNull();
    expect(client.calls).toEqual([PACK]);
    expect(logger.warnings).toHaveLength(1);
    expect(logger.warnings[0]?.context.pack).toBe(PACK);
    await expect(catalog.resolve("开心")).resolves.toBe("happy-1");
    expect(client.calls).toEqual([PACK, PACK]);
  });

  it("shares a single load between concurrent resolves", async () => {
    const client = new FakeStickerClient();
    let release: (set: TelegramStickerSet) => void = () => undefined;
    const catalog = new TelegramStickerCatalog({
      pack: PACK,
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
    const first = catalog.resolve("开心");
    const second = catalog.resolve("委屈");
    await Promise.resolve();
    release(STICKER_SET);
    await expect(first).resolves.toBe("happy-1");
    await expect(second).resolves.toBe("sad-1");
    expect(client.calls).toEqual([PACK]);
  });
});
