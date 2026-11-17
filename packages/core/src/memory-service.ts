import type { MemoryDto, MemoryListDto, UpdateMemoryInput } from "@secho/contracts";
import { toMemoryDto } from "./dto.ts";
import { ChatServiceError } from "./errors.ts";
import { buildMemoryDedupeKey } from "./memory-dedupe.ts";
import type {
  CharacterRepository,
  Clock,
  EmbeddingProvider,
  MemoryDerivationRepository,
  MemoryRepository,
  MemoryUpdatePatch,
  ProfileReviewRepository,
} from "./ports.ts";

export interface MemoryServiceDependencies {
  characters: CharacterRepository;
  memory: MemoryRepository;
  memoryDerivations: MemoryDerivationRepository;
  profileReviews: ProfileReviewRepository;
  clock: Clock;
  embeddingProvider?: EmbeddingProvider | null;
}

export class MemoryService {
  private readonly deps: MemoryServiceDependencies;

  constructor(deps: MemoryServiceDependencies) {
    this.deps = deps;
  }

  async list(ownerId: string, characterId: string): Promise<MemoryListDto> {
    await this.requireCharacter(ownerId, characterId);
    const memories = await this.deps.memory.list({
      userId: ownerId,
      characterId,
      statuses: ["active"],
      limit: 500,
    });
    return memories
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
      .map(toMemoryDto);
  }

  async update(ownerId: string, memoryId: string, input: UpdateMemoryInput): Promise<MemoryDto> {
    const memory = await this.deps.memory.findById(memoryId);
    if (!memory || memory.userId !== ownerId)
      throw new ChatServiceError("memory_not_found", "记忆不存在");
    const contentChanged = input.content !== undefined && input.content !== memory.content;
    const patch: MemoryUpdatePatch = {
      ...(input.importance === undefined ? {} : { importance: input.importance }),
      ...(input.status === undefined ? {} : { status: input.status }),
      ...(input.realm === undefined ? {} : { realm: input.realm }),
    };
    if (contentChanged && input.content !== undefined) {
      patch.content = input.content;
      patch.dedupeKey = buildMemoryDedupeKey(input.content);
      patch.embedding = await this.embedContent(input.content);
    }
    const now = this.deps.clock.now();
    const updated = await this.deps.memory.update(memoryId, patch, now);
    if (contentChanged || input.status === "deleted") await this.invalidateDerived(memoryId, now);
    return toMemoryDto(updated);
  }

  async remove(ownerId: string, memoryId: string): Promise<void> {
    const memory = await this.deps.memory.findById(memoryId);
    if (!memory || memory.userId !== ownerId)
      throw new ChatServiceError("memory_not_found", "记忆不存在");
    const now = this.deps.clock.now();
    await this.deps.memory.update(memoryId, { status: "deleted" }, now);
    await this.invalidateDerived(memoryId, now);
  }

  private async invalidateDerived(sourceMemoryId: string, at: Date): Promise<void> {
    const derivedIds = await this.deps.memoryDerivations.listDescendantDerivedIds(sourceMemoryId);
    for (const derivedId of derivedIds) {
      const derived = await this.deps.memory.findById(derivedId);
      if (derived?.status !== "active") continue;
      await this.deps.memory.update(derivedId, { status: "superseded" }, at);
    }
    await this.deps.profileReviews.markInvalidatedByMemoryIds([sourceMemoryId, ...derivedIds], at);
  }

  private async embedContent(content: string): Promise<number[] | null> {
    const provider = this.deps.embeddingProvider ?? null;
    if (provider === null) return null;
    const vectors = await provider.embed([content]);
    return vectors[0] ?? null;
  }

  private async requireCharacter(ownerId: string, characterId: string): Promise<void> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
  }
}
