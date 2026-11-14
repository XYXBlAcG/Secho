import type { ConversationDto, CreateConversationInput, MessageDto } from "@chatbot/contracts";
import { toConversationDto, toMessageDto } from "./dto.ts";
import type {
  CharacterRepository,
  Clock,
  ConversationRepository,
  IdGenerator,
  MessageRepository,
} from "./ports.ts";
import { ChatServiceError } from "./errors.ts";

export interface ConversationServiceDependencies {
  characters: CharacterRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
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

  private async requireConversation(ownerId: string, conversationId: string) {
    const conversation = await this.deps.conversations.findById(conversationId);
    if (!conversation || conversation.ownerId !== ownerId)
      throw new ChatServiceError("conversation_not_found", "会话不存在");
    return conversation;
  }
}
