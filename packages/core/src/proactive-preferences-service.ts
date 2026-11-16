import type { ProactivePreferencesDto, UpdateProactivePreferencesInput } from "@secho/contracts";
import { toProactivePreferencesDto } from "./dto.ts";
import type { ProactivePreferences } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import type { CharacterRepository, Clock, ProactivePreferencesRepository } from "./ports.ts";

export interface ProactivePreferencesServiceDependencies {
  characters: CharacterRepository;
  proactivePreferences: ProactivePreferencesRepository;
  clock: Clock;
}

export function createDefaultProactivePreferences(
  userId: string,
  characterId: string,
  now: Date,
): ProactivePreferences {
  return {
    userId,
    characterId,
    enabled: true,
    frequency: "normal",
    quietStart: "23:00",
    quietEnd: "08:00",
    timezone: "UTC",
    pausedUntil: null,
    createdAt: now,
    updatedAt: now,
  };
}

export class ProactivePreferencesService {
  private readonly deps: ProactivePreferencesServiceDependencies;

  constructor(deps: ProactivePreferencesServiceDependencies) {
    this.deps = deps;
  }

  async get(ownerId: string, characterId: string): Promise<ProactivePreferencesDto> {
    await this.requireCharacter(ownerId, characterId);
    return toProactivePreferencesDto(await this.load(ownerId, characterId));
  }

  async update(
    ownerId: string,
    characterId: string,
    input: UpdateProactivePreferencesInput,
  ): Promise<ProactivePreferencesDto> {
    await this.requireCharacter(ownerId, characterId);
    const current = await this.load(ownerId, characterId);
    const pausedUntil =
      input.pausedUntil === undefined
        ? current.pausedUntil
        : input.pausedUntil === null
          ? null
          : new Date(input.pausedUntil);
    const next: ProactivePreferences = {
      ...current,
      enabled: input.enabled ?? current.enabled,
      frequency: input.frequency ?? current.frequency,
      quietStart: input.quietStart ?? current.quietStart,
      quietEnd: input.quietEnd ?? current.quietEnd,
      timezone: input.timezone ?? current.timezone,
      pausedUntil,
      updatedAt: this.deps.clock.now(),
    };
    return toProactivePreferencesDto(await this.deps.proactivePreferences.upsert(next));
  }

  async togglePause(
    ownerId: string,
    characterId: string,
    until: Date | null,
  ): Promise<ProactivePreferencesDto> {
    await this.requireCharacter(ownerId, characterId);
    const current = await this.load(ownerId, characterId);
    const next = { ...current, pausedUntil: until, updatedAt: this.deps.clock.now() };
    return toProactivePreferencesDto(await this.deps.proactivePreferences.upsert(next));
  }

  private async load(ownerId: string, characterId: string): Promise<ProactivePreferences> {
    return (
      (await this.deps.proactivePreferences.find(ownerId, characterId)) ??
      createDefaultProactivePreferences(ownerId, characterId, this.deps.clock.now())
    );
  }

  private async requireCharacter(ownerId: string, characterId: string): Promise<void> {
    const character = await this.deps.characters.findById(characterId);
    if (character === null || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
  }
}
