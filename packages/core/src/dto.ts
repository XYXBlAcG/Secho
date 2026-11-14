import type { CharacterDto, ConversationDto, MessageDto } from "@chatbot/contracts";
import type { CharacterRecord, Conversation, Message } from "./entities.ts";

export function toCharacterDto(record: CharacterRecord): CharacterDto {
  return {
    id: record.id,
    name: record.name,
    nickname: record.nickname,
    visibility: record.visibility,
    currentVersion: {
      id: record.currentVersion.id,
      version: record.currentVersion.version,
      core: record.currentVersion.core,
      createdAt: record.currentVersion.createdAt.toISOString(),
    },
    createdAt: record.createdAt.toISOString(),
  };
}

export function toConversationDto(record: Conversation): ConversationDto {
  return {
    id: record.id,
    characterId: record.characterId,
    characterVersionId: record.characterVersionId,
    mode: record.mode,
    title: record.title,
    activeLeafMessageId: record.activeLeafMessageId,
    createdAt: record.createdAt.toISOString(),
  };
}

export function toMessageDto(record: Message): MessageDto {
  return {
    id: record.id,
    conversationId: record.conversationId,
    parentId: record.parentId,
    senderType: record.senderType,
    senderId: record.senderId,
    content: record.content,
    promptSnapshotId: record.promptSnapshotId,
    createdAt: record.createdAt.toISOString(),
  };
}
