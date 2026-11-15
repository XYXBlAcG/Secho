import type { CharacterDto, ConversationDto } from "@secho/contracts";

export type CharacterLookup = ReadonlyMap<string, CharacterDto>;

export function sortConversationsByActivity(
  conversations: readonly ConversationDto[],
): ConversationDto[] {
  return [...conversations].sort((left, right) => {
    const byActivity =
      Date.parse(right.lastMessageAt ?? right.createdAt) -
      Date.parse(left.lastMessageAt ?? left.createdAt);
    if (byActivity !== 0) return byActivity;
    const byCreated = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    if (byCreated !== 0) return byCreated;
    return left.id.localeCompare(right.id);
  });
}

export function latestConversationByCharacter(
  conversations: readonly ConversationDto[],
): Map<string, ConversationDto> {
  const latest = new Map<string, ConversationDto>();
  for (const conversation of sortConversationsByActivity(conversations)) {
    if (!latest.has(conversation.characterId)) {
      latest.set(conversation.characterId, conversation);
    }
  }
  return latest;
}

export function conversationsForCharacter(
  conversations: readonly ConversationDto[],
  characterId: string,
): ConversationDto[] {
  return sortConversationsByActivity(
    conversations.filter((conversation) => conversation.characterId === characterId),
  );
}

export function conversationTitle(
  conversation: ConversationDto,
  characters: CharacterLookup,
): string {
  return characters.get(conversation.characterId)?.name ?? conversation.title ?? "角色";
}

export function conversationPreview(conversation: ConversationDto): string {
  if (conversation.lastMessagePreview !== null && conversation.lastMessagePreview.length > 0) {
    return conversation.lastMessagePreview;
  }
  return conversation.lastMessageAt === null ? "还没有消息" : "（无内容）";
}
