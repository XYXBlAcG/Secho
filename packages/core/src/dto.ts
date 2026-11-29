import type {
  CharacterDto,
  CharacterVersionDto,
  CharacterVisualProfileDto,
  ConversationDto,
  GeneratedImageDto,
  LlmProviderConfigDto,
  MediaProviderConfigDto,
  MemoryDto,
  MessageDto,
  ProactiveFeedbackDto,
  ProactivePreferencesDto,
  ProactiveTriggerDto,
  ProfileReviewDto,
  PromptSnapshotDetailDto,
  ReferenceImageDto,
} from "@secho/contracts";
import type {
  CharacterRecord,
  CharacterReferenceImage,
  CharacterVersion,
  CharacterVisualProfile,
  Conversation,
  ConversationLastMessage,
  LlmProviderConfig,
  MediaAsset,
  MediaProviderConfig,
  Memory,
  Message,
  ProactiveFeedback,
  ProactivePreferences,
  ProactiveTrigger,
  ProfileReview,
  PromptSnapshot,
} from "./entities.ts";

export function toCharacterVersionDto(record: CharacterVersion): CharacterVersionDto {
  return {
    id: record.id,
    version: record.version,
    core: record.core,
    profile: record.profile,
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
    personaFrozen: record.personaFrozen,
    currentVersion: toCharacterVersionDto(record.currentVersion),
    createdAt: record.createdAt.toISOString(),
  };
}

export function toConversationDto(
  record: Conversation,
  lastMessage: ConversationLastMessage | null = null,
): ConversationDto {
  return {
    id: record.id,
    characterId: record.characterId,
    characterVersionId: record.characterVersionId,
    mode: record.mode,
    title: record.title,
    activeLeafMessageId: record.activeLeafMessageId,
    lastMessageAt: lastMessage === null ? null : lastMessage.createdAt.toISOString(),
    lastMessagePreview: lastMessage === null ? null : lastMessage.preview,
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
    ...(record.stickerIntents?.length ? { stickers: record.stickerIntents } : {}),
    ...(record.attachments?.length ? { attachments: record.attachments } : {}),
    ...(record.media?.length ? { media: record.media } : {}),
    ...(record.sources?.length ? { sources: record.sources } : {}),
    promptSnapshotId: record.promptSnapshotId,
    proactiveTriggerId: record.proactiveTriggerId ?? null,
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
    memoryIds: snapshot.memoryIds,
    ...(snapshot.policy === undefined || snapshot.policy === null
      ? {}
      : { policy: snapshot.policy }),
    ...(snapshot.trace ? { trace: snapshot.trace } : {}),
    createdAt: snapshot.createdAt.toISOString(),
  };
}

export function toMemoryDto(memory: Memory): MemoryDto {
  return {
    id: memory.id,
    characterId: memory.characterId,
    realm: memory.realm,
    kind: memory.kind,
    scope: memory.scope,
    content: memory.content,
    importance: memory.importance,
    confidence: memory.confidence,
    sensitivity: memory.sensitivity,
    status: memory.status,
    sourceMessageIds: memory.sourceMessageIds,
    createdAt: memory.createdAt.toISOString(),
    updatedAt: memory.updatedAt.toISOString(),
  };
}

export function toProfileReviewDto(review: ProfileReview): ProfileReviewDto {
  return {
    id: review.id,
    characterId: review.characterId,
    content: review.content,
    sensitivity: review.sensitivity,
    invalidatedAt: review.invalidatedAt === null ? null : review.invalidatedAt.toISOString(),
    status: review.status,
    createdAt: review.createdAt.toISOString(),
    reviewedAt: review.reviewedAt === null ? null : review.reviewedAt.toISOString(),
  };
}

export function toProactivePreferencesDto(
  preferences: ProactivePreferences,
): ProactivePreferencesDto {
  return {
    characterId: preferences.characterId,
    enabled: preferences.enabled,
    frequency: preferences.frequency,
    quietStart: preferences.quietStart,
    quietEnd: preferences.quietEnd,
    timezone: preferences.timezone,
    pausedUntil: preferences.pausedUntil === null ? null : preferences.pausedUntil.toISOString(),
    updatedAt: preferences.updatedAt.toISOString(),
  };
}

export function toProactiveTriggerDto(trigger: ProactiveTrigger): ProactiveTriggerDto {
  return {
    id: trigger.id,
    characterId: trigger.characterId,
    kind: trigger.kind,
    reason: trigger.reason,
    score: trigger.score,
    status: trigger.status,
    messageId: trigger.messageId,
    createdAt: trigger.createdAt.toISOString(),
    sentAt: trigger.sentAt === null ? null : trigger.sentAt.toISOString(),
  };
}

export function toProactiveFeedbackDto(feedback: ProactiveFeedback): ProactiveFeedbackDto {
  return {
    id: feedback.id,
    characterId: feedback.characterId,
    messageId: feedback.messageId,
    triggerId: feedback.triggerId,
    rating: feedback.rating,
    note: feedback.note,
    createdAt: feedback.createdAt.toISOString(),
  };
}

export function toLlmProviderConfigDto(record: LlmProviderConfig): LlmProviderConfigDto {
  return {
    id: record.id,
    name: record.name,
    provider: record.provider,
    baseUrl: record.baseUrl,
    model: record.model,
    hasApiKey: record.apiKeyCiphertext !== null,
    apiKeyHint: record.apiKeyHint,
    isActive: record.isActive,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toMediaProviderConfigDto(record: MediaProviderConfig): MediaProviderConfigDto {
  return {
    id: record.id,
    name: record.name,
    kind: record.kind,
    baseUrl: record.baseUrl,
    hasApiKey: record.apiKeyCiphertext !== null,
    apiKeyHint: record.apiKeyHint,
    isActive: record.isActive,
    workflow: record.workflow,
    mapping: record.mapping,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toCharacterVisualProfileDto(
  record: CharacterVisualProfile | null,
  characterId: string,
): CharacterVisualProfileDto {
  if (record === null)
    return {
      characterId,
      appearancePrompt: "",
      style: "",
      negativePrompt: "",
      seedLock: null,
      providerId: null,
      updatedAt: null,
    };
  return {
    characterId: record.characterId,
    appearancePrompt: record.appearancePrompt,
    style: record.style,
    negativePrompt: record.negativePrompt,
    seedLock: record.seedLock,
    providerId: record.providerId,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toReferenceImageDto(record: CharacterReferenceImage): ReferenceImageDto {
  return {
    id: record.id,
    mediaType: record.mediaType,
    width: record.width,
    height: record.height,
    sha256: record.sha256,
  };
}

export function toGeneratedImageDto(record: MediaAsset): GeneratedImageDto {
  return {
    id: record.id,
    characterId: record.characterId,
    mediaType: record.mediaType,
    width: record.width,
    height: record.height,
    sha256: record.sha256,
    createdAt: record.createdAt.toISOString(),
  };
}
