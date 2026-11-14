import type { RelationshipDto, UpdateRelationshipInput } from "@secho/contracts";
import type { RelationshipSignals, RelationshipState } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import type { CharacterRepository, Clock, RelationshipRepository } from "./ports.ts";
import {
  applyRelationshipInteraction,
  applyRelationshipSignals,
  createDefaultRelationship,
} from "./relationship-state.ts";

export interface RelationshipServiceDependencies {
  characters: CharacterRepository;
  relationships: RelationshipRepository;
  clock: Clock;
}

export function toRelationshipDto(state: RelationshipState): RelationshipDto {
  return {
    characterId: state.characterId,
    stage: state.stage,
    intent: state.intent,
    familiarity: state.familiarity,
    trust: state.trust,
    affection: state.affection,
    tension: state.tension,
    interactionCount: state.interactionCount,
    lastInteractionAt:
      state.lastInteractionAt === null ? null : state.lastInteractionAt.toISOString(),
    updatedAt: state.updatedAt.toISOString(),
  };
}

export class RelationshipService {
  private readonly deps: RelationshipServiceDependencies;

  constructor(deps: RelationshipServiceDependencies) {
    this.deps = deps;
  }

  async get(ownerId: string, characterId: string): Promise<RelationshipDto> {
    await this.requireCharacter(ownerId, characterId);
    const current = await this.deps.relationships.find(ownerId, characterId);
    if (current !== null) return toRelationshipDto(current);
    const created = createDefaultRelationship(ownerId, characterId, this.deps.clock.now());
    return toRelationshipDto(await this.deps.relationships.upsert(created));
  }

  async setIntent(
    ownerId: string,
    characterId: string,
    input: UpdateRelationshipInput,
  ): Promise<RelationshipDto> {
    const current = await this.load(ownerId, characterId);
    const intent = input.intent ?? current.intent;
    const next =
      intent === current.intent
        ? current
        : { ...current, intent, updatedAt: this.deps.clock.now() };
    return toRelationshipDto(await this.deps.relationships.upsert(next));
  }

  async applySignals(
    ownerId: string,
    characterId: string,
    signals: RelationshipSignals,
  ): Promise<RelationshipDto> {
    const current = await this.load(ownerId, characterId);
    const next = applyRelationshipSignals(current, signals, this.deps.clock.now());
    return toRelationshipDto(await this.deps.relationships.upsert(next));
  }

  async recordInteraction(ownerId: string, characterId: string): Promise<RelationshipDto> {
    const current = await this.load(ownerId, characterId);
    const next = applyRelationshipInteraction(current, this.deps.clock.now());
    return toRelationshipDto(await this.deps.relationships.upsert(next));
  }

  private async load(ownerId: string, characterId: string): Promise<RelationshipState> {
    await this.requireCharacter(ownerId, characterId);
    return (
      (await this.deps.relationships.find(ownerId, characterId)) ??
      createDefaultRelationship(ownerId, characterId, this.deps.clock.now())
    );
  }

  private async requireCharacter(ownerId: string, characterId: string): Promise<void> {
    const character = await this.deps.characters.findById(characterId);
    if (character === null || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
  }
}
