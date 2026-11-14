import type {
  CharacterDto,
  CharacterVersionDto,
  ConversationDto,
  MessageDto,
  PromptSnapshotDetailDto,
} from "@secho/contracts";
import type {
  CharacterRecord,
  CharacterVersion,
  Conversation,
  Message,
  PromptSnapshot,
} from "./entities.ts";

export function toCharacterVersionDto(record: CharacterVersion): CharacterVersionDto {
  return {
    id: record.id,
    version: record.version,
    core: record.core,
    attributeWeights: record.attributeWeights,
    createdAt: record.createdAt.toISOString(),
  };
}

export function toCharacterDto(record: CharacterRecord): CharacterDto {
  return {
    id: record.id,
    name: record.name,
    nickname: record.nickname,
    visibility: record.visibility,
    currentVersion: toCharacterVersionDto(record.currentVersion),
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

export function toPromptSnapshotDetailDto(snapshot: PromptSnapshot): PromptSnapshotDetailDto {
  return {
    id: snapshot.id,
    messageId: snapshot.messageId,
    model: snapshot.model,
    templateVersion: snapshot.templateVersion,
    hash: snapshot.hash,
    tokenCounts: snapshot.tokenCounts,
    attributePlan: snapshot.attributePlan,
    createdAt: snapshot.createdAt.toISOString(),
  };
}
