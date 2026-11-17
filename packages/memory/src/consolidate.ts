import { memoryRealmForMode } from "@secho/contracts";
import type { LlmRequest } from "@secho/contracts";
import type {
  Clock,
  ConversationRepository,
  IdGenerator,
  LlmProviderResolver,
  Memory,
  MemoryDerivationRepository,
  MemoryRepository,
  MessageRepository,
} from "@secho/core";
import {
  CONSOLIDATION_EXTRACTOR_VERSION,
  cleanLlmText,
  formatConversationTranscript,
} from "./consolidation.ts";
import { buildMemoryDerivations, deriveSensitivity } from "./derivation.ts";

const MIN_CONVERSATION_MESSAGES = 30;
const MIN_MESSAGES_SINCE_SUMMARY = 20;
const SUMMARY_WINDOW_SIZE = 40;
const SUMMARY_MAX_CHARS = 200;
const SUMMARY_IMPORTANCE = 6;
const SUMMARY_CONFIDENCE = 0.8;
const MEMORY_SCAN_LIMIT = 500;

const SUMMARY_SYSTEM_PROMPT = `你是对话摘要器。阅读用户与角色最近的对话，生成一份滚动摘要。
要求：
- 只输出摘要正文，不要标题、列表符号、Markdown 或解释。
- 不超过 200 字。
- 保留关键事实、情绪走向与未完成话题。
- 不评价、不演绎、不虚构。`;

export interface ConversationSummaryInput {
  conversationId: string;
  userId: string;
  characterId: string;
}

export type ConversationSummaryResult =
  { status: "summarized"; summaryId: string; messageCount: number } | { status: "skipped" };

export interface ConversationSummaryDependencies {
  conversations: Pick<ConversationRepository, "findById">;
  messages: Pick<MessageRepository, "listPathTo">;
  memory: Pick<MemoryRepository, "insert" | "list" | "update">;
  memoryDerivations: Pick<MemoryDerivationRepository, "insertMany">;
  llmResolver: LlmProviderResolver;
  ids: IdGenerator;
  clock: Clock;
}

export class ConversationSummaryService {
  private readonly deps: ConversationSummaryDependencies;

  constructor(deps: ConversationSummaryDependencies) {
    this.deps = deps;
  }

  async autoSummarize(input: ConversationSummaryInput): Promise<ConversationSummaryResult> {
    const conversation = await this.deps.conversations.findById(input.conversationId);
    if (
      !conversation ||
      conversation.ownerId !== input.userId ||
      conversation.characterId !== input.characterId
    )
      throw new Error(`摘要会话不匹配：${input.conversationId}`);
    const path = await this.deps.messages.listPathTo(conversation.activeLeafMessageId);
    if (path.length < MIN_CONVERSATION_MESSAGES) return { status: "skipped" };
    const previousSummaries = await this.listConversationSummaries(input);
    const previous = previousSummaries[0];
    if (previous) {
      const summarizedIds = new Set(previous.sourceMessageIds);
      let summarizedIndex = -1;
      for (let index = 0; index < path.length; index += 1) {
        const message = path[index];
        if (message && summarizedIds.has(message.id)) summarizedIndex = index;
      }
      if (path.length - summarizedIndex - 1 < MIN_MESSAGES_SINCE_SUMMARY)
        return { status: "skipped" };
    }
    const window = path.slice(-SUMMARY_WINDOW_SIZE);
    const windowMessageIds = new Set(window.map((message) => message.id));
    const memories = await this.deps.memory.list({
      userId: input.userId,
      characterId: input.characterId,
      statuses: ["active"],
      limit: MEMORY_SCAN_LIMIT,
    });
    const sources = memories.filter((memory) =>
      memory.sourceMessageIds.some((messageId) => windowMessageIds.has(messageId)),
    );
    if (previous && !sources.some((memory) => memory.id === previous.id)) sources.push(previous);
    const runtime = await this.deps.llmResolver.resolve(input.userId);
    const request: LlmRequest = {
      model: runtime.model,
      system: SUMMARY_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `最近 ${window.length} 条对话：\n${formatConversationTranscript(window)}`,
        },
      ],
      temperature: 0.2,
      maxOutputTokens: 400,
    };
    const result = await runtime.provider.generateText(request);
    const content = cleanLlmText(result.text, SUMMARY_MAX_CHARS);
    const now = this.deps.clock.now();
    for (const summary of previousSummaries)
      await this.deps.memory.update(summary.id, { status: "superseded" }, now);
    const summary = await this.deps.memory.insert({
      id: this.deps.ids.next(),
      userId: input.userId,
      characterId: input.characterId,
      conversationId: conversation.id,
      realm: memoryRealmForMode(conversation.mode),
      scope: "conversation",
      kind: "summary",
      content,
      importance: SUMMARY_IMPORTANCE,
      confidence: SUMMARY_CONFIDENCE,
      sensitivity: deriveSensitivity(sources),
      sourceMessageIds: window.map((message) => message.id),
      extractorVersion: CONSOLIDATION_EXTRACTOR_VERSION,
      dedupeKey: `summary:${conversation.id}:${now.getTime()}`,
      embedding: null,
      createdAt: now,
      updatedAt: now,
    });
    await this.deps.memoryDerivations.insertMany(
      buildMemoryDerivations(summary.id, sources, "conversation_summary", now),
    );
    return { status: "summarized", summaryId: summary.id, messageCount: window.length };
  }

  private async listConversationSummaries(input: ConversationSummaryInput): Promise<Memory[]> {
    const summaries = await this.deps.memory.list({
      userId: input.userId,
      characterId: input.characterId,
      statuses: ["active"],
      kinds: ["summary"],
      limit: MEMORY_SCAN_LIMIT,
    });
    return summaries
      .filter(
        (memory) =>
          memory.scope === "conversation" && memory.conversationId === input.conversationId,
      )
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
  }
}
