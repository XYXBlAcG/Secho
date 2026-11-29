import { z } from "zod";
import {
  readWebPageSchema,
  searchQuerySchema,
  type LlmTool,
  type LlmToolCall,
  type SaveSearchSettingsInput,
  type SearchSettingsDto,
} from "@secho/contracts";
import { maskSecret, type SecretCipher } from "./crypto.ts";
import type {
  ChatToolExecution,
  ChatToolOutput,
  ChatToolProvider,
  Clock,
  SearchSettingsRepository,
} from "./ports.ts";

export interface WebSearchProvider {
  call(
    name: "web_search_exa" | "web_fetch_exa",
    args: Record<string, unknown>,
    apiKey: string | null,
    signal?: AbortSignal,
  ): Promise<ChatToolOutput>;
}
export interface SearchToolDependencies {
  settings: SearchSettingsRepository;
  cipher: SecretCipher;
  clock: Clock;
  provider: WebSearchProvider;
}
const DEFINITIONS: LlmTool[] = [
  {
    name: "web_search",
    description:
      "搜索公开网页以核对当前事实、最新游戏公告或用户明确要求查询的问题。query只描述公开问题，objective说明要核实什么；优先官方来源。",
    parameters: z.toJSONSchema(searchQuerySchema),
  },
  {
    name: "read_web_page",
    description: "读取已知公开网页的正文，核对搜索摘要、公告细节与日期。",
    parameters: z.toJSONSchema(readWebPageSchema),
  },
];

export class SearchToolService implements ChatToolProvider {
  private readonly deps: SearchToolDependencies;
  constructor(deps: SearchToolDependencies) {
    this.deps = deps;
  }

  async getSettings(ownerId: string): Promise<SearchSettingsDto> {
    const settings = await this.deps.settings.find(ownerId);
    return {
      enabled: settings?.enabled ?? true,
      hasApiKey: settings?.apiKeyCiphertext != null,
      apiKeyHint: settings?.apiKeyHint ?? null,
      updatedAt: settings?.updatedAt.toISOString() ?? null,
    };
  }

  async saveSettings(ownerId: string, input: SaveSearchSettingsInput): Promise<SearchSettingsDto> {
    const previous = await this.deps.settings.find(ownerId);
    await this.deps.settings.save({
      userId: ownerId,
      enabled: input.enabled,
      apiKeyCiphertext:
        input.apiKey === undefined
          ? (previous?.apiKeyCiphertext ?? null)
          : input.apiKey === null
            ? null
            : this.deps.cipher.encrypt(input.apiKey),
      apiKeyHint:
        input.apiKey === undefined
          ? (previous?.apiKeyHint ?? null)
          : input.apiKey === null
            ? null
            : maskSecret(input.apiKey),
      updatedAt: this.deps.clock.now(),
    });
    return this.getSettings(ownerId);
  }

  async definitions(ownerId: string): Promise<LlmTool[]> {
    return (await this.deps.settings.find(ownerId))?.enabled === false
      ? []
      : structuredClone(DEFINITIONS);
  }

  async execute(
    ownerId: string,
    call: LlmToolCall,
    execution: ChatToolExecution,
  ): Promise<ChatToolOutput | null> {
    if (call.name !== "web_search" && call.name !== "read_web_page") return null;
    const settings = await this.deps.settings.find(ownerId);
    if (settings?.enabled === false)
      return { text: "联网搜索已关闭。", sources: [], isError: true };
    try {
      const args: unknown = JSON.parse(call.arguments);
      const apiKey = settings?.apiKeyCiphertext
        ? this.deps.cipher.decrypt(settings.apiKeyCiphertext)
        : null;
      if (call.name === "web_search")
        return await this.deps.provider.call(
          "web_search_exa",
          { ...searchQuerySchema.parse(args), numResults: 3 },
          apiKey,
          execution.signal,
        );
      return await this.deps.provider.call(
        "web_fetch_exa",
        { ...readWebPageSchema.parse(args), maxCharacters: 6000 },
        apiKey,
        execution.signal,
      );
    } catch (error) {
      if (execution.signal?.aborted) throw error;
      return {
        text:
          error instanceof z.ZodError || error instanceof SyntaxError
            ? "查询参数不符合要求，请只传公开搜索问题或HTTPS网页地址。"
            : "本次联网查询未成功，当前没有取得新的网页证据。",
        sources: [],
        isError: true,
      };
    }
  }

  async test(ownerId: string): Promise<{ ok: boolean; message: string }> {
    const result = await this.execute(
      ownerId,
      {
        id: "connection-test",
        name: "web_search",
        arguments: JSON.stringify({
          query: "明日方舟 官方网站",
          objective: "验证搜索连接，返回官方网站",
        }),
      },
      { context: { conversationId: "connection-test", characterId: "connection-test" } },
    );
    if (result === null) return { ok: false, message: "该工具不可用。" };
    return { ok: !result.isError, message: result.isError ? result.text : "已连接" };
  }
}
