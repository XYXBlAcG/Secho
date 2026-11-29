import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AttributeWeights,
  CharacterCardExportFormat,
  CharacterDto,
  ConversationDto,
  EvalSubmitRatingInput,
  GenerateMediaMessageInput,
  MemoryListDto,
  MessageListDto,
  ProactiveFeedbackRating,
  ProfileReviewDto,
  ProfileReviewListDto,
  ReferenceImageListDto,
  RollbackPersonaInput,
  SaveCharacterAddressInput,
  UpdateCharacterVersionInput,
  UpdateCharacterVisualProfileInput,
  UpdateMemoryInput,
  UpdateMediaProviderConfigInput,
  UpdateProactivePreferencesInput,
  UpdateRelationshipInput,
} from "@secho/contracts";
import {
  acceptProfileReview,
  activateCharacterVersion,
  activateMediaProvider,
  clearLlmSettings,
  clearTelegramSettings,
  createCharacter,
  createCharacterVersion,
  createConversation,
  createMediaProvider,
  createTelegramBindCode,
  deleteMediaProvider,
  deleteMemory,
  deleteCharacter,
  deleteReferenceImage,
  fetchChatTurn,
  dismissProfileReview,
  fetchAttributeCatalog,
  fetchCharacter,
  fetchCharacterAddress,
  fetchCharacterVisualProfile,
  setPersonaFrozen,
  fetchCharacterCardExport,
  fetchCharacterCardTemplate,
  fetchCharacterPresets,
  fetchCharacters,
  fetchCharacterVersions,
  fetchConversation,
  fetchConversations,
  fetchEvalNext,
  fetchEvalRun,
  fetchEvalRuns,
  fetchEvalSummary,
  fetchLlmSettings,
  fetchMediaProviders,
  fetchMemories,
  fetchMessageBranches,
  fetchMessageSnapshot,
  fetchMessages,
  fetchPersonaState,
  fetchProactivePreferences,
  fetchProactiveTriggers,
  fetchProfileReviews,
  fetchReferenceImages,
  fetchRelationship,
  fetchTelegramLinks,
  fetchTelegramSettings,
  importCharacterCard,
  instantiateCharacterPreset,
  previewPersona,
  revokeTelegramLink,
  rollbackPersona,
  saveCharacterAddress,
  saveCharacterVisualProfile,
  saveLlmSettings,
  revokeEvalRating,
  sendConversationMedia,
  submitEvalRating,
  submitProactiveFeedback,
  suggestPersonaEdit,
  switchActiveLeaf,
  testLlmSettings,
  testMediaProvider,
  updateMediaProvider,
  updateMemory,
  updateProactivePreferences,
  updateRelationshipIntent,
  updateTelegramSettings,
  uploadReferenceImage,
} from "./api.ts";
import { upsertMediaMessage } from "./chat-media.ts";
import { characterCardFileName, downloadBlob } from "./character-card.ts";
import { serializeWeights } from "./persona.ts";
import { PROACTIVE_TRIGGER_LIST_LIMIT } from "./proactive.ts";

export const queryKeys = {
  characters: ["characters"] as const,
  character: (characterId: string) => ["characters", characterId] as const,
  characterAddress: (characterId: string) => ["characters", characterId, "address"] as const,
  characterVersions: (characterId: string) => ["characters", characterId, "versions"] as const,
  memories: (characterId: string) => ["characters", characterId, "memories"] as const,
  profileReviews: (characterId: string) => ["characters", characterId, "profile-reviews"] as const,
  relationship: (characterId: string) => ["characters", characterId, "relationship"] as const,
  personaState: (characterId: string) => ["characters", characterId, "persona-state"] as const,
  proactivePreferences: (characterId: string) =>
    ["characters", characterId, "proactive-preferences"] as const,
  proactiveTriggers: (characterId: string) =>
    ["characters", characterId, "proactive-triggers"] as const,
  personaPreview: (characterId: string, weightsKey: string, scenario: string) =>
    ["characters", characterId, "preview", weightsKey, scenario] as const,
  characterPresets: ["character-presets"] as const,
  attributeCatalog: ["attributes"] as const,

  visualProfile: (characterId: string) => ["characters", characterId, "visual-profile"] as const,
  referenceImages: (characterId: string) =>
    ["characters", characterId, "reference-images"] as const,

  conversationList: ["conversations", "list"] as const,
  conversation: (conversationId: string) => ["conversations", conversationId] as const,
  chatTurn: (conversationId: string) => ["conversations", conversationId, "turn"] as const,

  messages: (conversationId: string) => ["conversations", conversationId, "messages"] as const,
  messageSnapshot: (conversationId: string, messageId: string) =>
    ["conversations", conversationId, "messages", messageId, "snapshot"] as const,
  messageBranches: (conversationId: string, messageId: string) =>
    ["conversations", conversationId, "messages", messageId, "branches"] as const,
  evalRuns: ["eval", "runs"] as const,
  evalRun: (runId: string) => ["eval", "runs", runId] as const,
  evalNext: (runId: string) => ["eval", "runs", runId, "next"] as const,
  evalSummary: (runId: string) => ["eval", "runs", runId, "summary"] as const,
  llmSettings: ["settings", "llm"] as const,
  mediaProviders: ["settings", "media", "providers"] as const,
  telegramSettings: ["settings", "telegram"] as const,
  telegramLinks: ["telegram", "links"] as const,
};

export interface ConversationOverview {
  conversation: ConversationDto;
  character: CharacterDto;
}

export function useCharacters() {
  return useQuery({ queryKey: queryKeys.characters, queryFn: fetchCharacters });
}

export function useCharacterPresets() {
  return useQuery({ queryKey: queryKeys.characterPresets, queryFn: fetchCharacterPresets });
}

export function useInstantiateCharacterPreset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: instantiateCharacterPreset,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.characters }),
  });
}

export function useCharacter(characterId: string) {
  return useQuery({
    queryKey: queryKeys.character(characterId),
    queryFn: () => fetchCharacter(characterId),
  });
}

export function useSetPersonaFrozen(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (frozen: boolean) => setPersonaFrozen(characterId, frozen),
    onSuccess: (character) => {
      queryClient.setQueryData(queryKeys.character(characterId), character);
      void queryClient.invalidateQueries({ queryKey: queryKeys.characters });
    },
  });
}

export function useCharacterAddress(characterId: string) {
  return useQuery({
    queryKey: queryKeys.characterAddress(characterId),
    queryFn: () => fetchCharacterAddress(characterId),
    retry: false,
  });
}

export function useSaveCharacterAddress(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveCharacterAddressInput) => saveCharacterAddress(characterId, input),
    onSuccess: (address) => {
      queryClient.setQueryData(queryKeys.characterAddress(characterId), address);
    },
  });
}

export function usePersonaEditSuggest(characterId: string) {
  return useMutation({
    mutationFn: (instruction: string) => suggestPersonaEdit(characterId, { instruction }),
  });
}

export function useCharacterVersions(characterId: string) {
  return useQuery({
    queryKey: queryKeys.characterVersions(characterId),
    queryFn: () => fetchCharacterVersions(characterId),
  });
}

export function useMemories(characterId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.memories(characterId),
    queryFn: () => fetchMemories(characterId),
    enabled,
  });
}

export function useUpdateMemory(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ memoryId, input }: { memoryId: string; input: UpdateMemoryInput }) =>
      updateMemory(memoryId, input),
    onSuccess: (memory) => {
      queryClient.setQueryData<MemoryListDto>(queryKeys.memories(characterId), (current) =>
        current?.map((item) => (item.id === memory.id ? memory : item)),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.memories(characterId) });
    },
  });
}

export function useDeleteMemory(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteMemory,
    onSuccess: (_deleted, memoryId) => {
      queryClient.setQueryData<MemoryListDto>(queryKeys.memories(characterId), (current) =>
        current?.filter((item) => item.id !== memoryId),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.memories(characterId) });
    },
  });
}

export function useProfileReviews(characterId: string) {
  return useQuery({
    queryKey: queryKeys.profileReviews(characterId),
    queryFn: () => fetchProfileReviews(characterId),
  });
}

function useProfileReviewDecision(
  characterId: string,
  decide: (reviewId: string) => Promise<ProfileReviewDto>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: decide,
    onSuccess: (review) => {
      queryClient.setQueryData<ProfileReviewListDto>(
        queryKeys.profileReviews(characterId),
        (current) => current?.filter((item) => item.id !== review.id),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.profileReviews(characterId) });
    },
  });
}

export function useAcceptProfileReview(characterId: string) {
  return useProfileReviewDecision(characterId, acceptProfileReview);
}

export function useDismissProfileReview(characterId: string) {
  return useProfileReviewDecision(characterId, dismissProfileReview);
}

export function useRelationship(characterId: string) {
  return useQuery({
    queryKey: queryKeys.relationship(characterId),
    queryFn: () => fetchRelationship(characterId),
  });
}

export function useUpdateRelationshipIntent(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateRelationshipInput) => updateRelationshipIntent(characterId, input),
    onSuccess: (relationship) => {
      queryClient.setQueryData(queryKeys.relationship(characterId), relationship);
      void queryClient.invalidateQueries({ queryKey: queryKeys.relationship(characterId) });
    },
  });
}

export function useAttributeCatalog() {
  return useQuery({
    queryKey: queryKeys.attributeCatalog,
    queryFn: fetchAttributeCatalog,
    staleTime: Infinity,
  });
}

export function usePreviewPersona(
  characterId: string,
  weights: AttributeWeights,
  scenario: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: queryKeys.personaPreview(characterId, serializeWeights(weights), scenario),
    queryFn: () => previewPersona(characterId, { attributeWeights: weights, scenario }),
    enabled,
    retry: false,
    placeholderData: (previous) => previous,
  });
}

export function usePersonaState(characterId: string) {
  return useQuery({
    queryKey: queryKeys.personaState(characterId),
    queryFn: () => fetchPersonaState(characterId),
  });
}

export function useRollbackPersona(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RollbackPersonaInput) => rollbackPersona(characterId, input),
    onSuccess: (state) => {
      queryClient.setQueryData(queryKeys.personaState(characterId), state);
      void queryClient.invalidateQueries({ queryKey: queryKeys.personaState(characterId) });
    },
  });
}

function usePersistProactivePreferences(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateProactivePreferencesInput) =>
      updateProactivePreferences(characterId, input),
    onSuccess: (preferences) => {
      queryClient.setQueryData(queryKeys.proactivePreferences(characterId), preferences);
      void queryClient.invalidateQueries({ queryKey: queryKeys.proactivePreferences(characterId) });
    },
  });
}

export function useProactivePreferences(characterId: string) {
  return useQuery({
    queryKey: queryKeys.proactivePreferences(characterId),
    queryFn: () => fetchProactivePreferences(characterId),
  });
}

export function useUpdateProactivePreferences(characterId: string) {
  return usePersistProactivePreferences(characterId);
}

export function useSetProactivePause(characterId: string) {
  return usePersistProactivePreferences(characterId);
}

export function useProactiveTriggers(characterId: string) {
  return useQuery({
    queryKey: queryKeys.proactiveTriggers(characterId),
    queryFn: () => fetchProactiveTriggers(characterId, PROACTIVE_TRIGGER_LIST_LIMIT),
    staleTime: 0,
  });
}

export function useSubmitProactiveFeedback() {
  return useMutation({
    mutationFn: ({ messageId, rating }: { messageId: string; rating: ProactiveFeedbackRating }) =>
      submitProactiveFeedback(messageId, { rating }),
  });
}

export function useConversations() {
  return useQuery({ queryKey: queryKeys.conversationList, queryFn: fetchConversations });
}

export function useConversationOverview(conversationId: string) {
  return useQuery({
    queryKey: queryKeys.conversation(conversationId),
    queryFn: async (): Promise<ConversationOverview> => {
      const conversation = await fetchConversation(conversationId);
      const character = await fetchCharacter(conversation.characterId);
      return { conversation, character };
    },
  });
}

export function useMessages(conversationId: string) {
  return useQuery({
    queryKey: queryKeys.messages(conversationId),
    queryFn: () => fetchMessages(conversationId),
  });
}

export function useMessageBranches(conversationId: string, messageId: string | null) {
  return useQuery({
    queryKey: queryKeys.messageBranches(conversationId, messageId ?? ""),
    queryFn: () => {
      if (messageId === null) throw new Error("未选择消息");
      return fetchMessageBranches(conversationId, messageId);
    },
    enabled: messageId !== null,
    retry: false,
    staleTime: 0,
  });
}

export function useSwitchActiveLeaf(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) => switchActiveLeaf(conversationId, { messageId }),
    onSuccess: (messages) => {
      queryClient.setQueryData(queryKeys.messages(conversationId), messages);
      void queryClient.invalidateQueries({
        queryKey: queryKeys.conversation(conversationId),
        exact: true,
      });
    },
  });
}

export function useMessageSnapshot(conversationId: string, messageId: string) {
  return useQuery({
    queryKey: queryKeys.messageSnapshot(conversationId, messageId),
    queryFn: () => fetchMessageSnapshot(conversationId, messageId),
  });
}

export function useCreateCharacter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createCharacter,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.characters }),
  });
}

export function useCreateCharacterVersion(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateCharacterVersionInput) => createCharacterVersion(characterId, input),
    onSuccess: (character) => {
      queryClient.setQueryData(queryKeys.character(characterId), character);
      void queryClient.invalidateQueries({ queryKey: queryKeys.characters });
    },
  });
}

export function useActivateCharacterVersion(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (versionId: string) => activateCharacterVersion(characterId, versionId),
    onSuccess: (character) => {
      queryClient.setQueryData(queryKeys.character(characterId), character);
      void queryClient.invalidateQueries({ queryKey: queryKeys.characters });
    },
  });
}

export function useImportCharacterCard() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: importCharacterCard,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.characters }),
  });
}

export function useExportCharacterCard() {
  return useMutation({
    mutationFn: async ({
      character,
      format,
    }: {
      character: CharacterDto;
      format: CharacterCardExportFormat;
    }) => {
      const blob = await fetchCharacterCardExport(character.id, format);
      return { blob, filename: characterCardFileName(character.name, format) };
    },
    onSuccess: ({ blob, filename }) => downloadBlob(blob, filename),
  });
}

export function useDownloadCharacterCardTemplate() {
  return useMutation({
    mutationFn: fetchCharacterCardTemplate,
    onSuccess: (blob, format) => downloadBlob(blob, `secho-character-card-template-${format}.json`),
  });
}

export function useCreateConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createConversation,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.conversationList }),
  });
}

export function useLlmSettings() {
  return useQuery({ queryKey: queryKeys.llmSettings, queryFn: fetchLlmSettings });
}

export function useSaveLlmSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: saveLlmSettings,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.llmSettings }),
  });
}

export function useTestLlmSettings() {
  return useMutation({ mutationFn: testLlmSettings });
}

export function useClearLlmSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: clearLlmSettings,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.llmSettings }),
  });
}

export function useMediaProviders() {
  return useQuery({ queryKey: queryKeys.mediaProviders, queryFn: fetchMediaProviders });
}

export function useCreateMediaProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createMediaProvider,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.mediaProviders }),
  });
}

export function useUpdateMediaProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      providerId,
      input,
    }: {
      providerId: string;
      input: UpdateMediaProviderConfigInput;
    }) => updateMediaProvider(providerId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.mediaProviders }),
  });
}

export function useDeleteMediaProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteMediaProvider,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.mediaProviders }),
  });
}

export function useActivateMediaProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: activateMediaProvider,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.mediaProviders }),
  });
}

export function useTestMediaProvider() {
  return useMutation({ mutationFn: testMediaProvider });
}

export function useCharacterVisualProfile(characterId: string) {
  return useQuery({
    queryKey: queryKeys.visualProfile(characterId),
    queryFn: () => fetchCharacterVisualProfile(characterId),
    retry: false,
  });
}

export function useSaveCharacterVisualProfile(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateCharacterVisualProfileInput) =>
      saveCharacterVisualProfile(characterId, input),
    onSuccess: (profile) => {
      queryClient.setQueryData(queryKeys.visualProfile(characterId), profile);
    },
  });
}

export function useReferenceImages(characterId: string) {
  return useQuery({
    queryKey: queryKeys.referenceImages(characterId),
    queryFn: () => fetchReferenceImages(characterId),
    retry: false,
  });
}

export function useUploadReferenceImage(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadReferenceImage(characterId, file),
    onSuccess: (image) => {
      queryClient.setQueryData<ReferenceImageListDto>(
        queryKeys.referenceImages(characterId),
        (current) =>
          current === undefined || current.some((item) => item.id === image.id)
            ? current
            : [...current, image],
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.referenceImages(characterId) });
    },
  });
}

export function useDeleteReferenceImage(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (imageId: string) => deleteReferenceImage(characterId, imageId),
    onSuccess: (_deleted, imageId) => {
      queryClient.setQueryData<ReferenceImageListDto>(
        queryKeys.referenceImages(characterId),
        (current) => current?.filter((image) => image.id !== imageId),
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.referenceImages(characterId) });
    },
  });
}

export function useSendConversationMedia(conversationId: string) {
  const queryClient = useQueryClient();
  const messagesKey = queryKeys.messages(conversationId);
  return useMutation({
    mutationFn: (input: GenerateMediaMessageInput) => sendConversationMedia(conversationId, input),
    onSuccess: (message) => {
      queryClient.setQueryData<MessageListDto>(messagesKey, (current) =>
        current === undefined ? current : upsertMediaMessage(current, message),
      );
      void queryClient.invalidateQueries({ queryKey: messagesKey });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chatTurn(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversationList });
    },
  });
}

export function useTelegramSettings() {
  return useQuery({ queryKey: queryKeys.telegramSettings, queryFn: fetchTelegramSettings });
}

export function useSaveTelegramSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateTelegramSettings,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.telegramSettings }),
  });
}

export function useClearTelegramSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: clearTelegramSettings,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.telegramSettings }),
  });
}

export function useTelegramLinks() {
  return useQuery({ queryKey: queryKeys.telegramLinks, queryFn: fetchTelegramLinks });
}

export function useCreateTelegramBindCode() {
  return useMutation({ mutationFn: createTelegramBindCode });
}

export function useRevokeTelegramLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: revokeTelegramLink,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.telegramLinks }),
  });
}

export function useChatTurn(conversationId: string) {
  return useQuery({
    queryKey: queryKeys.chatTurn(conversationId),
    queryFn: () => fetchChatTurn(conversationId),
    refetchInterval: 750,
  });
}

export function useDeleteCharacter() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: deleteCharacter,
    onSuccess: async (_data, characterId) => {
      client.removeQueries({ queryKey: queryKeys.character(characterId) });
      client.removeQueries({ queryKey: ["conversations"] });
      await client.invalidateQueries({ queryKey: queryKeys.characters });
    },
  });
}

export function useEvalRuns() {
  return useQuery({ queryKey: queryKeys.evalRuns, queryFn: fetchEvalRuns });
}

export function useEvalRun(runId: string | null) {
  return useQuery({
    queryKey: queryKeys.evalRun(runId ?? "none"),
    queryFn: () => fetchEvalRun(runId ?? ""),
    enabled: runId !== null,
  });
}

export function useEvalNext(runId: string | null) {
  return useQuery({
    queryKey: queryKeys.evalNext(runId ?? "none"),
    queryFn: () => fetchEvalNext(runId ?? ""),
    enabled: runId !== null,
  });
}

export function useEvalSummary(runId: string | null) {
  return useQuery({
    queryKey: queryKeys.evalSummary(runId ?? "none"),
    queryFn: () => fetchEvalSummary(runId ?? ""),
    enabled: runId !== null,
  });
}

export function useSubmitEvalRating(runId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ caseId, input }: { caseId: string; input: EvalSubmitRatingInput }) =>
      submitEvalRating(runId, caseId, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalRun(runId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalSummary(runId) });
    },
  });
}

export function useRevokeEvalRating(runId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ratingId: string) => revokeEvalRating(runId, ratingId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalNext(runId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalRun(runId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalSummary(runId) });
    },
  });
}
