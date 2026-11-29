import {
  splitChatReply,
  type GenerateMediaMessageInput,
  type GeneratedImageDto,
  type MessageDto,
} from "@secho/contracts";
import { toGeneratedImageDto, toMessageDto } from "./dto.ts";
import type { CharacterRecord, CharacterVersion, Conversation, Message } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import type { MediaGenerationService } from "./media-generation-service.ts";
import type {
  CharacterRepository,
  Clock,
  ConversationRepository,
  IdGenerator,
  LlmProviderResolver,
  MediaAssetRepository,
  MessageRepository,
  UnitOfWork,
} from "./ports.ts";

export const MEDIA_MESSAGE_CAPTION_FALLBACK = "给你看看。";
const CAPTION_TEMPERATURE = 0.9;
const CAPTION_MAX_OUTPUT_TOKENS = 80;
const CAPTION_DESCRIPTION_CHARS = 300;
const CAPTION_PERSONALITY_CHARS = 200;
const CAPTION_SCENARIO_CHARS = 200;

export interface MediaMessageServiceDependencies {
  mediaGeneration: MediaGenerationService;
  characters: CharacterRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
  mediaAssets: MediaAssetRepository;
  unitOfWork: UnitOfWork;
  llmResolver: LlmProviderResolver;
  ids: IdGenerator;
  clock: Clock;
}

export class MediaMessageService {
  private readonly deps: MediaMessageServiceDependencies;

  constructor(deps: MediaMessageServiceDependencies) {
    this.deps = deps;
  }

  async generateForConversation(
    ownerId: string,
    conversationId: string,
    input: GenerateMediaMessageInput,
  ): Promise<MessageDto> {
    const { conversation, character, version } = await this.requireConversation(
      ownerId,
      conversationId,
    );
    const image = await this.deps.mediaGeneration.generateImage(ownerId, conversation.characterId, {
      kind: "image",
      ...(input.scene === undefined ? {} : { scene: input.scene }),
      ...(input.style === undefined ? {} : { style: input.style }),
    });
    const caption = await this.generateCaption(
      ownerId,
      conversation,
      character,
      version,
      input.scene,
    );
    const message = await this.deps.unitOfWork.run(async (repositories) => {
      const active = await repositories.conversations.lock(conversation.id);
      if (!active) throw new ChatServiceError("conversation_not_found", "会话不存在");
      const record: Message = {
        id: this.deps.ids.next(),
        conversationId: active.id,
        parentId: active.activeLeafMessageId,
        senderType: "character",
        senderId: active.characterId,
        content: caption,
        media: [image],
        promptSnapshotId: null,
        proactiveTriggerId: null,
        createdAt: this.deps.clock.now(),
      };
      await repositories.messages.insert(record);
      await repositories.messages.linkMedia(record.id, [image.id]);
      await repositories.conversations.setActiveLeaf(active.id, record.id);
      return record;
    });
    return toMessageDto(message);
  }

  async attachToMessage(
    ownerId: string,
    messageId: string,
    assetIds: readonly string[],
  ): Promise<MessageDto> {
    const message = await this.deps.messages.findById(messageId);
    if (!message) throw new ChatServiceError("message_not_found", "消息不存在");
    const conversation = await this.deps.conversations.findById(message.conversationId);
    if (!conversation || conversation.ownerId !== ownerId)
      throw new ChatServiceError("message_not_found", "消息不存在");
    const images: GeneratedImageDto[] = [];
    for (const assetId of new Set(assetIds)) {
      if (message.media?.some((image) => image.id === assetId)) continue;
      const asset = await this.deps.mediaAssets.findById(assetId);
      if (!asset || asset.ownerId !== ownerId || asset.characterId !== conversation.characterId)
        throw new ChatServiceError("media_asset_not_found", "图片不存在");
      images.push(toGeneratedImageDto(asset));
    }
    if (images.length === 0) return toMessageDto(message);
    await this.deps.messages.linkMedia(
      message.id,
      images.map((image) => image.id),
    );
    return toMessageDto({ ...message, media: [...(message.media ?? []), ...images] });
  }

  private async requireConversation(
    ownerId: string,
    conversationId: string,
  ): Promise<{
    conversation: Conversation;
    character: CharacterRecord;
    version: CharacterVersion;
  }> {
    const conversation = await this.deps.conversations.findById(conversationId);
    if (!conversation || conversation.ownerId !== ownerId)
      throw new ChatServiceError("conversation_not_found", "会话不存在");
    const character = await this.deps.characters.findById(conversation.characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("conversation_not_found", "角色不存在");
    const version = await this.deps.characters.findVersion(conversation.characterVersionId);
    if (!version || version.characterId !== conversation.characterId)
      throw new ChatServiceError("conversation_not_found", "会话绑定的角色版本不存在");
    return { conversation, character, version };
  }

  private async generateCaption(
    ownerId: string,
    conversation: Conversation,
    character: CharacterRecord,
    version: CharacterVersion,
    scene: string | undefined,
  ): Promise<string> {
    try {
      const runtime = await this.deps.llmResolver.resolve(ownerId, conversation.id);
      const result = await runtime.provider.generateText({
        model: runtime.model,
        system: buildCaptionSystem(character, version),
        messages: [{ role: "user", content: `场景：${scene?.trim() || "日常"}，请写配文` }],
        temperature: CAPTION_TEMPERATURE,
        maxOutputTokens: CAPTION_MAX_OUTPUT_TOKENS,
      });
      const caption = splitChatReply(result.text, { allowMultiple: false })[0]?.trim() ?? "";
      return caption.length > 0 ? caption : MEDIA_MESSAGE_CAPTION_FALLBACK;
    } catch {
      return MEDIA_MESSAGE_CAPTION_FALLBACK;
    }
  }
}

function buildCaptionSystem(character: CharacterRecord, version: CharacterVersion): string {
  const core = version.core;
  return [
    `你是${character.name}，正在即时通讯里给对方发一张刚拍的照片。`,
    core.description.trim()
      ? `你的资料：${core.description.trim().slice(0, CAPTION_DESCRIPTION_CHARS)}`
      : "",
    core.personality.trim()
      ? `你的性格：${core.personality.trim().slice(0, CAPTION_PERSONALITY_CHARS)}`
      : "",
    core.scenario.trim()
      ? `当前场景：${core.scenario.trim().slice(0, CAPTION_SCENARIO_CHARS)}`
      : "",
    "只写一句自然的中文配文，不写动作/旁白/系统说明，不超过 40 字，不要提 AI/生成。",
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}
