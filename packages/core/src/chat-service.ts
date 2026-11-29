import type {
  ChatChannel,
  ChatStreamEvent,
  ChatStreamUsage,
  GeneratedImageDto,
  LlmRequest,
  LlmUsage,
} from "@secho/contracts";
import {
  chatModeForConversation,
  extractDialoguePolicy,
  extractStickerIntents,
  memoryRealmForMode,
  parseRoleReply,
  publicReplyText,
  LlmError,
  PromptBudgetError,
  estimateTokens,
  planChatDelivery,
} from "@secho/contracts";
import { ChatGenerationService } from "./chat-generation.ts";
import { buildModelContext, estimateImageContextTokens } from "./model-context.ts";
import { DialoguePolicyPlanner } from "./dialogue-policy-planner.ts";
import type { DialoguePolicy, GenerationTrace, WebSource } from "@secho/contracts";
import { toMessageDto } from "./dto.ts";
import type {
  ChatTurn,
  CharacterRecord,
  Conversation,
  Message,
  PromptSnapshot,
} from "./entities.ts";
import { groundRoleState, inheritedRoleState } from "./role-state.ts";
import { ChatTurnCoordinator, type AcceptChatInput } from "./chat-turn-coordinator.ts";
import { buildTelegramReplyMessages } from "./telegram-delivery.ts";
import { ChatServiceError } from "./errors.ts";
import {
  applyRelationshipInteraction,
  createDefaultRelationship,
  relationshipFit,
} from "./relationship-state.ts";
import type { CompiledPrompt, ServiceDependencies } from "./ports.ts";

export type { ChatChannel } from "@secho/contracts";

interface GenerateReplyInput {
  ownerId: string;
  conversation: Conversation;
  character: CharacterRecord;
  history: Message[];
  currentMessage: Message;
  channel: ChatChannel;
  signal: AbortSignal | undefined;
  claim?: ChatTurn;
}

export class ChatService {
  private readonly deps: ServiceDependencies;
  private readonly turns: ChatTurnCoordinator;

  constructor(deps: ServiceDependencies) {
    this.deps = deps;
    this.turns = new ChatTurnCoordinator(deps);
  }

  async *send(input: {
    ownerId: string;
    conversationId: string;
    content: string;
    imageIds?: string[];
    channel?: ChatChannel;
    signal?: AbortSignal;
  }): AsyncIterable<ChatStreamEvent> {
    await this.accept({ ...input, inputKey: this.deps.ids.next() });
    yield* this.processTurn(input.conversationId, true, input.signal);
  }

  accept(input: AcceptChatInput) {
    return this.turns.accept(input);
  }
  cancelPending(ownerId: string, conversationId: string, telegramChatId: string) {
    return this.turns.cancelPending(ownerId, conversationId, telegramChatId);
  }
  retry(ownerId: string, conversationId: string) {
    return this.turns.retry(ownerId, conversationId);
  }
  status(ownerId: string, conversationId: string) {
    return this.turns.status(ownerId, conversationId);
  }

  async processPending(): Promise<number> {
    const pending = await this.deps.repositories.chatTurns.listDue(this.deps.clock.now(), 8);
    const results = await Promise.allSettled(
      pending.map(async (turn) => {
        for await (const event of this.processTurn(turn.conversationId)) {
          if (event.type === "error") continue;
        }
      }),
    );
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length)
      throw new AggregateError(
        failures.map((result): unknown => result.reason),
        "对话回合处理失败",
      );
    return pending.length;
  }

  private async *processTurn(
    conversationId: string,
    force = false,
    signal?: AbortSignal,
    claimed?: ChatTurn,
  ): AsyncIterable<ChatStreamEvent> {
    const claim = claimed ?? (await this.turns.claim(conversationId, force));
    if (!claim) return;
    let failure: string | null = null;
    const controller = new AbortController();
    const generationSignal = signal
      ? AbortSignal.any([signal, controller.signal])
      : controller.signal;
    const check: { current: Promise<void> | null } = { current: null };
    const monitor = setInterval(() => {
      if (check.current) return;
      check.current = this.turns
        .refresh(claim)
        .then((valid) => {
          if (!valid) controller.abort();
        })
        .catch(() => controller.abort())
        .finally(() => {
          check.current = null;
        });
    }, 500);
    try {
      const current = await this.deps.repositories.conversations.findById(conversationId);
      if (!current) return;
      const { conversation, character } = await this.requireConversation(
        current.ownerId,
        conversationId,
      );
      const path = await this.deps.repositories.messages.listPathTo(claim.leafMessageId);
      let currentMessage = path.at(-1);
      let history = path.slice(0, -1);
      if (!currentMessage) return;
      if (currentMessage.senderType === "character") {
        currentMessage = history.at(-1);
        history = history.slice(0, -1);
      }
      if (!currentMessage || currentMessage.senderType !== "user") return;
      for await (const event of this.generateReply({
        ownerId: conversation.ownerId,
        conversation,
        character,
        history,
        currentMessage,
        channel: claim.channel,
        signal: generationSignal,
        claim,
      })) {
        if (event.type === "error") failure = event.message;
        yield event;
      }
    } catch (error) {
      failure = "生成失败，请重试";
      throw error;
    } finally {
      clearInterval(monitor);
      if (check.current) await check.current;
      await this.turns.release(claim, failure);
    }
  }

  async *regenerate(input: {
    ownerId: string;
    conversationId: string;
    messageId: string;
    channel?: ChatChannel;
    signal?: AbortSignal;
  }): AsyncIterable<ChatStreamEvent> {
    const claim = await this.turns.claimRegenerate(
      input.ownerId,
      input.conversationId,
      input.messageId,
      input.channel ?? "web",
    );
    yield* this.processTurn(input.conversationId, true, input.signal, claim);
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
      realm: memoryRealmForMode(conversation.mode),
      query: [currentMessage.content, ...history.slice(-4).map((message) => message.content)].join(
        "\n",
      ),
      relationshipFit: relationshipFit(relationship),
    });
    let dialoguePolicy: DialoguePolicy | null = null;
    let policyTrace: GenerationTrace | null = null;
    let policyUsage: LlmUsage | null = null;
    if (this.deps.dialoguePolicyMode === "planned") {
      try {
        const planned = await new DialoguePolicyPlanner({
          llmResolver: this.deps.llmResolver,
          clock: this.deps.clock,
        }).plan({
          ownerId: input.ownerId,
          conversationId: conversation.id,
          character,
          mode: chatModeForConversation(conversation.mode),
          relationship,
          history,
          currentMessages: [currentMessage],
          ...(signal === undefined ? {} : { signal }),
        });
        dialoguePolicy = planned.policy;
        policyTrace = planned.trace;
        policyUsage = planned.usage;
      } catch (error) {
        if (error instanceof LlmError) {
          yield { type: "error", code: "llm_failed", message: "策略规划失败，请重试" };
          return;
        }
        throw error;
      }
    }
    const inputTokens =
      estimateTokens(currentMessage.content) +
      estimateImageContextTokens([...history, currentMessage]);
    let compiled: CompiledPrompt;
    try {
      compiled = this.deps.composer.compose({
        character,
        currentTime: this.deps.clock.now(),
        attributeDefinitions: this.deps.attributeDefinitions,
        loreEntries,
        userAddress: address?.address ?? null,
        memories,
        relationship,
        attributeAdaptations,
        roleState: inheritedRoleState([...history, currentMessage]),
        history,
        currentMessage,
        channel,
        mode: chatModeForConversation(conversation.mode),
        dialoguePolicyMode: this.deps.dialoguePolicyMode,
        ...(dialoguePolicy === null ? {} : { dialoguePolicy }),
        model: runtime.model,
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
      ...(dialoguePolicy === null ? {} : { policy: dialoguePolicy }),
      ...(policyTrace === null ? {} : { trace: [policyTrace] }),
      memoryIds: memories.map((memory) => memory.id),
      tokenCounts: {
        prompt: compiled.plan.totalTokens + inputTokens,
        contextWindow: model.contextWindow,
        reservedOutput: model.reservedOutput,
      },
      hash: compiled.plan.hash,
      createdAt: this.deps.clock.now(),
    };
    const valid = await this.deps.unitOfWork.run(async (r) => {
      const active = await r.conversations.lock(conversation.id);
      const turn = await r.chatTurns.find(conversation.id);
      if (
        !active ||
        active.activeLeafMessageId !==
          (input.claim?.leafMessageId ?? conversation.activeLeafMessageId) ||
        (input.claim && turn?.revision !== input.claim.revision)
      )
        return false;
      await r.snapshots.insert(snapshot);
      if (policyUsage !== null)
        await r.usage.insert({
          id: this.deps.ids.next(),
          userId: input.ownerId,
          conversationId: conversation.id,
          kind: "chat",
          model: runtime.model,
          inputTokens: policyUsage.inputTokens,
          outputTokens: policyUsage.outputTokens,
          latencyMs: policyUsage.latencyMs,
          estimated: policyUsage.estimated ?? false,
          createdAt: this.deps.clock.now(),
        });
      return true;
    });
    if (!valid) return;
    const assistantMessageId = this.deps.ids.next();
    let deltas: string[] = [];
    const messages = await buildModelContext(
      compiled.contextMessages,
      this.deps.repositories.attachments,
      input.ownerId,
    );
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
    let generationError: unknown;
    let sources: WebSource[] = [];
    let media: GeneratedImageDto[] = [];
    const trace: GenerationTrace[] = policyTrace === null ? [] : [policyTrace];
    try {
      const result = await new ChatGenerationService(this.deps.chatTools).generate({
        ownerId: input.ownerId,
        runtime,
        request,
        toolContext: {
          conversationId: conversation.id,
          characterId: conversation.characterId,
        },
        contextWindow: model.contextWindow,
        onTrace: async (item) => {
          trace.push(item);
          await this.deps.unitOfWork.run(async (r) => {
            if (!(await r.conversations.lock(conversation.id))) return;
            await r.snapshots.setTrace(snapshot.id, trace);
            if (item.kind === "model")
              await r.usage.insert({
                id: this.deps.ids.next(),
                userId: input.ownerId,
                conversationId: conversation.id,
                kind: "chat",
                model: runtime.model,
                inputTokens: item.inputTokens,
                outputTokens: item.outputTokens,
                latencyMs: item.latencyMs,
                estimated: item.estimated,
                createdAt: this.deps.clock.now(),
              });
          });
        },
      });
      text = result.text;
      deltas = result.deltas;
      usage = result.usage;
      sources = result.sources;
      media = result.media;
    } catch (error) {
      generationError = error;
    }
    const usageEvent: ChatStreamUsage = {
      inputTokens: (usage?.inputTokens ?? 0) + (policyUsage?.inputTokens ?? 0),
      outputTokens: (usage?.outputTokens ?? 0) + (policyUsage?.outputTokens ?? 0),
      latencyMs: (usage?.latencyMs ?? 0) + (policyUsage?.latencyMs ?? 0),
    };
    if (signal?.aborted) return;
    if (generationError) {
      if (generationError instanceof LlmError) {
        yield { type: "error", code: "llm_failed", message: "生成回复失败，请重试" };
        return;
      }
      if (generationError instanceof Error) throw generationError;
      throw new Error("模型调用失败", { cause: generationError });
    }
    let inlinePolicy: DialoguePolicy | null = null;
    if (this.deps.dialoguePolicyMode === "inline") {
      const extracted = extractDialoguePolicy(text);
      text = extracted.text;
      inlinePolicy = extracted.policy;
    }
    let parsed: ReturnType<typeof parseRoleReply>;
    try {
      parsed = parseRoleReply(text);
    } catch {
      yield { type: "error", code: "llm_failed", message: "角色回复格式无效，请重试" };
      return;
    }
    const rawReply = parsed.text;
    const content = publicReplyText(rawReply);
    if (content.length === 0 && !parsed.wait) {
      yield { type: "error", code: "llm_failed", message: "模型返回了空回复" };
      return;
    }
    const createdAt = this.deps.clock.now();
    const stickerIntents = extractStickerIntents(rawReply).slice(0, 2);
    const assistantMessage: Message = {
      id: assistantMessageId,
      conversationId: conversation.id,
      parentId: currentMessage.id,
      senderType: "character",
      senderId: conversation.characterId,
      content,
      ...(sources.length ? { sources } : {}),
      ...(media.length ? { media } : {}),
      ...(stickerIntents.length ? { stickerIntents } : {}),
      roleState: groundRoleState(parsed.state ?? inheritedRoleState([...history, currentMessage]), [
        ...history,
        currentMessage,
      ]),
      promptSnapshotId: snapshot.id,
      createdAt,
    };
    const delivery = planChatDelivery(rawReply, character.currentVersion.profile?.speech, channel);
    const committed = await this.deps.unitOfWork.run(async (repositories) => {
      const active = await repositories.conversations.lock(conversation.id);
      if (!active) return false;
      const turn = await repositories.chatTurns.find(conversation.id);
      if (
        active.activeLeafMessageId !==
          (input.claim?.leafMessageId ?? conversation.activeLeafMessageId) ||
        (input.claim &&
          (turn?.revision !== input.claim.revision ||
            turn.leaseUntil?.getTime() !== input.claim.leaseUntil?.getTime()))
      )
        return false;
      if (parsed.wait) {
        await repositories.messages.setRoleState(currentMessage.id, assistantMessage.roleState!);
        return false;
      }
      if (inlinePolicy !== null) await repositories.snapshots.setPolicy(snapshot.id, inlinePolicy);
      await repositories.messages.insert(assistantMessage);
      if (media.length)
        await repositories.messages.linkMedia(
          assistantMessage.id,
          media.map((image) => image.id),
        );
      await repositories.conversations.setActiveLeaf(conversation.id, assistantMessage.id);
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
      if (input.claim?.telegramChatId) {
        const outbound = buildTelegramReplyMessages(delivery, {
          chatId: input.claim.telegramChatId,
          now: createdAt,
          ids: this.deps.ids,
          conversationId: conversation.id,
        });
        for (const message of outbound) await repositories.telegramGateway.enqueueOutbound(message);
        if (sources.length) {
          const at = new Date(
            Math.max(
              createdAt.getTime(),
              ...outbound.map((message) => message.nextAttemptAt.getTime()),
            ) + 300,
          );
          await repositories.telegramGateway.enqueueOutbound({
            id: this.deps.ids.next(),
            conversationId: conversation.id,
            chatId: input.claim.telegramChatId,
            kind: "text",
            text: sources
              .slice(0, 3)
              .map((source) => `${source.title}\n${source.url}`)
              .join("\n"),
            stickerFileId: null,
            replyToMessageId: null,
            status: "pending",
            attempts: 0,
            nextAttemptAt: at,
            lastError: null,
            createdAt: at,
            sentAt: null,
          });
        }
        let stickerAt = Math.max(
          createdAt.getTime(),
          ...outbound.map((message) => message.nextAttemptAt.getTime()),
        );
        for (const intent of stickerIntents) {
          stickerAt += 400;
          await repositories.telegramGateway.enqueueOutbound({
            id: this.deps.ids.next(),
            conversationId: conversation.id,
            chatId: input.claim.telegramChatId,
            kind: "sticker",
            text: intent,
            stickerFileId: null,
            replyToMessageId: null,
            status: "pending",
            attempts: 0,
            nextAttemptAt: new Date(stickerAt),
            lastError: null,
            createdAt: new Date(stickerAt),
            sentAt: null,
          });
        }
      }
      return true;
    });
    if (!committed) return;
    yield { type: "message.start", messageId: assistantMessageId, snapshotId: snapshot.id };
    if (parsed.state || parsed.wait) yield { type: "message.delta", text: content };
    else for (const delta of deltas) yield { type: "message.delta", text: delta };
    yield {
      type: "message.done",
      message: toMessageDto(assistantMessage),
      usage: usageEvent,
      delivery,
    };
  }
}
