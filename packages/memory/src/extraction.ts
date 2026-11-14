import { memoryKindSchema, memorySensitivitySchema } from "@secho/contracts";
import type { LlmRequest } from "@secho/contracts";
import { z } from "zod";
import type {
  Clock,
  EmbeddingProvider,
  IdGenerator,
  LlmProviderResolver,
  Memory,
  MemoryDraft,
  Message,
  Repositories,
} from "@secho/core";
import { buildDedupeKey, isLikelyDuplicate } from "./dedupe.ts";

export const MEMORY_EXTRACTION_PROMPT_VERSION = "m2-v1";

const MIN_NEW_MESSAGES = 6;
const WINDOW_SIZE = 12;
const CONTEXT_SIZE = 2;
const MAX_EXTRACTED_MEMORIES = 8;
const MAX_EXISTING_FOR_PROMPT = 20;
const MAX_EXISTING_FOR_DEDUPE = 100;

const EXTRACTION_SYSTEM_PROMPT = `你是记忆抽取器。阅读用户与角色最近的对话，抽取值得长期记住的用户信息。

抽取规则：
- 只提取值得长期记住的内容：事实、稳定偏好、明确边界（必须遵守）、承诺或约定、重要事件。
- 忽略寒暄、一次性情绪、角色设定本身、没有信息量的对话。
- 用户明确说“不要记住”“别记”的内容绝不输出。
- 每条内容用简洁中文陈述，不超过 80 字，以“用户”为主语。
- importance 取 1-10 的整数；confidence 取 0-1；sensitivity 取 normal、sensitive、secret 之一。
- 最多输出 8 条；没有可提取内容时输出 {"memories":[]}。
- 只输出 JSON，不要输出 Markdown 代码块或任何解释。

输出格式：
{"memories":[{"kind":"fact|preference|boundary|episode|summary|promise|relationship_event","content":"...","importance":5,"confidence":0.8,"sensitivity":"normal"}]}`;

const extractedMemorySchema = z.object({
  kind: memoryKindSchema,
  content: z.string().trim().min(1),
  importance: z.number(),
  confidence: z.number(),
  sensitivity: memorySensitivitySchema,
});

const extractionPayloadSchema = z.object({ memories: z.array(z.unknown()) });

type ExtractedMemory = z.infer<typeof extractedMemorySchema>;

const SENDER_LABELS: Record<Message["senderType"], string> = {
  user: "用户",
  character: "角色",
  system: "系统",
};

export interface MemoryExtractionInput {
  conversationId: string;
  userId: string;
  characterId: string;
}

export type MemoryExtractionStatus = "extracted" | "skipped";

export interface MemoryExtractionResult {
  status: MemoryExtractionStatus;
  messageCount: number;
  inserted: number;
  duplicates: number;
}

export interface MemoryExtractionDependencies {
  repositories: Pick<Repositories, "memory" | "conversations" | "messages">;
  llmResolver: LlmProviderResolver;
  embeddingProvider?: EmbeddingProvider | null;
  ids: IdGenerator;
  clock: Clock;
  extractorVersion?: string;
}

interface AcceptedMemory {
  memory: ExtractedMemory;
  dedupeKey: string;
}

function parseExtractedMemories(text: string): ExtractedMemory[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("记忆抽取返回内容中不存在 JSON");
  let payload: unknown;
  try {
    payload = JSON.parse(text.slice(start, end + 1)) as unknown;
  } catch {
    throw new Error("记忆抽取返回的 JSON 无法解析");
  }
  const parsed = extractionPayloadSchema.safeParse(payload);
  if (!parsed.success) throw new Error("记忆抽取返回的 JSON 缺少 memories 数组");
  const memories: ExtractedMemory[] = [];
  for (const item of parsed.data.memories) {
    const candidate = extractedMemorySchema.safeParse(item);
    if (candidate.success) memories.push(candidate.data);
  }
  return memories.slice(0, MAX_EXTRACTED_MEMORIES);
}

function formatTranscript(messages: Message[]): string {
  return messages
    .map((message) => `${SENDER_LABELS[message.senderType]}：${message.content}`)
    .join("\n");
}

function buildExtractionRequest(input: {
  context: Message[];
  window: Message[];
  existing: Memory[];
}): LlmRequest {
  const sections: string[] = [];
  if (input.context.length > 0)
    sections.push(`前文上下文（仅供理解，不抽取）：\n${formatTranscript(input.context)}`);
  sections.push(`待抽取窗口：\n${formatTranscript(input.window)}`);
  if (input.existing.length > 0)
    sections.push(
      `已有记忆（避免重复）：\n${input.existing
        .slice(0, MAX_EXISTING_FOR_PROMPT)
        .map((memory) => `- ${memory.content}`)
        .join("\n")}`,
    );
  sections.push(`窗口消息 ID：${input.window.map((message) => message.id).join(", ")}`);
  return {
    system: EXTRACTION_SYSTEM_PROMPT,
    messages: [{ role: "user", content: sections.join("\n\n") }],
  };
}

function normalizeExtractedImportance(value: number): number {
  return Math.min(10, Math.max(1, Math.round(value)));
}

function normalizeExtractedConfidence(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export class MemoryExtractionService {
  private readonly deps: MemoryExtractionDependencies;

  constructor(deps: MemoryExtractionDependencies) {
    this.deps = deps;
  }

  async extract(input: MemoryExtractionInput): Promise<MemoryExtractionResult> {
    const { repositories } = this.deps;
    const conversation = await repositories.conversations.findById(input.conversationId);
    if (
      !conversation ||
      conversation.ownerId !== input.userId ||
      conversation.characterId !== input.characterId
    )
      throw new Error(`记忆抽取会话不匹配：${input.conversationId}`);
    const path = await repositories.messages.listPathTo(conversation.activeLeafMessageId);
    const cursorIndex =
      conversation.memoryCursorMessageId === null
        ? -1
        : path.findIndex((message) => message.id === conversation.memoryCursorMessageId);
    const newMessages = path.slice(cursorIndex + 1);
    if (newMessages.length < MIN_NEW_MESSAGES)
      return {
        status: "skipped",
        messageCount: newMessages.length,
        inserted: 0,
        duplicates: 0,
      };
    const window = newMessages.slice(-WINDOW_SIZE);
    const windowStart = newMessages.length - window.length;
    const context = newMessages.slice(Math.max(0, windowStart - CONTEXT_SIZE), windowStart);
    const existing = await repositories.memory.list({
      userId: input.userId,
      characterId: input.characterId,
      statuses: ["active"],
      limit: MAX_EXISTING_FOR_DEDUPE,
    });
    const runtime = await this.deps.llmResolver.resolve(input.userId);
    const result = await runtime.provider.generateText({
      ...buildExtractionRequest({ context, window, existing }),
      model: runtime.model,
    });
    const candidates = parseExtractedMemories(result.text);
    const accepted: AcceptedMemory[] = [];
    let duplicates = 0;
    for (const candidate of candidates) {
      const dedupeKey = buildDedupeKey(candidate.content);
      if (dedupeKey.length === 0) continue;
      if (accepted.some((item) => item.dedupeKey === dedupeKey)) {
        duplicates += 1;
        continue;
      }
      const stored = await repositories.memory.findByDedupeKey(
        input.userId,
        input.characterId,
        dedupeKey,
      );
      if (stored) {
        duplicates += 1;
        continue;
      }
      const knownContents = [
        ...existing.map((memory) => memory.content),
        ...accepted.map((item) => item.memory.content),
      ];
      if (knownContents.some((content) => isLikelyDuplicate(content, candidate.content))) {
        duplicates += 1;
        continue;
      }
      accepted.push({ memory: candidate, dedupeKey });
    }
    const now = this.deps.clock.now();
    const embeddings = await this.embed(accepted);
    for (const [index, item] of accepted.entries())
      await repositories.memory.insert(
        this.toDraft(input, conversation.id, window, item, embeddings[index] ?? null, now),
      );
    const lastMessage = window.at(-1);
    if (!lastMessage) throw new Error("记忆抽取窗口为空");
    await repositories.conversations.setMemoryCursor(input.conversationId, lastMessage.id);
    return {
      status: "extracted",
      messageCount: newMessages.length,
      inserted: accepted.length,
      duplicates,
    };
  }

  private async embed(accepted: AcceptedMemory[]): Promise<Array<number[] | null>> {
    const provider = this.deps.embeddingProvider ?? null;
    if (provider === null || accepted.length === 0) return accepted.map(() => null);
    const vectors = await provider.embed(accepted.map((item) => item.memory.content));
    if (vectors.length !== accepted.length) throw new Error("Embedding 返回数量与待插入记忆不一致");
    return vectors;
  }

  private toDraft(
    input: MemoryExtractionInput,
    conversationId: string,
    window: Message[],
    item: AcceptedMemory,
    embedding: number[] | null,
    now: Date,
  ): MemoryDraft {
    return {
      id: this.deps.ids.next(),
      userId: input.userId,
      characterId: input.characterId,
      conversationId,
      scope: "character_user",
      kind: item.memory.kind,
      content: item.memory.content,
      importance: normalizeExtractedImportance(item.memory.importance),
      confidence: normalizeExtractedConfidence(item.memory.confidence),
      sensitivity: item.memory.sensitivity,
      sourceMessageIds: window.map((message) => message.id),
      extractorVersion: this.deps.extractorVersion ?? MEMORY_EXTRACTION_PROMPT_VERSION,
      dedupeKey: item.dedupeKey,
      embedding,
      createdAt: now,
      updatedAt: now,
    };
  }
}
