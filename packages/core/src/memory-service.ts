import type { MemoryDto, MemoryListDto, UpdateMemoryInput } from "@secho/contracts";
import { toMemoryDto } from "./dto.ts";
import { ChatServiceError } from "./errors.ts";
import type { CharacterRepository, Clock, MemoryRepository } from "./ports.ts";

export interface MemoryServiceDependencies {
  characters: CharacterRepository;
  memory: MemoryRepository;
  clock: Clock;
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
    const status = input.status === undefined ? undefined : input.status;
    const updated = await this.deps.memory.update(
      memoryId,
      {
        ...(input.content === undefined ? {} : { content: input.content }),
        ...(input.importance === undefined ? {} : { importance: input.importance }),
        ...(status === undefined ? {} : { status }),
      },
      this.deps.clock.now(),
    );
    return toMemoryDto(updated);
  }

  async remove(ownerId: string, memoryId: string): Promise<void> {
    const memory = await this.deps.memory.findById(memoryId);
    if (!memory || memory.userId !== ownerId)
      throw new ChatServiceError("memory_not_found", "记忆不存在");
    await this.deps.memory.update(memoryId, { status: "deleted" }, this.deps.clock.now());
  }

  private async requireCharacter(ownerId: string, characterId: string): Promise<void> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
  }
}
