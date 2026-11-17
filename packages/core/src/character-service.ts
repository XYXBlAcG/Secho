import type {
  AttributeWeights,
  CharacterAddressDto,
  CharacterCardExportFile,
  CharacterCardExportFormat,
  CharacterCore,
  CharacterDto,
  CharacterProfile,
  CharacterVersionDto,
  CreateCharacterInput,
  SaveCharacterAddressInput,
  UpdateCharacterVersionInput,
} from "@secho/contracts";
import { exportCharacterCard } from "./character-card.ts";
import type { ParsedCharacterCard, ParsedLoreEntry } from "./character-card.ts";
import { toCharacterDto, toCharacterVersionDto } from "./dto.ts";
import { ChatServiceError } from "./errors.ts";
import type { CharacterPreset } from "./entities.ts";
import type {
  CharacterRepository,
  Clock,
  IdGenerator,
  LoreEntryRepository,
  UserCharacterAddressRepository,
} from "./ports.ts";

export interface CharacterServiceDependencies {
  characters: CharacterRepository;
  lore: LoreEntryRepository;
  addresses: UserCharacterAddressRepository;
  ids: IdGenerator;
  clock: Clock;
}

export class CharacterService {
  private readonly deps: CharacterServiceDependencies;

  constructor(deps: CharacterServiceDependencies) {
    this.deps = deps;
  }

  private async createRecord(
    ownerId: string,
    input: {
      name: string;
      nickname: string | null;
      core: CharacterCore;
      profile: CharacterProfile | null;
      attributeWeights: AttributeWeights;
      sourceCard: Record<string, unknown>;
      loreEntries: ParsedLoreEntry[];
      personaFrozen: boolean;
    },
  ): Promise<CharacterDto> {
    const record = await this.deps.characters.createWithVersion({
      id: this.deps.ids.next(),
      ownerId,
      name: input.name,
      nickname: input.nickname,
      versionId: this.deps.ids.next(),
      core: input.core,
      profile: input.profile,
      attributeWeights: input.attributeWeights,
      sourceCard: input.sourceCard,
      loreEntries: input.loreEntries.map((entry) => ({ ...entry, id: this.deps.ids.next() })),
      personaFrozen: input.personaFrozen,
      createdAt: this.deps.clock.now(),
    });
    return toCharacterDto(record);
  }

  async create(ownerId: string, input: CreateCharacterInput): Promise<CharacterDto> {
    return this.createRecord(ownerId, {
      name: input.name,
      nickname: input.nickname ?? null,
      core: input.core,
      profile: input.profile ?? null,
      attributeWeights: input.attributeWeights ?? {},
      sourceCard: {},
      loreEntries: [],
      personaFrozen: false,
    });
  }

  async createFromPreset(ownerId: string, preset: CharacterPreset): Promise<CharacterDto> {
    const character = await this.createRecord(ownerId, {
      name: preset.name,
      nickname: preset.nickname,
      core: preset.core,
      profile: preset.profile ?? null,
      attributeWeights: preset.attributeWeights,
      sourceCard: { preset: preset.id },
      loreEntries: [],
      personaFrozen: preset.personaFrozenByDefault,
    });
    if (preset.defaultAddress !== null)
      await this.deps.addresses.upsert({
        userId: ownerId,
        characterId: character.id,
        address: preset.defaultAddress,
        updatedAt: this.deps.clock.now(),
      });
    return character;
  }

  async setPersonaFrozen(
    ownerId: string,
    characterId: string,
    frozen: boolean,
  ): Promise<CharacterDto> {
    const updated = await this.deps.characters.setPersonaFrozen(ownerId, characterId, frozen);
    if (!updated) throw new ChatServiceError("character_not_found", "角色不存在");
    return toCharacterDto(updated);
  }

  async createVersion(
    ownerId: string,
    characterId: string,
    input: UpdateCharacterVersionInput,
  ): Promise<CharacterDto> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const sourceVersion = character.currentVersion;
    const sourceLore = await this.deps.lore.listByCharacterVersion(sourceVersion.id);
    const record = await this.deps.characters.addVersion({
      characterId,
      versionId: this.deps.ids.next(),
      core: input.core,
      profile: input.profile === undefined ? sourceVersion.profile : structuredClone(input.profile),
      attributeWeights: input.attributeWeights,
      sourceCard: structuredClone(sourceVersion.sourceCard),
      loreEntries: structuredClone(sourceLore).map((entry) => ({
        ...entry,
        id: this.deps.ids.next(),
      })),
      createdBy: ownerId,
      createdAt: this.deps.clock.now(),
    });
    return toCharacterDto(record);
  }

  async activateVersion(
    ownerId: string,
    characterId: string,
    versionId: string,
  ): Promise<CharacterDto> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const version = await this.deps.characters.findVersion(versionId);
    if (!version || version.characterId !== characterId)
      throw new ChatServiceError("version_not_found", "角色版本不存在");
    const record = await this.deps.characters.activateVersion(characterId, versionId);
    return toCharacterDto(record);
  }

  async delete(ownerId: string, characterId: string): Promise<void> {
    if (!(await this.deps.characters.deleteOwned(ownerId, characterId)))
      throw new ChatServiceError("character_not_found", "角色不存在");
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

  async listVersions(ownerId: string, characterId: string): Promise<CharacterVersionDto[]> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const versions = await this.deps.characters.listVersions(characterId);
    return versions.map(toCharacterVersionDto);
  }

  async importCard(ownerId: string, card: ParsedCharacterCard): Promise<CharacterDto> {
    return this.createRecord(ownerId, {
      name: card.name,
      nickname: card.nickname,
      core: card.core,
      profile: card.profile,
      attributeWeights: {},
      sourceCard: card.sourceCard,
      loreEntries: card.loreEntries,
      personaFrozen: false,
    });
  }

  async exportCard(
    ownerId: string,
    characterId: string,
    format: CharacterCardExportFormat,
  ): Promise<CharacterCardExportFile> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const version = await this.deps.characters.findVersion(character.currentVersionId);
    if (!version || version.characterId !== characterId)
      throw new ChatServiceError("version_not_found", "角色版本不存在");
    return exportCharacterCard({ character, version, format });
  }

  async getAddress(ownerId: string, characterId: string): Promise<CharacterAddressDto> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const record = await this.deps.addresses.findByUserAndCharacter(ownerId, characterId);
    return { address: record?.address ?? null };
  }

  async setAddress(
    ownerId: string,
    characterId: string,
    input: SaveCharacterAddressInput,
  ): Promise<CharacterAddressDto> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const address = input.address?.trim() ?? "";
    if (address.length === 0) {
      await this.deps.addresses.delete(ownerId, characterId);
      return { address: null };
    }
    const record = await this.deps.addresses.upsert({
      userId: ownerId,
      characterId,
      address,
      updatedAt: this.deps.clock.now(),
    });
    return { address: record.address };
  }
}
