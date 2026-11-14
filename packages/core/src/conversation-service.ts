import type {
  ConversationDto,
  CreateConversationInput,
  MessageDto,
  PromptSnapshotDetailDto,
} from "@secho/contracts";
import { toConversationDto, toMessageDto, toPromptSnapshotDetailDto } from "./dto.ts";
import type {
  CharacterRepository,
  Clock,
  ConversationRepository,
  IdGenerator,
  MessageRepository,
  PromptSnapshotRepository,
} from "./ports.ts";
import { ChatServiceError } from "./errors.ts";

export interface ConversationServiceDependencies {
  characters: CharacterRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
  snapshots: PromptSnapshotRepository;
  ids: IdGenerator;
  clock: Clock;
}

export class ConversationService {
  private readonly deps: ConversationServiceDependencies;

  constructor(deps: ConversationServiceDependencies) {
    this.deps = deps;
  }

  async create(ownerId: string, input: CreateConversationInput): Promise<ConversationDto> {
    const character = await this.deps.characters.findById(input.characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const conversation = await this.deps.conversations.create({
      id: this.deps.ids.next(),
      ownerId,
      characterId: character.id,
      characterVersionId: character.currentVersionId,
      mode: "companion",
      title: input.title ?? character.name,
      createdAt: this.deps.clock.now(),
    });
    return toConversationDto(conversation);
  }

  async list(ownerId: string): Promise<ConversationDto[]> {
    const conversations = await this.deps.conversations.listByOwner(ownerId);
    return conversations.map(toConversationDto);
  }

  async get(ownerId: string, conversationId: string): Promise<ConversationDto> {
    const conversation = await this.requireConversation(ownerId, conversationId);
    return toConversationDto(conversation);
  }

  async listMessages(ownerId: string, conversationId: string): Promise<MessageDto[]> {
    const conversation = await this.requireConversation(ownerId, conversationId);
    const messages = await this.deps.messages.listPathTo(conversation.activeLeafMessageId);
    return messages.map(toMessageDto);
  }

  async getMessageSnapshot(
    ownerId: string,
    conversationId: string,
    messageId: string,
  ): Promise<PromptSnapshotDetailDto> {
    const conversation = await this.requireConversation(ownerId, conversationId);
    const message = await this.deps.messages.findById(messageId);
    if (!message || message.conversationId !== conversation.id || !message.promptSnapshotId)
      throw new ChatServiceError("snapshot_not_found", "消息快照不存在");
    const snapshot = await this.deps.snapshots.findById(message.promptSnapshotId);
    if (!snapshot) throw new ChatServiceError("snapshot_not_found", "消息快照不存在");
    return toPromptSnapshotDetailDto(snapshot);
  }

  private async requireConversation(ownerId: string, conversationId: string) {
    const conversation = await this.deps.conversations.findById(conversationId);
    if (!conversation || conversation.ownerId !== ownerId)
      throw new ChatServiceError("conversation_not_found", "会话不存在");
    return conversation;
  }
}
