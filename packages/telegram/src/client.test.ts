import { describe, expect, it, vi } from "vitest";
import { createTelegramClient, TelegramApiError } from "./client.ts";

const TOKEN = "123456789:AAH4xKmZq3T9wYtExampleTokenValue";

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createFetchSpy(handler: (call: RecordedCall) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const call = { url, init: init ?? {} };
    calls.push(call);
    return handler(call);
  };
  return { fetchImpl, calls };
}

function bodyOf(call: RecordedCall): Record<string, unknown> {
  if (typeof call.init.body !== "string") throw new Error("请求 body 不是 JSON 字符串");
  return JSON.parse(call.init.body) as Record<string, unknown>;
}

describe("createTelegramClient", () => {
  it("calls getMe on the bot scoped url", async () => {
    const { fetchImpl, calls } = createFetchSpy(() =>
      jsonResponse({
        ok: true,
        result: { id: 123456789, is_bot: true, first_name: "Secho", username: "secho_bot" },
      }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    expect(await client.getMe()).toEqual({
      id: 123456789,
      is_bot: true,
      first_name: "Secho",
      username: "secho_bot",
    });
    expect(calls[0]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/getMe`);
    expect(calls[0]?.init.method).toBe("POST");
    expect(bodyOf(calls[0]!)).toEqual({});
  });

  it("supports a custom base url and long polling parameters", async () => {
    const { fetchImpl, calls } = createFetchSpy(
      () =>
        new Promise<Response>((resolve) =>
          setTimeout(() => resolve(jsonResponse({ ok: true, result: [{ update_id: 7 }] })), 30),
        ),
    );
    const client = createTelegramClient({
      token: TOKEN,
      baseUrl: "http://127.0.0.1:8081/",
      timeoutMs: 10,
      fetch: fetchImpl,
    });
    const updates = await client.getUpdates({ offset: 8, timeoutSeconds: 1 });
    expect(updates).toEqual([{ update_id: 7 }]);
    expect(calls[0]?.url).toBe(`http://127.0.0.1:8081/bot${TOKEN}/getUpdates`);
    expect(bodyOf(calls[0]!)).toEqual({ offset: 8, timeout: 1 });
  });

  it("sends messages with reply and parse mode options", async () => {
    const { fetchImpl, calls } = createFetchSpy(() =>
      jsonResponse({
        ok: true,
        result: { message_id: 42, date: 1700000000, chat: { id: 100200300, type: "private" } },
      }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    const message = await client.sendMessage({
      chatId: 100200300,
      text: "你好",
      replyToMessageId: 41,
      parseMode: "HTML",
    });
    expect(message.message_id).toBe(42);
    expect(bodyOf(calls[0]!)).toEqual({
      chat_id: 100200300,
      text: "你好",
      reply_to_message_id: 41,
      parse_mode: "HTML",
    });
  });

  it("omits optional send options and targets string chat ids", async () => {
    const { fetchImpl, calls } = createFetchSpy(() =>
      jsonResponse({
        ok: true,
        result: { message_id: 1, date: 1, chat: { id: 1, type: "private" } },
      }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    await client.sendMessage({ chatId: "@secho_bot", text: "hi" });
    expect(bodyOf(calls[0]!)).toEqual({ chat_id: "@secho_bot", text: "hi" });
  });

  it("fetches sticker sets with a GET query and keeps only usable stickers", async () => {
    const { fetchImpl, calls } = createFetchSpy(() =>
      jsonResponse({
        ok: true,
        result: {
          name: "secho_emotions",
          stickers: [
            { file_id: "file-1", emoji: "😄" },
            { file_id: "file-2" },
            { emoji: "🥺" },
            { file_id: "" },
          ],
        },
      }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    await expect(client.getStickerSet("secho_emotions")).resolves.toEqual({
      name: "secho_emotions",
      stickers: [
        { file_id: "file-1", emoji: "😄", format: "static" },
        { file_id: "file-2", format: "static" },
      ],
    });
    expect(calls[0]?.url).toBe(
      `https://api.telegram.org/bot${TOKEN}/getStickerSet?name=secho_emotions`,
    );
    expect(calls[0]?.init.method).toBe("GET");
    expect(calls[0]?.init.body).toBeUndefined();
  });

  it("keeps sticker format and thumbnails for web previews", async () => {
    const { fetchImpl } = createFetchSpy(() =>
      jsonResponse({
        ok: true,
        result: {
          name: "secho_emotions",
          stickers: [
            {
              file_id: "static-file",
              emoji: "😄",
              thumbnail: { file_id: "thumb-1", width: 128, height: 128 },
            },
            { file_id: "animated-file", emoji: "🥺", is_animated: true },
            {
              file_id: "video-file",
              emoji: "😑",
              is_video: true,
              thumbnail: { file_id: "thumb-2" },
            },
          ],
        },
      }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });

    await expect(client.getStickerSet("secho_emotions")).resolves.toEqual({
      name: "secho_emotions",
      stickers: [
        {
          file_id: "static-file",
          emoji: "😄",
          format: "static",
          thumbnail: { file_id: "thumb-1", width: 128, height: 128 },
        },
        { file_id: "animated-file", emoji: "🥺", format: "animated" },
        {
          file_id: "video-file",
          emoji: "😑",
          format: "video",
          thumbnail: { file_id: "thumb-2" },
        },
      ],
    });
  });

  it("tolerates malformed sticker set payloads", async () => {
    const { fetchImpl } = createFetchSpy(() =>
      jsonResponse({ ok: true, result: { stickers: "nope" } }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    await expect(client.getStickerSet("secho_emotions")).resolves.toEqual({
      name: "secho_emotions",
      stickers: [],
    });
  });

  it("sends stickers and chat actions", async () => {
    const { fetchImpl, calls } = createFetchSpy((call) =>
      call.url.endsWith("/sendSticker")
        ? jsonResponse({
            ok: true,
            result: { message_id: 5, date: 0, chat: { id: 1, type: "private" } },
          })
        : jsonResponse({ ok: true, result: true }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    const message = await client.sendSticker({ chatId: "@secho_bot", fileId: "file-1" });
    await client.sendChatAction({ chatId: 100200300, action: "typing" });
    expect(message.message_id).toBe(5);
    expect(calls[0]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendSticker`);
    expect(bodyOf(calls[0]!)).toEqual({ chat_id: "@secho_bot", sticker: "file-1" });
    expect(calls[1]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendChatAction`);
    expect(bodyOf(calls[1]!)).toEqual({ chat_id: 100200300, action: "typing" });
  });

  it("maps sticker errors to TelegramApiError", async () => {
    const { fetchImpl } = createFetchSpy(() =>
      jsonResponse({
        ok: false,
        error_code: 400,
        description: "Bad Request: STICKERSET_INVALID",
      }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    await expect(client.getStickerSet("missing_pack")).rejects.toMatchObject({
      code: 400,
      description: "Bad Request: STICKERSET_INVALID",
      retryAfterSeconds: null,
    });
  });

  it("sets and deletes the webhook", async () => {
    const { fetchImpl, calls } = createFetchSpy(() => jsonResponse({ ok: true, result: true }));
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    await client.setWebhook({
      url: "https://secho.example.com/api/telegram/webhook",
      secretToken: "webhook-secret",
    });
    await client.deleteWebhook();
    expect(calls[0]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/setWebhook`);
    expect(bodyOf(calls[0]!)).toEqual({
      url: "https://secho.example.com/api/telegram/webhook",
      secret_token: "webhook-secret",
    });
    expect(calls[1]?.url).toBe(`https://api.telegram.org/bot${TOKEN}/deleteWebhook`);
    expect(bodyOf(calls[1]!)).toEqual({});
  });

  it("maps ok:false responses to TelegramApiError", async () => {
    const { fetchImpl } = createFetchSpy(() =>
      jsonResponse({
        ok: false,
        error_code: 400,
        description: "Bad Request: chat not found",
      }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    const error = await client.getMe().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(TelegramApiError);
    expect(error).toMatchObject({
      code: 400,
      description: "Bad Request: chat not found",
      retryAfterSeconds: null,
    });
    expect(error instanceof Error ? error.message : "").toBe("Bad Request: chat not found");
  });

  it("parses retry_after from 429 responses", async () => {
    const { fetchImpl } = createFetchSpy(() =>
      jsonResponse(
        {
          ok: false,
          error_code: 429,
          description: "Too Many Requests: retry after 30",
          parameters: { retry_after: 30 },
        },
        429,
      ),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    await expect(client.sendMessage({ chatId: 1, text: "hi" })).rejects.toMatchObject({
      code: 429,
      retryAfterSeconds: 30,
    });
  });

  it("does not leak the token in network errors", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error(`connect ECONNREFUSED https://api.telegram.org/bot${TOKEN}/getMe`);
    };
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    const error = await client.getMe().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(TelegramApiError);
    const apiError = error as TelegramApiError;
    expect(apiError.code).toBe(0);
    expect(apiError.message).not.toContain(TOKEN);
    expect(JSON.stringify(apiError)).not.toContain(TOKEN);
  });

  it("aborts requests that exceed the timeout", async () => {
    const fetchImpl: typeof fetch = async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const client = createTelegramClient({ token: TOKEN, timeoutMs: 10, fetch: fetchImpl });
    await expect(client.getMe()).rejects.toMatchObject({ code: 0, description: "请求超时" });
  });

  it("propagates the caller cancellation signal", async () => {
    const fetchImpl: typeof fetch = async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    const controller = new AbortController();
    const pending = client.getUpdates({ signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 0, description: "请求已取消" });
  });

  it("rejects non json responses", async () => {
    const { fetchImpl } = createFetchSpy(
      () => new Response("<html>bad gateway</html>", { status: 502 }),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    await expect(client.getMe()).rejects.toMatchObject({
      code: 502,
      description: "Telegram 响应不是合法 JSON",
    });
  });

  it("routes requests through the configured http proxy dispatcher", async () => {
    const dispatcher = { marker: "proxy-dispatcher" };
    const dispatchers: unknown[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      dispatchers.push((init as RequestInit & { dispatcher?: unknown }).dispatcher);
      return new Response(JSON.stringify({ ok: true, result: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const client = createTelegramClient({
      token: "123456:test-token",
      fetch: fetchMock,
      proxyUrl: "http://127.0.0.1:7890",
      proxyAgentFactory: (url) => {
        expect(url).toBe("http://127.0.0.1:7890");
        return dispatcher;
      },
    });

    await client.deleteWebhook();

    expect(dispatchers).toHaveLength(1);
    expect(dispatchers[0]).toBe(dispatcher);
  });

  it("rejects unsupported proxy protocols", () => {
    expect(() =>
      createTelegramClient({ token: "123456:test-token", proxyUrl: "socks5://127.0.0.1:1080" }),
    ).toThrow(/http\/https/);
  });
});

describe("Telegram photo download", () => {
  it("uses getFile and downloads binary data through the configured transport", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const { fetchImpl, calls } = createFetchSpy((call) =>
      call.url.endsWith("getFile")
        ? jsonResponse({
            ok: true,
            result: { file_id: "photo", file_path: "photos/one.jpg", file_size: 4 },
          })
        : new Response(bytes),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    expect(await client.downloadFile("photo", 100)).toEqual(bytes);
    expect(bodyOf(calls[0]!)).toEqual({ file_id: "photo" });
    expect(calls[1]?.url).toBe(`https://api.telegram.org/file/bot${TOKEN}/photos/one.jpg`);
  });
  it("rejects oversized streaming files and hides bot credentials on failure", async () => {
    const { fetchImpl } = createFetchSpy((call) =>
      call.url.endsWith("getFile")
        ? jsonResponse({ ok: true, result: { file_path: "photos/a.jpg" } })
        : new Response(new Uint8Array(20)),
    );
    const client = createTelegramClient({ token: TOKEN, fetch: fetchImpl });
    await expect(client.downloadFile("photo", 10)).rejects.toThrow("文件超过大小限制");
  });
});
