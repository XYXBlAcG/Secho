import type {
  ChatChannel,
  ChatStreamEvent,
  ChatStreamUsage,
  LlmMessage,
  LlmRequest,
  LlmUsage,
} from "@secho/contracts";
import { LlmError, PromptBudgetError, estimateTokens } from "@secho/contracts";
import { toMessageDto } from "./dto.ts";
import type {
  CharacterRecord,
  Conversation,
  Message,
  PromptSnapshot,
  UsageEvent,
} from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import {
  applyRelationshipInteraction,
  createDefaultRelationship,
  relationshipFit,
} from "./relationship-state.ts";
import type { CompiledPrompt, ServiceDependencies } from "./ports.ts";

export type { ChatChannel } from "@secho/contracts";

const TURN_LOCK_TTL_MS = 120_000;

interface GenerateReplyInput {
  ownerId: string;
  conversation: Conversation;
  character: CharacterRecord;
  history: Message[];
  currentMessage: Message;
  channel: ChatChannel;
  signal: AbortSignal | undefined;
}

export class ChatService {
  private readonly deps: ServiceDependencies;

  constructor(deps: ServiceDependencies) {
    this.deps = deps;
  }

  async *send(input: {
    ownerId: string;
    conversationId: string;
    content: string;
    channel?: ChatChannel;
    signal?: AbortSignal;
  }): AsyncIterable<ChatStreamEvent> {
    const { conversation, character } = await this.requireConversation(
      input.ownerId,
      input.conversationId,
    );
    const channel = input.channel ?? "web";
    const lockToken = await this.acquireTurn(conversation.id, channel);
    try {
      const history = await this.deps.repositories.messages.listPathTo(
        conversation.activeLeafMessageId,
      );
      const userMessage: Message = {
        id: this.deps.ids.next(),
        conversationId: conversation.id,
        parentId: conversation.activeLeafMessageId,
        senderType: "user",
        senderId: input.ownerId,
        content: input.content,
        promptSnapshotId: null,
        createdAt: this.deps.clock.now(),
      };
      await this.deps.unitOfWork.run(async (repositories) => {
        await repositories.messages.insert(userMessage);
        await repositories.conversations.setActiveLeaf(conversation.id, userMessage.id);
      });
      yield* this.generateReply({
        ownerId: input.ownerId,
        conversation,
        character,
        history,
        currentMessage: userMessage,
        channel,
        signal: input.signal,
      });
    } finally {
      await this.deps.turnLock.release(conversation.id, lockToken);
    }
  }

  async *regenerate(input: {
    ownerId: string;
    conversationId: string;
    messageId: string;
    channel?: ChatChannel;
    signal?: AbortSignal;
  }): AsyncIterable<ChatStreamEvent> {
    const { conversation, character } = await this.requireConversation(
      input.ownerId,
      input.conversationId,
    );
    if (conversation.activeLeafMessageId !== input.messageId)
      throw new ChatServiceError("regenerate_target_invalid", "只能重新生成当前分支的最新一条回复");
    const target = await this.deps.repositories.messages.findById(input.messageId);
    if (!target || target.conversationId !== conversation.id || target.senderType !== "character")
      throw new ChatServiceError("regenerate_target_invalid", "目标消息不可重新生成");
    if (!target.parentId)
      throw new ChatServiceError("regenerate_target_invalid", "目标消息缺少用户输入");
    const userMessage = await this.deps.repositories.messages.findById(target.parentId);
    if (!userMessage || userMessage.senderType !== "user")
      throw new ChatServiceError("regenerate_target_invalid", "目标消息缺少用户输入");
    const history = await this.deps.repositories.messages.listPathTo(userMessage.parentId);
    const channel = input.channel ?? "web";
    const lockToken = await this.acquireTurn(conversation.id, channel);
    try {
      yield* this.generateReply({
        ownerId: input.ownerId,
        conversation,
        character,
        history,
        currentMessage: userMessage,
        channel,
        signal: input.signal,
      });
    } finally {
      await this.deps.turnLock.release(conversation.id, lockToken);
    }
  }

  private async acquireTurn(conversationId: string, channel: ChatChannel): Promise<string> {
    const token = await this.deps.turnLock.acquire({
      conversationId,
      holder: channel,
      now: this.deps.clock.now(),
      ttlMs: TURN_LOCK_TTL_MS,
    });
    if (token === null) throw new ChatServiceError("conversation_busy", "对方正在回复，请稍候");
    return token;
  }

  private async requireConversation(
    ownerId: string,
    conversationId: string,
  ): Promise<{ conversation: Conversation; character: CharacterRecord }> {
    const conversation = await this.deps.repositories.conversations.findById(conversationId);
    if (!conversation || conversation.ownerId !== ownerId)
      throw new ChatServiceError("conversation_not_found", "会话不存在");
    const character = await this.deps.repositories.characters.findById(conversation.characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("conversation_not_found", "角色不存在");
    const boundVersion = await this.deps.repositories.characters.findVersion(
      conversation.characterVersionId,
    );
    if (!boundVersion || boundVersion.characterId !== conversation.characterId)
      throw new ChatServiceError("conversation_not_found", "会话绑定的角色版本不存在");
    return { conversation, character: { ...character, currentVersion: boundVersion } };
  }

  private async *generateReply(input: GenerateReplyInput): AsyncIterable<ChatStreamEvent> {
    const { conversation, character, history, currentMessage, channel, signal } = input;
    const model = this.deps.model;
    const runtime = await this.deps.llmResolver.resolve(input.ownerId, conversation.id);
    const loreEntries = await this.deps.repositories.lore.listByCharacterVersion(
      conversation.characterVersionId,
    );
    const address = await this.deps.repositories.addresses.findByUserAndCharacter(
      input.ownerId,
      conversation.characterId,
    );
    const relationship =
      (await this.deps.repositories.relationships.find(input.ownerId, conversation.characterId)) ??
      null;
    const attributeAdaptations = await this.deps.traitAdaptations.offsets(
      input.ownerId,
      conversation.characterId,
    );
    const memories = await this.deps.memoryRetriever.retrieve({
      userId: input.ownerId,
      characterId: conversation.characterId,
      conversationId: conversation.id,
      query: [currentMessage.content, ...history.slice(-4).map((message) => message.content)].join(
        "\n",
      ),
      relationshipFit: relationshipFit(relationship),
    });
    const inputTokens = estimateTokens(currentMessage.content);
    let compiled: CompiledPrompt;
    try {
      compiled = this.deps.composer.compose({
        character,
        attributeDefinitions: this.deps.attributeDefinitions,
        loreEntries,
        userAddress: address?.address ?? null,
        memories,
        relationship,
        attributeAdaptations,
        history,
        currentMessage,
        channel,
        model: model.model,
        contextWindow: model.contextWindow - inputTokens,
        reservedOutput: model.reservedOutput,
      });
    } catch (error) {
      if (error instanceof PromptBudgetError) {
        yield {
          type: "error",
          code: "context_budget_exceeded",
          message: "上下文预算不足，无法生成回复",
        };
        return;
      }
      throw error;
    }
    const snapshot: PromptSnapshot = {
      id: this.deps.ids.next(),
      conversationId: conversation.id,
      messageId: null,
      model: runtime.model,
      templateVersion: compiled.templateVersion,
      plan: compiled.plan,
      attributePlan: compiled.attributePlan,
      memoryIds: memories.map((memory) => memory.id),
      tokenCounts: {
        prompt: compiled.plan.totalTokens + inputTokens,
        contextWindow: model.contextWindow,
        reservedOutput: model.reservedOutput,
      },
      hash: compiled.plan.hash,
      createdAt: this.deps.clock.now(),
    };
    await this.deps.repositories.snapshots.insert(snapshot);
    const assistantMessageId = this.deps.ids.next();
    yield { type: "message.start", messageId: assistantMessageId, snapshotId: snapshot.id };
    const messages: LlmMessage[] = [{ role: "user", content: currentMessage.content }];
    const request: LlmRequest = {
      model: runtime.model,
      system: compiled.system,
      messages,
      temperature: model.temperature,
      maxOutputTokens: model.maxOutputTokens,
      ...(signal ? { signal } : {}),
    };
    let text = "";
    let usage: LlmUsage | undefined;
    try {
      if (runtime.provider.streamText) {
        const stream = await runtime.provider.streamText(request);
        for await (const delta of stream.textStream) {
          if (signal?.aborted) return;
          text += delta;
          yield { type: "message.delta", text: delta };
        }
        usage = await stream.usage;
      } else {
        const result = await runtime.provider.generateText(request);
        text = result.text;
        usage = result.usage;
        yield { type: "message.delta", text: result.text };
      }
    } catch (error) {
      if (signal?.aborted) return;
      if (error instanceof LlmError) {
        yield { type: "error", code: "llm_failed", message: "生成回复失败，请重试" };
        return;
      }
      throw error;
    }
    if (signal?.aborted) return;
    const content = text.trim();
    if (content.length === 0) {
      yield { type: "error", code: "llm_failed", message: "模型返回了空回复" };
      return;
    }
    const usageEvent: ChatStreamUsage = {
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      latencyMs: usage?.latencyMs ?? 0,
    };
    const createdAt = this.deps.clock.now();
    const assistantMessage: Message = {
      id: assistantMessageId,
      conversationId: conversation.id,
      parentId: currentMessage.id,
      senderType: "character",
      senderId: conversation.characterId,
      content,
      promptSnapshotId: snapshot.id,
      createdAt,
    };
    const usageRecord: UsageEvent = {
      id: this.deps.ids.next(),
      userId: input.ownerId,
      conversationId: conversation.id,
      kind: "chat",
      model: runtime.model,
      inputTokens: usageEvent.inputTokens,
      outputTokens: usageEvent.outputTokens,
      latencyMs: usageEvent.latencyMs,
      createdAt,
    };
    await this.deps.unitOfWork.run(async (repositories) => {
      await repositories.messages.insert(assistantMessage);
      await repositories.conversations.setActiveLeaf(conversation.id, assistantMessage.id);
      await repositories.usage.insert(usageRecord);
      const currentRelationship =
        (await repositories.relationships.find(input.ownerId, conversation.characterId)) ??
        createDefaultRelationship(input.ownerId, conversation.characterId, createdAt);
      await repositories.relationships.upsert(
        applyRelationshipInteraction(currentRelationship, createdAt),
      );
      await repositories.outbox.insert({
        id: this.deps.ids.next(),
        type: "memory.extract.requested",
        payload: {
          conversationId: conversation.id,
          userId: input.ownerId,
          characterId: conversation.characterId,
        },
        createdAt,
      });
    });
    yield {
      type: "message.done",
      message: toMessageDto(assistantMessage),
      usage: usageEvent,
    };
  }
}
