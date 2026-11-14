import {
  attributeCatalogSchema,
  characterCardExportFileSchema,
  characterCardImportResultSchema,
  characterListSchema,
  characterSchema,
  characterVersionListSchema,
  conversationSchema,
  llmSettingsSchema,
  llmSettingsTestResultSchema,
  messageListSchema,
  previewPersonaResultSchema,
  promptSnapshotDetailSchema,
  type AttributeCatalogDto,
  type CharacterCardExportFormat,
  type CharacterCardImportInput,
  type CharacterCardImportResult,
  type CharacterDto,
  type CharacterListDto,
  type CharacterVersionListDto,
  type ConversationDto,
  type CreateCharacterInput,
  type CreateConversationInput,
  type LlmSettingsDto,
  type LlmSettingsTestResult,
  type MessageListDto,
  type PreviewPersonaInput,
  type PreviewPersonaResult,
  type PromptSnapshotDetailDto,
  type SaveLlmSettingsInput,
  type UpdateCharacterVersionInput,
} from "@secho/contracts";
import { readApiError } from "./api-error.ts";
import { streamChat, type StreamHandlers } from "./stream.ts";

export { ApiError } from "./api-error.ts";
export { streamChat } from "./stream.ts";
export type { StreamHandlers } from "./stream.ts";

interface Parser<T> {
  parse: (input: unknown) => T;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
}

async function request(path: string, options: RequestOptions = {}): Promise<Response> {
  const response = await fetch(path, {
    method: options.method ?? "GET",
    credentials: "include",
    ...(options.body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) }),
  });
  if (!response.ok) throw await readApiError(response);
  return response;
}

async function requestJson<T>(
  path: string,
  parser: Parser<T>,
  options: RequestOptions = {},
): Promise<T> {
  return parser.parse(await (await request(path, options)).json());
}

export function fetchCharacters(): Promise<CharacterListDto> {
  return requestJson("/api/characters", characterListSchema);
}

export function fetchCharacter(characterId: string): Promise<CharacterDto> {
  return requestJson(`/api/characters/${encodeURIComponent(characterId)}`, characterSchema);
}

export function createCharacter(input: CreateCharacterInput): Promise<CharacterDto> {
  return requestJson("/api/characters", characterSchema, { method: "POST", body: input });
}

export function fetchAttributeCatalog(): Promise<AttributeCatalogDto> {
  return requestJson("/api/attributes", attributeCatalogSchema);
}

export function fetchCharacterVersions(characterId: string): Promise<CharacterVersionListDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/versions`,
    characterVersionListSchema,
  );
}

export function createCharacterVersion(
  characterId: string,
  input: UpdateCharacterVersionInput,
): Promise<CharacterDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/versions`,
    characterSchema,
    {
      method: "POST",
      body: input,
    },
  );
}

export function activateCharacterVersion(
  characterId: string,
  versionId: string,
): Promise<CharacterDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/versions/${encodeURIComponent(versionId)}/activate`,
    characterSchema,
    { method: "POST" },
  );
}

export function previewPersona(
  characterId: string,
  input: PreviewPersonaInput,
): Promise<PreviewPersonaResult> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/preview`,
    previewPersonaResultSchema,
    { method: "POST", body: input },
  );
}

export function importCharacterCard(
  input: CharacterCardImportInput,
): Promise<CharacterCardImportResult> {
  return requestJson("/api/characters/import", characterCardImportResultSchema, {
    method: "POST",
    body: input,
  });
}

export async function fetchCharacterCardExport(
  characterId: string,
  format: CharacterCardExportFormat,
): Promise<Blob> {
  const response = await request(
    `/api/characters/${encodeURIComponent(characterId)}/export?format=${format}`,
  );
  const text = await response.text();
  const payload: unknown = JSON.parse(text);
  characterCardExportFileSchema.parse(payload);
  return new Blob([text], { type: "application/json" });
}

export function fetchConversation(conversationId: string): Promise<ConversationDto> {
  return requestJson(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    conversationSchema,
  );
}

export function createConversation(input: CreateConversationInput): Promise<ConversationDto> {
  return requestJson("/api/conversations", conversationSchema, { method: "POST", body: input });
}

export function fetchMessages(conversationId: string): Promise<MessageListDto> {
  return requestJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    messageListSchema,
  );
}

export function fetchMessageSnapshot(
  conversationId: string,
  messageId: string,
): Promise<PromptSnapshotDetailDto> {
  return requestJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/snapshot`,
    promptSnapshotDetailSchema,
  );
}

export function sendMessage(
  conversationId: string,
  content: string,
  handlers: StreamHandlers,
): Promise<void> {
  return streamChat(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    { content },
    handlers,
  );
}

export function regenerate(
  conversationId: string,
  messageId: string,
  handlers: StreamHandlers,
): Promise<void> {
  return streamChat(
    `/api/conversations/${encodeURIComponent(conversationId)}/regenerate`,
    { messageId },
    handlers,
  );
}

export function fetchLlmSettings(): Promise<LlmSettingsDto> {
  return requestJson("/api/settings/llm", llmSettingsSchema);
}

export function saveLlmSettings(input: SaveLlmSettingsInput): Promise<LlmSettingsDto> {
  return requestJson("/api/settings/llm", llmSettingsSchema, { method: "PUT", body: input });
}

export function testLlmSettings(input: SaveLlmSettingsInput): Promise<LlmSettingsTestResult> {
  return requestJson("/api/settings/llm/test", llmSettingsTestResultSchema, {
    method: "POST",
    body: input,
  });
}

export async function clearLlmSettings(): Promise<void> {
  await request("/api/settings/llm", { method: "DELETE" });
}
