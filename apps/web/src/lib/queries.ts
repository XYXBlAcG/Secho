import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AttributeWeights,
  CharacterCardExportFormat,
  CharacterDto,
  ConversationDto,
  UpdateCharacterVersionInput,
} from "@secho/contracts";
import {
  activateCharacterVersion,
  clearLlmSettings,
  createCharacter,
  createCharacterVersion,
  createConversation,
  fetchAttributeCatalog,
  fetchCharacter,
  fetchCharacterCardExport,
  fetchCharacters,
  fetchCharacterVersions,
  fetchConversation,
  fetchLlmSettings,
  fetchMessageSnapshot,
  fetchMessages,
  importCharacterCard,
  previewPersona,
  saveLlmSettings,
  testLlmSettings,
} from "./api.ts";
import { characterCardFileName, downloadBlob } from "./character-card.ts";
import { serializeWeights } from "./persona.ts";

export const queryKeys = {
  characters: ["characters"] as const,
  character: (characterId: string) => ["characters", characterId] as const,
  characterVersions: (characterId: string) => ["characters", characterId, "versions"] as const,
  personaPreview: (characterId: string, weightsKey: string, scenario: string) =>
    ["characters", characterId, "preview", weightsKey, scenario] as const,
  attributeCatalog: ["attributes"] as const,
  conversation: (conversationId: string) => ["conversations", conversationId] as const,
  messages: (conversationId: string) => ["conversations", conversationId, "messages"] as const,
  messageSnapshot: (conversationId: string, messageId: string) =>
    ["conversations", conversationId, "messages", messageId, "snapshot"] as const,
  llmSettings: ["settings", "llm"] as const,
};

export interface ConversationOverview {
  conversation: ConversationDto;
  character: CharacterDto;
}

export function useCharacters() {
  return useQuery({ queryKey: queryKeys.characters, queryFn: fetchCharacters });
}

export function useCharacter(characterId: string) {
  return useQuery({
    queryKey: queryKeys.character(characterId),
    queryFn: () => fetchCharacter(characterId),
  });
}

export function useCharacterVersions(characterId: string) {
  return useQuery({
    queryKey: queryKeys.characterVersions(characterId),
    queryFn: () => fetchCharacterVersions(characterId),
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

export function useCreateConversation() {
  return useMutation({ mutationFn: createConversation });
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
