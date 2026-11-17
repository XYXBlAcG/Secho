import { buildModelContext, estimateImageContextTokens } from "./model-context.ts";
import type { AttributeDefinition, LlmMessage } from "@secho/contracts";
import {
  estimateTokens,
  splitChatReply,
  planChatDelivery,
  type ChatDelivery,
} from "@secho/contracts";
import type { CharacterRecord, Conversation, Message, ProactiveTrigger } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import type {
  ChatModelConfig,
  Clock,
  IdGenerator,
  LlmProviderResolver,
  MemoryRetriever,
  PromptComposer,
  Repositories,
  TraitAdaptationProjector,
  UnitOfWork,
} from "./ports.ts";
import { relationshipFit } from "./relationship-state.ts";

export const PROACTIVE_PROMPT_CONTENT = "（此刻没有新的用户消息。）";
export const PROACTIVE_TEMPERATURE = 0.95;
export const PROACTIVE_MAX_OUTPUT_TOKENS = 200;

const PROACTIVE_CHANNEL = "web";
const PROACTIVE_MESSAGE_ID = "proactive-prompt";

export interface ProactiveMessageServiceDependencies {
  unitOfWork: UnitOfWork;
  repositories: Repositories;
  composer: PromptComposer;
  attributeDefinitions: AttributeDefinition[];
  llmResolver: LlmProviderResolver;
  memoryRetriever: MemoryRetriever;
  traitAdaptations: TraitAdaptationProjector;
  model: ChatModelConfig;
  clock: Clock;
  ids: IdGenerator;
}

export interface GenerateProactiveMessageInput {
  ownerId: string;
  characterId: string;
  conversationId: string;
  trigger: ProactiveTrigger;
}

export interface GeneratedProactiveMessage {
  delivery?: ChatDelivery[];
  messageId: string;
  text: string;
}

interface ProactiveConversationContext {
  conversation: Conversation;
  character: CharacterRecord;
}

export class ProactiveMessageService {
  private readonly deps: ProactiveMessageServiceDependencies;

  constructor(deps: ProactiveMessageServiceDependencies) {
    this.deps = deps;
  }

  async generate(input: GenerateProactiveMessageInput): Promise<GeneratedProactiveMessage> {
    const { conversation, character } = await this.requireConversation(
      input.ownerId,
      input.characterId,
      input.conversationId,
    );
    const history = await this.deps.repositories.messages.listPathTo(
      conversation.activeLeafMessageId,
    );
    const runtime = await this.deps.llmResolver.resolve(input.ownerId, conversation.id);
    const loreEntries = await this.deps.repositories.lore.listByCharacterVersion(
      conversation.characterVersionId,
    );
    const address = await this.deps.repositories.addresses.findByUserAndCharacter(
      input.ownerId,
      conversation.characterId,
    );
    const relationship = await this.deps.repositories.relationships.find(
      input.ownerId,
      conversation.characterId,
    );
    const attributeAdaptations = await this.deps.traitAdaptations.offsets(
      input.ownerId,
      conversation.characterId,
    );
    const memories = await this.deps.memoryRetriever.retrieve({
      userId: input.ownerId,
      characterId: conversation.characterId,
      conversationId: conversation.id,
      realm: "companion",
      query: this.buildMemoryQuery(history, input.trigger),
      relationshipFit: relationshipFit(relationship),
    });
    const syntheticMessage: Message = {
      id: PROACTIVE_MESSAGE_ID,
      conversationId: conversation.id,
      parentId: conversation.activeLeafMessageId,
      senderType: "user",
      senderId: input.ownerId,
      content: PROACTIVE_PROMPT_CONTENT,
      promptSnapshotId: null,
      createdAt: this.deps.clock.now(),
    };
    const compiled = this.deps.composer.compose({
      character,
      currentTime: this.deps.clock.now(),
      attributeDefinitions: this.deps.attributeDefinitions,
      loreEntries,
      userAddress: address?.address ?? null,
      memories,
      relationship,
      attributeAdaptations,
      history,
      currentMessage: syntheticMessage,
      channel: PROACTIVE_CHANNEL,
      mode: "companion",
      dialoguePolicyMode: "direct",
      model: runtime.model,
      contextWindow:
        this.deps.model.contextWindow -
        estimateTokens(PROACTIVE_PROMPT_CONTENT) -
        estimateImageContextTokens(history),
      reservedOutput: this.deps.model.reservedOutput,
    });
    const messages: LlmMessage[] = await buildModelContext(
      compiled.contextMessages,
      this.deps.repositories.attachments,
      input.ownerId,
    );
    const result = await runtime.provider.generateText({
      model: runtime.model,
      system: [compiled.system, this.buildProactiveInstruction(input.trigger)].join("\n\n"),
      messages,
      temperature: PROACTIVE_TEMPERATURE,
      maxOutputTokens: PROACTIVE_MAX_OUTPUT_TOKENS,
    });
    const text = splitChatReply(result.text, { allowMultiple: false })[0] ?? "";
    if (text.length === 0) throw new Error("模型返回了空的主动消息");
    const message: Message = {
      id: this.deps.ids.next(),
      conversationId: conversation.id,
      parentId: conversation.activeLeafMessageId,
      senderType: "character",
      senderId: conversation.characterId,
      content: text,
      promptSnapshotId: null,
      proactiveTriggerId: input.trigger.id,
      createdAt: this.deps.clock.now(),
    };
    await this.deps.unitOfWork.run(async (r) => {
      const active = await r.conversations.lock(conversation.id);
      const turn = await r.chatTurns.find(conversation.id);
      if (
        !active ||
        active.activeLeafMessageId !== conversation.activeLeafMessageId ||
        turn?.status === "pending" ||
        turn?.status === "generating"
      )
        throw new ChatServiceError("conversation_busy", "会话已有新消息");
      await r.messages.insert(message);
      await r.conversations.setActiveLeaf(conversation.id, message.id);
    });
    return {
      messageId: message.id,
      text,
      delivery: planChatDelivery(text, character.currentVersion.profile?.speech, "telegram"),
    };
  }

  private async requireConversation(
    ownerId: string,
    characterId: string,
    conversationId: string,
  ): Promise<ProactiveConversationContext> {
    const conversation = await this.deps.repositories.conversations.findById(conversationId);
    if (
      conversation === null ||
      conversation.ownerId !== ownerId ||
      conversation.characterId !== characterId
    )
      throw new ChatServiceError("conversation_not_found", "会话不存在");
    const character = await this.deps.repositories.characters.findById(characterId);
    if (character === null || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const boundVersion = await this.deps.repositories.characters.findVersion(
      conversation.characterVersionId,
    );
    if (boundVersion === null || boundVersion.characterId !== characterId)
      throw new ChatServiceError("conversation_not_found", "会话绑定的角色版本不存在");
    return { conversation, character: { ...character, currentVersion: boundVersion } };
  }

  private buildMemoryQuery(history: readonly Message[], trigger: ProactiveTrigger): string {
    const lastUserMessage = [...history].reverse().find((message) => message.senderType === "user");
    return [trigger.reason, lastUserMessage?.content ?? ""]
      .filter((part) => part.length > 0)
      .join("\n");
  }

  private buildProactiveInstruction(trigger: ProactiveTrigger): string {
    return `现在是角色主动发起对话的时机（内部原因：${trigger.reason}；不得提到系统、自动、记忆或提醒）。请像真人一样自然发一条短消息，参考最近的相处状态，不复述旧内容。`;
  }
}
