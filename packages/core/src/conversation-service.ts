import type {
  ConversationDto,
  CreateConversationInput,
  MessageBranchesDto,
  MessageDto,
  PromptSnapshotDetailDto,
  SwitchActiveLeafInput,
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
    const conversations = await this.deps.conversations.listByOwnerWithPreview(ownerId);
    return conversations.map((conversation) =>
      toConversationDto(conversation, conversation.lastMessage),
    );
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

  async getMessageBranches(
    ownerId: string,
    conversationId: string,
    messageId: string,
  ): Promise<MessageBranchesDto> {
    const conversation = await this.requireConversation(ownerId, conversationId);
    const message = await this.deps.messages.findById(messageId);
    if (!message || message.conversationId !== conversation.id)
      throw new ChatServiceError("branch_not_found", "消息不存在");
    const siblings = await this.deps.messages.listSiblings(conversation.id, message.parentId);
    const index = siblings.findIndex((sibling) => sibling.id === messageId);
    if (index < 0) throw new ChatServiceError("branch_not_found", "消息不存在");
    return {
      messageId,
      parentId: message.parentId,
      index,
      total: siblings.length,
      branches: siblings.map(toMessageDto),
      activeLeafId: conversation.activeLeafMessageId,
    };
  }

  async switchActiveLeaf(
    ownerId: string,
    conversationId: string,
    input: SwitchActiveLeafInput,
  ): Promise<MessageDto[]> {
    const conversation = await this.requireConversation(ownerId, conversationId);
    const target = await this.deps.messages.findById(input.messageId);
    if (!target || target.conversationId !== conversation.id)
      throw new ChatServiceError("branch_not_found", "消息不存在");
    await this.deps.conversations.setActiveLeaf(conversation.id, target.id);
    return this.listMessages(ownerId, conversationId);
  }
}
