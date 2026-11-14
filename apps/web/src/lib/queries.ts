import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CharacterDto, ConversationDto } from "@chatbot/contracts";
import {
  createCharacter,
  createConversation,
  fetchCharacter,
  fetchCharacters,
  fetchConversation,
  fetchMessages,
} from "./api.ts";

export const queryKeys = {
  characters: ["characters"] as const,
  conversation: (conversationId: string) => ["conversations", conversationId] as const,
  messages: (conversationId: string) => ["conversations", conversationId, "messages"] as const,
};

export interface ConversationOverview {
  conversation: ConversationDto;
  character: CharacterDto;
}

export function useCharacters() {
  return useQuery({ queryKey: queryKeys.characters, queryFn: fetchCharacters });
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

export function useCreateCharacter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createCharacter,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.characters }),
  });
}

export function useCreateConversation() {
  return useMutation({ mutationFn: createConversation });
}
