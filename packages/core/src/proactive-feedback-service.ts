import type {
  ProactiveFeedbackDto,
  ProactiveFeedbackInput,
  ProactiveTriggerDto,
} from "@secho/contracts";
import { toProactiveFeedbackDto, toProactiveTriggerDto } from "./dto.ts";
import type { ProactiveFeedback } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import type {
  CharacterRepository,
  Clock,
  ConversationRepository,
  IdGenerator,
  MessageRepository,
  ProactiveFeedbackRepository,
  ProactiveTriggerRepository,
} from "./ports.ts";

export interface ProactiveFeedbackServiceDependencies {
  characters: CharacterRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
  proactiveTriggers: ProactiveTriggerRepository;
  proactiveFeedback: ProactiveFeedbackRepository;
  ids: IdGenerator;
  clock: Clock;
}

export class ProactiveFeedbackService {
  private readonly deps: ProactiveFeedbackServiceDependencies;

  constructor(deps: ProactiveFeedbackServiceDependencies) {
    this.deps = deps;
  }

  async listTriggers(
    ownerId: string,
    characterId: string,
    limit: number,
  ): Promise<ProactiveTriggerDto[]> {
    await this.requireCharacter(ownerId, characterId);
    const triggers = await this.deps.proactiveTriggers.listByCharacter(ownerId, characterId, limit);
    return triggers.map(toProactiveTriggerDto);
  }

  async submitFeedback(
    ownerId: string,
    messageId: string,
    input: ProactiveFeedbackInput,
  ): Promise<ProactiveFeedbackDto> {
    const message = await this.deps.messages.findById(messageId);
    if (message === null) throw new ChatServiceError("message_not_found", "消息不存在");
    const conversation = await this.deps.conversations.findById(message.conversationId);
    if (conversation === null || conversation.ownerId !== ownerId)
      throw new ChatServiceError("message_not_found", "消息不存在");
    if (message.proactiveTriggerId == null)
      throw new ChatServiceError("not_proactive_message", "只能对主动消息提供反馈");
    const existing = await this.deps.proactiveFeedback.findByMessage(ownerId, messageId);
    if (existing !== null)
      throw new ChatServiceError("proactive_feedback_exists", "这条主动消息已经反馈过了");
    const feedback: ProactiveFeedback = {
      id: this.deps.ids.next(),
      userId: ownerId,
      characterId: conversation.characterId,
      messageId,
      triggerId: message.proactiveTriggerId,
      rating: input.rating,
      note: input.note ?? null,
      createdAt: this.deps.clock.now(),
    };
    return toProactiveFeedbackDto(await this.deps.proactiveFeedback.insert(feedback));
  }

  private async requireCharacter(ownerId: string, characterId: string): Promise<void> {
    const character = await this.deps.characters.findById(characterId);
    if (character === null || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
  }
}
