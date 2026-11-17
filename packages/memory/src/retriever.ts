import type {
  Clock,
  EmbeddingProvider,
  Memory,
  MemoryRepository,
  MemoryRetrievalInput,
  MemoryRetriever,
} from "@secho/core";
import { mmrSelect, scoreMemory } from "./scoring.ts";

const DEFAULT_MAX_RESULTS = 6;
const DEFAULT_MIN_SCORE = 0.05;
const MAX_BOUNDARY_MEMORIES = 3;
const CANDIDATE_LIMIT = 200;

export interface MemoryRetrieverDependencies {
  repository: MemoryRepository;
  embeddingProvider?: EmbeddingProvider | null;
  clock: Clock;
  maxResults?: number;
  minScore?: number;
}

async function embedQuery(provider: EmbeddingProvider, query: string): Promise<number[]> {
  const vectors = await provider.embed([query]);
  const vector = vectors[0];
  if (!vector) throw new Error("Embedding 未返回查询向量");
  return vector;
}

export function createMemoryRetriever(deps: MemoryRetrieverDependencies): MemoryRetriever {
  const defaultMaxResults = deps.maxResults ?? DEFAULT_MAX_RESULTS;
  const minScore = deps.minScore ?? DEFAULT_MIN_SCORE;
  const embeddingProvider = deps.embeddingProvider ?? null;
  return {
    async retrieve(input: MemoryRetrievalInput): Promise<Memory[]> {
      const memories = await deps.repository.list({
        userId: input.userId,
        characterId: input.characterId,
        realms: [input.realm, "shared"],
        statuses: ["active"],
        visibleInConversationId: input.conversationId,
        limit: CANDIDATE_LIMIT,
      });
      const eligible = memories.filter((memory) => memory.sensitivity !== "secret");
      if (eligible.length === 0) return [];
      const maxResults = input.limit ?? defaultMaxResults;
      const now = deps.clock.now();
      const queryEmbedding =
        embeddingProvider === null ? null : await embedQuery(embeddingProvider, input.query);
      const scored = eligible.map((memory) => {
        const score = scoreMemory({
          content: memory.content,
          importance: memory.importance,
          updatedAt: memory.updatedAt,
          now,
          query: input.query,
          queryEmbedding,
          memoryEmbedding: memory.embedding,
        });
        return { memory, score: score.score };
      });
      const boundaries = scored
        .filter((item) => item.memory.kind === "boundary")
        .sort((left, right) => right.memory.importance - left.memory.importance)
        .slice(0, Math.min(MAX_BOUNDARY_MEMORIES, maxResults));
      const boundaryIds = new Set(boundaries.map((item) => item.memory.id));
      const ranked = scored
        .filter((item) => !boundaryIds.has(item.memory.id) && item.score >= minScore)
        .sort((left, right) => right.score - left.score);
      const diverse = mmrSelect(
        ranked.map((item) => ({
          memory: item.memory,
          score: item.score,
          embedding: item.memory.embedding,
          content: item.memory.content,
        })),
        Math.max(0, maxResults - boundaries.length),
      );
      const selected = [
        ...boundaries.map((item) => item.memory),
        ...diverse.map((item) => item.memory),
      ];
      if (selected.length > 0)
        await deps.repository
          .touchAccessed(
            selected.map((memory) => memory.id),
            now,
          )
          .catch(() => undefined);
      return selected;
    },
  };
}
