import type { CharacterDto, CreateCharacterInput } from "@chatbot/contracts";
import { toCharacterDto } from "./dto.ts";
import { ChatServiceError } from "./errors.ts";
import type { CharacterRepository, Clock, IdGenerator } from "./ports.ts";

export interface CharacterServiceDependencies {
  characters: CharacterRepository;
  ids: IdGenerator;
  clock: Clock;
}

export class CharacterService {
  private readonly deps: CharacterServiceDependencies;

  constructor(deps: CharacterServiceDependencies) {
    this.deps = deps;
  }

  async create(ownerId: string, input: CreateCharacterInput): Promise<CharacterDto> {
    const record = await this.deps.characters.createWithVersion({
      id: this.deps.ids.next(),
      ownerId,
      name: input.name,
      nickname: input.nickname ?? null,
      versionId: this.deps.ids.next(),
      core: input.core,
      createdAt: this.deps.clock.now(),
    });
    return toCharacterDto(record);
  }

  async list(ownerId: string): Promise<CharacterDto[]> {
    const records = await this.deps.characters.listByOwner(ownerId);
    return records.map(toCharacterDto);
  }

  async get(ownerId: string, characterId: string): Promise<CharacterDto> {
    const record = await this.deps.characters.findById(characterId);
    if (!record || record.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    return toCharacterDto(record);
  }
}
