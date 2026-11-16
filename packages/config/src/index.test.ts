import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "./index.ts";

const baseEnv = {
  DATABASE_URL: "postgres://user:pass@localhost:5432/secho",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  BETTER_AUTH_URL: "http://localhost:3000",
};

describe("parseConfig", () => {
  it("applies defaults for local development", () => {
    const config = parseConfig({ ...baseEnv });
    expect(config).toMatchObject({
      nodeEnv: "development",
      port: 3000,
      host: "0.0.0.0",
      webOrigins: ["http://localhost:5173"],
      llm: { provider: "fake", model: "deepseek-chat", contextWindow: 32768 },
      webDistDir: null,
      telegramPollingEnabled: true,
      telegramStickerPack: null,
      adminEmails: [],
      llmAllowPrivateBaseUrls: false,
    });
  });

  it("parses the Telegram polling switch", () => {
    expect(
      parseConfig({ ...baseEnv, TELEGRAM_POLLING_ENABLED: "false" }).telegramPollingEnabled,
    ).toBe(false);
    expect(
      parseConfig({ ...baseEnv, TELEGRAM_POLLING_ENABLED: "true" }).telegramPollingEnabled,
    ).toBe(true);
    expect(parseConfig({ ...baseEnv, TELEGRAM_POLLING_ENABLED: "" }).telegramPollingEnabled).toBe(
      true,
    );
    expect(() => parseConfig({ ...baseEnv, TELEGRAM_POLLING_ENABLED: "yes" })).toThrow(ConfigError);
  });

  it("parses the optional Telegram sticker pack", () => {
    expect(
      parseConfig({ ...baseEnv, TELEGRAM_STICKER_PACK: "secho_emotions" }).telegramStickerPack,
    ).toBe("secho_emotions");
    expect(parseConfig({ ...baseEnv, TELEGRAM_STICKER_PACK: "  " }).telegramStickerPack).toBeNull();
    expect(parseConfig({ ...baseEnv }).telegramStickerPack).toBeNull();
  });

  it("parses comma separated origins and numeric overrides", () => {
    const config = parseConfig({
      ...baseEnv,
      WEB_ORIGINS: "http://localhost:5173, https://chat.example.com",
      PORT: "8080",
      LLM_PROVIDER: "ollama",
      LLM_BASE_URL: "http://127.0.0.1:11434/v1",
    });
    expect(config.port).toBe(8080);
    expect(config.webOrigins).toEqual(["http://localhost:5173", "https://chat.example.com"]);
    expect(config.llm.provider).toBe("ollama");
  });

  it("rejects missing required secrets", () => {
    expect(() => parseConfig({ ...baseEnv, BETTER_AUTH_SECRET: "short" })).toThrow(ConfigError);
    expect(() => parseConfig({ ...baseEnv, DATABASE_URL: "" })).toThrow(ConfigError);
  });

  it("requires a base url for non fake providers", () => {
    expect(() => parseConfig({ ...baseEnv, LLM_PROVIDER: "ollama" })).toThrow(/LLM_BASE_URL/);
    expect(() =>
      parseConfig({ ...baseEnv, LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "http://x" }),
    ).toThrow(/LLM_API_KEY/);
  });

  it("rejects impossible budgets", () => {
    expect(() =>
      parseConfig({
        ...baseEnv,
        LLM_CONTEXT_WINDOW: "4096",
        LLM_RESERVED_OUTPUT: "1024",
        LLM_MAX_OUTPUT_TOKENS: "4096",
      }),
    ).toThrow(/LLM_RESERVED_OUTPUT/);
  });

  it("parses instance admin emails case-insensitively", () => {
    expect(
      parseConfig({
        ...baseEnv,
        ADMIN_EMAILS: " Owner@Example.com, second@example.com,,",
      }).adminEmails,
    ).toEqual(["owner@example.com", "second@example.com"]);
    expect(() => parseConfig({ ...baseEnv, ADMIN_EMAILS: "not-an-email" })).toThrow(ConfigError);
  });

  it("parses the private base url switch", () => {
    expect(
      parseConfig({ ...baseEnv, LLM_ALLOW_PRIVATE_BASE_URLS: "true" }).llmAllowPrivateBaseUrls,
    ).toBe(true);
    expect(
      parseConfig({ ...baseEnv, LLM_ALLOW_PRIVATE_BASE_URLS: "" }).llmAllowPrivateBaseUrls,
    ).toBe(false);
    expect(() => parseConfig({ ...baseEnv, LLM_ALLOW_PRIVATE_BASE_URLS: "yes" })).toThrow(
      ConfigError,
    );
  });

  it("requires base url and api key for opencode-go", () => {
    expect(() => parseConfig({ ...baseEnv, LLM_PROVIDER: "opencode-go" })).toThrow(/LLM_BASE_URL/);
    expect(() =>
      parseConfig({ ...baseEnv, LLM_PROVIDER: "opencode-go", LLM_BASE_URL: "https://x" }),
    ).toThrow(/LLM_API_KEY/);
    expect(
      parseConfig({
        ...baseEnv,
        LLM_PROVIDER: "opencode-go",
        LLM_BASE_URL: "https://opencode.ai/inference/go/openai/v1",
        LLM_API_KEY: "oc_sk_test",
        LLM_MODEL: "deepseek-v4.1-flash",
      }).llm.provider,
    ).toBe("opencode-go");
  });

  it("resolves the Telegram proxy with explicit setting precedence", () => {
    expect(
      parseConfig({ ...baseEnv, TELEGRAM_PROXY_URL: "http://127.0.0.1:7890" }).telegramProxyUrl,
    ).toBe("http://127.0.0.1:7890/");
    expect(parseConfig({ ...baseEnv, HTTPS_PROXY: "http://127.0.0.1:7891" }).telegramProxyUrl).toBe(
      "http://127.0.0.1:7891/",
    );
    expect(parseConfig({ ...baseEnv, HTTP_PROXY: "http://127.0.0.1:7892" }).telegramProxyUrl).toBe(
      "http://127.0.0.1:7892/",
    );
    expect(parseConfig({ ...baseEnv }).telegramProxyUrl).toBeNull();
    expect(() =>
      parseConfig({ ...baseEnv, TELEGRAM_PROXY_URL: "socks5://127.0.0.1:1080" }),
    ).toThrow(/http\/https/);
  });
});
