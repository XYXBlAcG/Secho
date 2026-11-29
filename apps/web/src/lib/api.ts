import {
  imageAttachmentSchema,
  searchSettingsSchema,
  searchConnectionResultSchema,
  type SaveSearchSettingsInput,
} from "@secho/contracts";
import type { MessageDto } from "@secho/contracts";
import { chatTurnStatusSchema } from "@secho/contracts";
import {
  attributeCatalogSchema,
  characterAddressSchema,
  characterCardExportFileSchema,
  characterCardImportResultSchema,
  characterListSchema,
  characterPresetListSchema,
  characterSchema,
  characterVersionListSchema,
  characterVisualProfileSchema,
  conversationListSchema,
  conversationSchema,
  evalNextCaseSchema,
  evalRunDetailSchema,
  evalRunListSchema,
  evalSubmitRatingResultSchema,
  evalSummarySchema,
  llmSettingsSchema,
  llmSettingsTestResultSchema,
  mediaProviderConfigListSchema,
  mediaProviderConfigSchema,
  mediaProviderTestResultSchema,
  memoryListSchema,
  memorySchema,
  messageBranchesSchema,
  messageSchema,
  messageListSchema,
  personaEditResultSchema,
  personaStateSchema,
  previewPersonaResultSchema,
  proactiveFeedbackSchema,
  proactivePreferencesSchema,
  proactiveTriggerListSchema,
  profileReviewListSchema,
  profileReviewSchema,
  promptSnapshotDetailSchema,
  referenceImageListSchema,
  referenceImageSchema,
  relationshipSchema,
  telegramBindCodeSchema,
  telegramLinkListSchema,
  telegramSettingsSchema,
  type AttributeCatalogDto,
  type CharacterAddressDto,
  type CharacterCardExportFormat,
  type CharacterCardImportInput,
  type CharacterCardImportResult,
  type CharacterDto,
  type CharacterListDto,
  type CharacterPresetListDto,
  type CharacterVersionListDto,
  type CharacterVisualProfileDto,
  type ConversationDto,
  type ConversationListDto,
  type EvalNextCaseDto,
  type EvalRunDetailDto,
  type EvalRunListDto,
  type EvalSubmitRatingInput,
  type EvalSubmitRatingResult,
  type EvalSummaryDto,
  type CreateCharacterInput,
  type CreateConversationInput,
  type CreateMediaProviderConfigInput,
  type GenerateMediaMessageInput,
  type LlmSettingsDto,
  type LlmSettingsTestResult,
  type MediaProviderConfigDto,
  type MediaProviderConfigListDto,
  type MediaProviderTestResultDto,
  type MemoryDto,
  type MemoryListDto,
  type MessageBranchesDto,
  type MessageListDto,
  type PersonaEditInput,
  type PersonaEditResult,
  type PersonaStateDto,
  type PreviewPersonaInput,
  type PreviewPersonaResult,
  type ProactiveFeedbackDto,
  type ProactiveFeedbackInput,
  type ProactivePreferencesDto,
  type ProactiveTriggerListDto,
  type ProfileReviewDto,
  type ProfileReviewListDto,
  type PromptSnapshotDetailDto,
  type ReferenceImageDto,
  type ReferenceImageListDto,
  type RelationshipDto,
  type RollbackPersonaInput,
  type SaveCharacterAddressInput,
  type SaveLlmSettingsInput,
  type SaveTelegramSettingsInput,
  type SwitchActiveLeafInput,
  type TelegramBindCodeDto,
  type TelegramLinkListDto,
  type TelegramSettingsDto,
  type UpdateCharacterVersionInput,
  type UpdateCharacterVisualProfileInput,
  type UpdateMediaProviderConfigInput,
  type UpdateMemoryInput,
  type UpdateProactivePreferencesInput,
  type UpdateRelationshipInput,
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
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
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

async function requestNoContent(path: string, options: RequestOptions = {}): Promise<void> {
  await request(path, options);
}

export function fetchCharacters(): Promise<CharacterListDto> {
  return requestJson("/api/characters", characterListSchema);
}

export function fetchCharacterPresets(): Promise<CharacterPresetListDto> {
  return requestJson("/api/character-presets", characterPresetListSchema);
}

export function instantiateCharacterPreset(presetId: string): Promise<CharacterDto> {
  return requestJson(
    `/api/character-presets/${encodeURIComponent(presetId)}/instantiate`,
    characterSchema,
    { method: "POST" },
  );
}

export function fetchCharacter(characterId: string): Promise<CharacterDto> {
  return requestJson(`/api/characters/${encodeURIComponent(characterId)}`, characterSchema);
}

export function setPersonaFrozen(characterId: string, frozen: boolean): Promise<CharacterDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/persona-freeze`,
    characterSchema,
    { method: "PATCH", body: { frozen } },
  );
}

export function createCharacter(input: CreateCharacterInput): Promise<CharacterDto> {
  return requestJson("/api/characters", characterSchema, { method: "POST", body: input });
}

export function fetchAttributeCatalog(): Promise<AttributeCatalogDto> {
  return requestJson("/api/attributes", attributeCatalogSchema);
}

export function fetchCharacterAddress(characterId: string): Promise<CharacterAddressDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/address`,
    characterAddressSchema,
  );
}

export function saveCharacterAddress(
  characterId: string,
  input: SaveCharacterAddressInput,
): Promise<CharacterAddressDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/address`,
    characterAddressSchema,
    { method: "PUT", body: input },
  );
}

export function suggestPersonaEdit(
  characterId: string,
  input: PersonaEditInput,
): Promise<PersonaEditResult> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/persona-edit`,
    personaEditResultSchema,
    { method: "POST", body: input },
  );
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

export function fetchPersonaState(characterId: string): Promise<PersonaStateDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/persona-state`,
    personaStateSchema,
  );
}

export function rollbackPersona(
  characterId: string,
  input: RollbackPersonaInput,
): Promise<PersonaStateDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/persona-rollback`,
    personaStateSchema,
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

export async function fetchCharacterCardTemplate(format: CharacterCardExportFormat): Promise<Blob> {
  const response = await request(`/api/character-cards/template?v=${format.slice(1)}`);
  return response.blob();
}

export function fetchConversations(): Promise<ConversationListDto> {
  return requestJson("/api/conversations", conversationListSchema);
}

export function fetchEvalRuns(): Promise<EvalRunListDto> {
  return requestJson("/api/eval/runs", evalRunListSchema);
}

export function fetchEvalRun(runId: string): Promise<EvalRunDetailDto> {
  return requestJson(`/api/eval/runs/${encodeURIComponent(runId)}`, evalRunDetailSchema);
}

export async function fetchEvalNext(runId: string): Promise<EvalNextCaseDto | null> {
  const response = await request(`/api/eval/runs/${encodeURIComponent(runId)}/next`);
  if (response.status === 204) return null;
  return evalNextCaseSchema.parse(await response.json());
}

export function submitEvalRating(
  runId: string,
  caseId: string,
  input: EvalSubmitRatingInput,
): Promise<EvalSubmitRatingResult> {
  return requestJson(
    `/api/eval/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}/ratings`,
    evalSubmitRatingResultSchema,
    { method: "POST", body: input },
  );
}

export function revokeEvalRating(runId: string, ratingId: string): Promise<void> {
  return requestNoContent(
    `/api/eval/runs/${encodeURIComponent(runId)}/ratings/${encodeURIComponent(ratingId)}/revoke`,
    { method: "POST" },
  );
}

export function fetchEvalSummary(runId: string): Promise<EvalSummaryDto> {
  return requestJson(`/api/eval/runs/${encodeURIComponent(runId)}/summary`, evalSummarySchema);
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

export function fetchMessageBranches(
  conversationId: string,
  messageId: string,
): Promise<MessageBranchesDto> {
  return requestJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/branches`,
    messageBranchesSchema,
  );
}

export function switchActiveLeaf(
  conversationId: string,
  input: SwitchActiveLeafInput,
): Promise<MessageListDto> {
  return requestJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/active-leaf`,
    messageListSchema,
    { method: "POST", body: input },
  );
}

export function sendMessage(
  conversationId: string,
  content: string,
  clientMessageId: string,
  imageIds: string[] = [],
): Promise<MessageDto> {
  return requestJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    messageSchema,
    { method: "POST", body: { content, clientMessageId, imageIds } },
  );
}

export function fetchChatTurn(conversationId: string) {
  return requestJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/turn`,
    chatTurnStatusSchema,
  );
}

export function deleteCharacter(characterId: string): Promise<void> {
  return requestNoContent(`/api/characters/${encodeURIComponent(characterId)}`, {
    method: "DELETE",
  });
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

export function fetchMemories(characterId: string): Promise<MemoryListDto> {
  return requestJson(
    `/api/memories?characterId=${encodeURIComponent(characterId)}`,
    memoryListSchema,
  );
}

export function updateMemory(memoryId: string, input: UpdateMemoryInput): Promise<MemoryDto> {
  return requestJson(`/api/memories/${encodeURIComponent(memoryId)}`, memorySchema, {
    method: "PATCH",
    body: input,
  });
}

export async function deleteMemory(memoryId: string): Promise<void> {
  await requestNoContent(`/api/memories/${encodeURIComponent(memoryId)}`, { method: "DELETE" });
}

export function fetchProfileReviews(characterId: string): Promise<ProfileReviewListDto> {
  return requestJson(
    `/api/profile-reviews?characterId=${encodeURIComponent(characterId)}`,
    profileReviewListSchema,
  );
}

export function acceptProfileReview(reviewId: string): Promise<ProfileReviewDto> {
  return requestJson(
    `/api/profile-reviews/${encodeURIComponent(reviewId)}/accept`,
    profileReviewSchema,
    { method: "POST" },
  );
}

export function dismissProfileReview(reviewId: string): Promise<ProfileReviewDto> {
  return requestJson(
    `/api/profile-reviews/${encodeURIComponent(reviewId)}/dismiss`,
    profileReviewSchema,
    { method: "POST" },
  );
}

export function fetchRelationship(characterId: string): Promise<RelationshipDto> {
  return requestJson(
    `/api/relationships?characterId=${encodeURIComponent(characterId)}`,
    relationshipSchema,
  );
}

export function updateRelationshipIntent(
  characterId: string,
  input: UpdateRelationshipInput,
): Promise<RelationshipDto> {
  return requestJson(`/api/relationships/${encodeURIComponent(characterId)}`, relationshipSchema, {
    method: "PATCH",
    body: input,
  });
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
  await requestNoContent("/api/settings/llm", { method: "DELETE" });
}

export function fetchTelegramSettings(): Promise<TelegramSettingsDto> {
  return requestJson("/api/settings/telegram", telegramSettingsSchema);
}

export function updateTelegramSettings(
  input: SaveTelegramSettingsInput,
): Promise<TelegramSettingsDto> {
  return requestJson("/api/settings/telegram", telegramSettingsSchema, {
    method: "PUT",
    body: input,
  });
}

export async function clearTelegramSettings(): Promise<void> {
  await requestNoContent("/api/settings/telegram", { method: "DELETE" });
}

export function fetchTelegramLinks(): Promise<TelegramLinkListDto> {
  return requestJson("/api/telegram/links", telegramLinkListSchema);
}

export function createTelegramBindCode(): Promise<TelegramBindCodeDto> {
  return requestJson("/api/telegram/bind-code", telegramBindCodeSchema, { method: "POST" });
}

export async function revokeTelegramLink(linkId: string): Promise<void> {
  await requestNoContent(`/api/telegram/links/${encodeURIComponent(linkId)}`, {
    method: "DELETE",
  });
}

export function fetchProactivePreferences(characterId: string): Promise<ProactivePreferencesDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/proactive-preferences`,
    proactivePreferencesSchema,
  );
}

export function updateProactivePreferences(
  characterId: string,
  input: UpdateProactivePreferencesInput,
): Promise<ProactivePreferencesDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/proactive-preferences`,
    proactivePreferencesSchema,
    { method: "PUT", body: input },
  );
}

export function fetchProactiveTriggers(
  characterId: string,
  limit: number,
): Promise<ProactiveTriggerListDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/proactive-triggers?limit=${limit}`,
    proactiveTriggerListSchema,
  );
}

export function submitProactiveFeedback(
  messageId: string,
  input: ProactiveFeedbackInput,
): Promise<ProactiveFeedbackDto> {
  return requestJson(
    `/api/messages/${encodeURIComponent(messageId)}/proactive-feedback`,
    proactiveFeedbackSchema,
    { method: "POST", body: input },
  );
}

export function retryChatTurn(conversationId: string): Promise<void> {
  return requestNoContent(`/api/conversations/${encodeURIComponent(conversationId)}/turn/retry`, {
    method: "POST",
  });
}

export async function uploadChatImage(conversationId: string, file: File) {
  const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/images`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": file.type },
    body: file,
  });
  if (!response.ok) throw await readApiError(response);
  return imageAttachmentSchema.parse(await response.json());
}
export function fetchMediaProviders(): Promise<MediaProviderConfigListDto> {
  return requestJson("/api/settings/media/providers", mediaProviderConfigListSchema);
}

export function createMediaProvider(
  input: CreateMediaProviderConfigInput,
): Promise<MediaProviderConfigDto> {
  return requestJson("/api/settings/media/providers", mediaProviderConfigSchema, {
    method: "POST",
    body: input,
  });
}

export function updateMediaProvider(
  providerId: string,
  input: UpdateMediaProviderConfigInput,
): Promise<MediaProviderConfigDto> {
  return requestJson(
    `/api/settings/media/providers/${encodeURIComponent(providerId)}`,
    mediaProviderConfigSchema,
    { method: "PATCH", body: input },
  );
}

export async function deleteMediaProvider(providerId: string): Promise<void> {
  await requestNoContent(`/api/settings/media/providers/${encodeURIComponent(providerId)}`, {
    method: "DELETE",
  });
}

export function activateMediaProvider(providerId: string): Promise<MediaProviderConfigDto> {
  return requestJson(
    `/api/settings/media/providers/${encodeURIComponent(providerId)}/activate`,
    mediaProviderConfigSchema,
    { method: "POST" },
  );
}

export function testMediaProvider(providerId: string): Promise<MediaProviderTestResultDto> {
  return requestJson(
    `/api/settings/media/providers/${encodeURIComponent(providerId)}/test`,
    mediaProviderTestResultSchema,
    { method: "POST" },
  );
}

export function fetchCharacterVisualProfile(
  characterId: string,
): Promise<CharacterVisualProfileDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/visual-profile`,
    characterVisualProfileSchema,
  );
}

export function saveCharacterVisualProfile(
  characterId: string,
  input: UpdateCharacterVisualProfileInput,
): Promise<CharacterVisualProfileDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/visual-profile`,
    characterVisualProfileSchema,
    { method: "PUT", body: input },
  );
}

export function fetchReferenceImages(characterId: string): Promise<ReferenceImageListDto> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/reference-images`,
    referenceImageListSchema,
  );
}

export async function uploadReferenceImage(
  characterId: string,
  file: File,
): Promise<ReferenceImageDto> {
  const response = await fetch(
    `/api/characters/${encodeURIComponent(characterId)}/reference-images`,
    {
      method: "POST",
      credentials: "include",
      headers: { "content-type": file.type },
      body: file,
    },
  );
  if (!response.ok) throw await readApiError(response);
  return referenceImageSchema.parse(await response.json());
}

export async function deleteReferenceImage(characterId: string, imageId: string): Promise<void> {
  await requestNoContent(
    `/api/characters/${encodeURIComponent(characterId)}/reference-images/${encodeURIComponent(imageId)}`,
    { method: "DELETE" },
  );
}

export function sendConversationMedia(
  conversationId: string,
  input: GenerateMediaMessageInput,
): Promise<MessageDto> {
  return requestJson(
    `/api/conversations/${encodeURIComponent(conversationId)}/media-images`,
    messageSchema,
    { method: "POST", body: input },
  );
}

export function fetchSearchSettings() {
  return requestJson("/api/settings/search", searchSettingsSchema);
}
export function saveSearchSettings(input: SaveSearchSettingsInput) {
  return requestJson("/api/settings/search", searchSettingsSchema, { method: "PUT", body: input });
}
export function testSearchSettings() {
  return requestJson("/api/settings/search/test", searchConnectionResultSchema, { method: "POST" });
}
