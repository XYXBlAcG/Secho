import type { LlmRequest, MemoryKind } from "@secho/contracts";
import type {
  CharacterRepository,
  Clock,
  IdGenerator,
  LlmProviderResolver,
  MemoryDerivationRepository,
  MemoryRepository,
} from "@secho/core";
import {
  CONSOLIDATION_EXTRACTOR_VERSION,
  cleanLlmText,
  formatMemoryLines,
} from "./consolidation.ts";
import { buildMemoryDerivations, deriveSensitivity } from "./derivation.ts";

const REFLECTION_KINDS: readonly MemoryKind[] = [
  "fact",
  "preference",
  "boundary",
  "episode",
  "promise",
];
const REFLECTION_MEMORY_LIMIT = 20;
const REFLECTION_MAX_CHARS = 120;
const REFLECTION_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MEMORY_SCAN_LIMIT = 500;

export interface ReflectionInput {
  userId: string;
  characterId: string;
}

export type ReflectionResult = { status: "reflected"; summaryId: string } | { status: "skipped" };

export interface DailyReflectionDependencies {
  characters: Pick<CharacterRepository, "findById">;
  memory: Pick<MemoryRepository, "findByDedupeKey" | "insert" | "list" | "update">;
  memoryDerivations: Pick<MemoryDerivationRepository, "insertMany">;
  llmResolver: LlmProviderResolver;
  ids: IdGenerator;
  clock: Clock;
}

export class DailyReflectionService {
  private readonly deps: DailyReflectionDependencies;

  constructor(deps: DailyReflectionDependencies) {
    this.deps = deps;
  }

  async reflect(input: ReflectionInput): Promise<ReflectionResult> {
    const character = await this.deps.characters.findById(input.characterId);
    if (!character || character.ownerId !== input.userId)
      throw new Error(`反思角色不匹配：${input.characterId}`);
    const memories = await this.deps.memory.list({
      userId: input.userId,
      characterId: input.characterId,
      realms: ["companion", "shared"],
      statuses: ["active"],
      kinds: REFLECTION_KINDS,
      limit: MEMORY_SCAN_LIMIT,
    });
    const selected = [...memories]
      .sort((left, right) => right.importance - left.importance)
      .slice(0, REFLECTION_MEMORY_LIMIT);
    if (selected.length === 0) return { status: "skipped" };
    const now = this.deps.clock.now();
    const dedupeKey = `reflection:${input.userId}:${input.characterId}`;
    const previous = await this.deps.memory.findByDedupeKey(
      input.userId,
      input.characterId,
      "companion",
      dedupeKey,
    );
    if (previous && now.getTime() - previous.updatedAt.getTime() < REFLECTION_INTERVAL_MS)
      return { status: "skipped" };
    const runtime = await this.deps.llmResolver.resolve(input.userId);
    const request: LlmRequest = {
      model: runtime.model,
      system: `你是「${character.name}」，正在整理你对用户的记忆。
请从下面的记忆中提炼最近关于对方的三件事。
要求：
- 只输出正文，用中文陈述，不超过 120 字。
- 优先保留具体事实、偏好与边界，不评价、不推测、不虚构。
- 不要标题、列表符号、Markdown 或解释。`,
      messages: [
        {
          role: "user",
          content: `记忆（按重要性排序）：\n${formatMemoryLines(selected)}`,
        },
      ],
      temperature: 0.2,
      maxOutputTokens: 240,
    };
    const result = await runtime.provider.generateText(request);
    const content = cleanLlmText(result.text, REFLECTION_MAX_CHARS);
    if (previous) await this.deps.memory.update(previous.id, { status: "superseded" }, now);
    const reflection = await this.deps.memory.insert({
      id: this.deps.ids.next(),
      userId: input.userId,
      characterId: input.characterId,
      conversationId: null,
      realm: "companion",
      scope: "character_user",
      kind: "summary",
      content,
      importance: 6,
      confidence: 0.8,
      sensitivity: deriveSensitivity(selected),
      sourceMessageIds: [...new Set(selected.flatMap((memory) => memory.sourceMessageIds))],
      extractorVersion: CONSOLIDATION_EXTRACTOR_VERSION,
      dedupeKey,
      embedding: null,
      createdAt: now,
      updatedAt: now,
    });
    await this.deps.memoryDerivations.insertMany(
      buildMemoryDerivations(reflection.id, selected, "reflection", now),
    );
    return { status: "reflected", summaryId: reflection.id };
  }
}
