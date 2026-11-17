import { curatedAttributes } from "@secho/attributes";
import {
  memoryKindSchema,
  memoryRealmForMode,
  memorySensitivitySchema,
  traitSignalKindSchema,
} from "@secho/contracts";
import type { LlmRequest, MemoryRealm } from "@secho/contracts";
import { z } from "zod";
import type {
  Clock,
  EmbeddingProvider,
  IdGenerator,
  LlmProviderResolver,
  Memory,
  MemoryDraft,
  MemoryExtractionRun,
  MemoryExtractionRunPayload,
  Message,
  PersonaEvolutionService,
  RelationshipService,
  RelationshipSignals,
  Repositories,
  TraitSignal,
} from "@secho/core";
import { formatConversationTranscript } from "./consolidation.ts";
import { buildMemoryDedupeKey } from "@secho/core";
import { isLikelyDuplicate } from "./dedupe.ts";

export const MEMORY_EXTRACTION_PROMPT_VERSION = "m2-v2";

const MIN_NEW_MESSAGES = 6;
const WINDOW_SIZE = 12;
const CONTEXT_SIZE = 2;
const MAX_BATCHES_PER_RUN = 5;
const MAX_EXTRACTED_MEMORIES = 8;
const MAX_TRAIT_SIGNALS = 4;
const MAX_EXISTING_FOR_PROMPT = 20;
const MAX_EXISTING_FOR_DEDUPE = 100;
const RELATIONSHIP_METRIC_BOUND = 5;

const CANDIDATE_ATTRIBUTES_PROMPT = curatedAttributes
  .map((attribute) => `${attribute.id}（${attribute.names.zh}）`)
  .join("、");

const CANDIDATE_ATTRIBUTE_IDS: ReadonlySet<string> = new Set(
  curatedAttributes.map((attribute) => attribute.id),
);

const EXTRACTION_SYSTEM_PROMPT = `你是记忆与关系信号抽取器。阅读用户与角色最近的对话，抽取值得长期记住的用户信息，同时判断本窗口内关系的变化与人格证据。

记忆抽取规则：
- 只提取值得长期记住的内容：事实、稳定偏好、明确边界（必须遵守）、承诺或约定、重要事件。
- 忽略寒暄、一次性情绪、角色设定本身、没有信息量的对话。
- 用户明确说“不要记住”“别记”的内容绝不输出。
- 每条内容用简洁中文陈述，不超过 80 字，以“用户”为主语。
- importance 取 1-10 的整数；confidence 取 0-1；sensitivity 取 normal、sensitive、secret 之一。
- 最多输出 8 条；没有可提取内容时输出空数组。

关系信号规则：
- 关系信号只反映本窗口内关系的变化，不输出关系的绝对水平。
- familiarity、trust、affection、tension 每项均为 -5 到 5 的整数，正值表示增强、负值表示减弱；没有变化的维度填 0 或省略。
- 普通寒暄不产生关系变化；只有出现明确的升温、信任加深、好感表达、冲突或紧张时才给出信号。

人格证据规则：
- 人格证据只在用户明确表达偏好、纠正、夸奖、负反馈，或线索清晰可强推断时输出，最多 4 条；没有明确证据时输出空数组。
- attributeId 必须从下方候选属性中选择，禁止编造；direction 只能为 1（增强）或 -1（减弱）；strength 为 1-15 的整数；confidence 取 0-1；kind 取 explicit_preference、correction、praise、inference、negative_feedback 之一；note 用简洁中文说明证据。

候选属性（attributeId（中文名））：
${CANDIDATE_ATTRIBUTES_PROMPT}

只输出 JSON，不要输出 Markdown 代码块或任何解释。

输出格式：
{"memories":[{"kind":"fact|preference|boundary|episode|summary|promise|relationship_event","content":"...","importance":5,"confidence":0.8,"sensitivity":"normal"}],"relationshipSignals":{"familiarity":0,"trust":0,"affection":0,"tension":0},"traitSignals":[{"attributeId":"tsundere","direction":1,"strength":5,"kind":"explicit_preference","confidence":0.8,"note":"用户表示喜欢嘴硬心软的互动"}]}`;

const extractedMemorySchema = z.object({
  kind: memoryKindSchema,
  content: z.string().trim().min(1),
  importance: z.number(),
  confidence: z.number(),
  sensitivity: memorySensitivitySchema,
});

const extractedTraitSignalSchema = z.object({
  attributeId: z.string().trim().min(1),
  direction: z.union([z.literal(1), z.literal(-1)]),
  strength: z.number().int().min(1).max(15),
  kind: traitSignalKindSchema,
  confidence: z.number().min(0).max(1),
  note: z.string().trim().min(1),
});

const extractionPayloadSchema = z.object({
  memories: z.array(z.unknown()),
  relationshipSignals: z.unknown().optional(),
  traitSignals: z.unknown().optional(),
});

const RELATIONSHIP_METRICS = ["familiarity", "trust", "affection", "tension"] as const;

const relationshipMetricSchema = z.number();

function mergeRelationshipSignals(total: RelationshipSignals, next: RelationshipSignals): void {
  for (const metric of RELATIONSHIP_METRICS) {
    const value = next[metric];
    if (value === undefined) continue;
    total[metric] = (total[metric] ?? 0) + value;
  }
}

type ExtractedMemory = z.infer<typeof extractedMemorySchema>;

interface ExtractionPayload {
  memories: ExtractedMemory[];
  relationshipSignals: RelationshipSignals;
  traitSignals: TraitSignal[];
}

export interface MemoryExtractionInput {
  conversationId: string;
  userId: string;
  characterId: string;
}

export type MemoryExtractionStatus = "extracted" | "skipped" | "pending";

export interface MemoryExtractionResult {
  status: MemoryExtractionStatus;
  runIds: string[];
  messageCount: number;
  inserted: number;
  duplicates: number;
  relationshipSignals: RelationshipSignals;
  traitSignals: TraitSignal[];
}

export interface MemoryExtractionDependencies {
  repositories: Pick<Repositories, "memory" | "conversations" | "messages" | "extractionRuns">;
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

function normalizeRelationshipMetric(value: number): number {
  return Math.max(
    -RELATIONSHIP_METRIC_BOUND,
    Math.min(RELATIONSHIP_METRIC_BOUND, Math.round(value)),
  );
}

function parseRelationshipSignals(value: unknown): RelationshipSignals {
  if (typeof value !== "object" || value === null) return {};
  const record = value as Record<string, unknown>;
  const signals: RelationshipSignals = {};
  for (const metric of RELATIONSHIP_METRICS) {
    const parsed = relationshipMetricSchema.safeParse(record[metric]);
    if (parsed.success) signals[metric] = normalizeRelationshipMetric(parsed.data);
  }
  return signals;
}

function parseTraitSignals(value: unknown): TraitSignal[] {
  if (!Array.isArray(value)) return [];
  const signals: TraitSignal[] = [];
  for (const item of value) {
    if (signals.length >= MAX_TRAIT_SIGNALS) break;
    const parsed = extractedTraitSignalSchema.safeParse(item);
    if (!parsed.success || !CANDIDATE_ATTRIBUTE_IDS.has(parsed.data.attributeId)) continue;
    signals.push(parsed.data);
  }
  return signals;
}

function parseExtractionPayload(text: string): ExtractionPayload {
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
  return {
    memories: memories.slice(0, MAX_EXTRACTED_MEMORIES),
    relationshipSignals: parseRelationshipSignals(parsed.data.relationshipSignals),
    traitSignals: parseTraitSignals(parsed.data.traitSignals),
  };
}

function buildExtractionRequest(input: {
  context: Message[];
  window: Message[];
  existing: Memory[];
}): LlmRequest {
  const sections: string[] = [];
  if (input.context.length > 0)
    sections.push(
      `前文上下文（仅供理解，不抽取）：\n${formatConversationTranscript(input.context)}`,
    );
  sections.push(`待抽取窗口：\n${formatConversationTranscript(input.window)}`);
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
    let nextIndex = cursorIndex + 1;
    const pending = await repositories.extractionRuns.findPendingByConversation(
      input.conversationId,
    );
    if (pending.length > 0) {
      return {
        status: "pending",
        runIds: pending.map((run) => run.id),
        messageCount: 0,
        inserted: 0,
        duplicates: 0,
        relationshipSignals: {},
        traitSignals: [],
      };
    }
    const result: MemoryExtractionResult = {
      status: "skipped",
      runIds: [],
      messageCount: path.length - nextIndex,
      inserted: 0,
      duplicates: 0,
      relationshipSignals: {},
      traitSignals: [],
    };
    let batches = 0;
    while (batches < MAX_BATCHES_PER_RUN && path.length - nextIndex >= MIN_NEW_MESSAGES) {
      const window = path.slice(nextIndex, nextIndex + WINDOW_SIZE);
      const context = path.slice(Math.max(0, nextIndex - CONTEXT_SIZE), nextIndex);
      const realm = memoryRealmForMode(conversation.mode);
      const existing = await repositories.memory.list({
        userId: input.userId,
        characterId: input.characterId,
        realms: [realm, "shared"],
        statuses: ["active"],
        limit: MAX_EXISTING_FOR_DEDUPE,
      });
      const runtime = await this.deps.llmResolver.resolve(input.userId, input.conversationId);
      const generation = await runtime.provider.generateText({
        ...buildExtractionRequest({ context, window, existing }),
        model: runtime.model,
      });
      const payload = parseExtractionPayload(generation.text);
      const accepted: AcceptedMemory[] = [];
      let duplicates = 0;
      for (const candidate of payload.memories) {
        const dedupeKey = buildMemoryDedupeKey(candidate.content);
        if (dedupeKey.length === 0) continue;
        if (accepted.some((item) => item.dedupeKey === dedupeKey)) {
          duplicates += 1;
          continue;
        }
        const stored = await repositories.memory.findByDedupeKey(
          input.userId,
          input.characterId,
          realm,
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
      const memoryIds: string[] = [];
      for (const [index, item] of accepted.entries()) {
        const stored = await repositories.memory.insert(
          this.toDraft(input, conversation.id, realm, window, item, embeddings[index] ?? null, now),
        );
        memoryIds.push(stored.id);
      }
      const firstMessage = window[0];
      const lastMessage = window.at(-1);
      if (!firstMessage || !lastMessage) throw new Error("记忆抽取窗口为空");
      const runPayload: MemoryExtractionRunPayload = {
        memoryIds,
        sourceMessageIds: window.map((message) => message.id),
        relationshipSignals: payload.relationshipSignals,
        traitSignals: payload.traitSignals,
        messageCount: window.length,
      };
      const run: MemoryExtractionRun = {
        id: this.deps.ids.next(),
        conversationId: conversation.id,
        userId: input.userId,
        characterId: input.characterId,
        windowStartMessageId: firstMessage.id,
        windowEndMessageId: lastMessage.id,
        payload: runPayload,
        status: "pending",
        attempts: 0,
        createdAt: now,
        appliedAt: null,
      };
      await repositories.extractionRuns.insert(run);
      result.runIds.push(run.id);
      nextIndex += window.length;
      batches += 1;
      result.status = "extracted";
      result.messageCount = nextIndex - cursorIndex - 1;
      result.inserted += accepted.length;
      result.duplicates += duplicates;
      mergeRelationshipSignals(result.relationshipSignals, payload.relationshipSignals);
      result.traitSignals.push(...payload.traitSignals);
    }
    return result;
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
    realm: MemoryRealm,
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
      realm,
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

export interface ApplyExtractionRunInput {
  repositories: Pick<
    Repositories,
    "extractionRuns" | "conversations" | "characters" | "relationships" | "traits"
  >;
  run: MemoryExtractionRun;
  relationship: RelationshipService;
  personaEvolution: PersonaEvolutionService;
  clock: Clock;
}

export async function applyExtractionRun(
  input: ApplyExtractionRunInput,
): Promise<{ applied: boolean }> {
  if (input.run.status === "applied") return { applied: false };
  const { payload } = input.run;
  if (Object.values(payload.relationshipSignals).some((value) => value !== 0))
    await input.relationship.applySignals(
      input.run.userId,
      input.run.characterId,
      payload.relationshipSignals,
    );
  const conversation = await input.repositories.conversations.findById(input.run.conversationId);
  if (payload.traitSignals.length > 0 && conversation?.mode !== "work")
    await input.personaEvolution.applySignals(
      input.run.userId,
      input.run.characterId,
      payload.traitSignals,
      payload.sourceMessageIds,
    );
  await input.repositories.extractionRuns.markApplied(input.run.id, input.clock.now());
  await input.repositories.conversations.setMemoryCursor(
    input.run.conversationId,
    input.run.windowEndMessageId,
  );
  return { applied: true };
}
