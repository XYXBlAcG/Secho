import type {
  AttributeDefinition,
  AttributeWeights,
  PersonaStateDto,
  RollbackPersonaInput,
  TraitTimelineEntryDto,
  TraitSignalKind,
} from "@secho/contracts";
import { uuidv7 } from "uuidv7";
import type { CharacterRecord, TraitEvidence, TraitSignal, TraitUpdate } from "./entities.ts";
import { ChatServiceError } from "./errors.ts";
import type {
  CharacterRepository,
  Clock,
  TraitAdaptationProjector,
  TraitRepository,
} from "./ports.ts";

const OFFSET_LIMIT = 25;
const TIMELINE_LIMIT = 100;

const STEP_LIMITS: Record<TraitSignalKind, number> = {
  explicit_preference: 15,
  correction: 8,
  negative_feedback: 10,
  praise: 3,
  inference: 2,
};

const KIND_REASONS: Record<TraitSignalKind, string> = {
  explicit_preference: "用户明确偏好",
  correction: "用户纠正",
  negative_feedback: "用户负反馈",
  praise: "用户积极反馈",
  inference: "对话推断",
};

export type PersonaEvolutionErrorCode = "update_not_found";

export class PersonaEvolutionError extends Error {
  readonly code: PersonaEvolutionErrorCode;

  constructor(code: PersonaEvolutionErrorCode, message: string) {
    super(message);
    this.name = "PersonaEvolutionError";
    this.code = code;
  }
}

export type TraitSignalRejectionReason =
  "attribute_not_found" | "locked" | "attribute_disabled" | "hard_conflict" | "no_effect";

export interface TraitSignalRejection {
  attributeId: string;
  kind: TraitSignalKind;
  reason: TraitSignalRejectionReason;
}

export interface TraitSignalApplyResult {
  updates: TraitUpdate[];
  rejected: TraitSignalRejection[];
  rejectedCounts: Record<TraitSignalRejectionReason, number>;
}

export interface PersonaEvolutionDependencies {
  characters: CharacterRepository;
  traits: TraitRepository;
  attributeDefinitions: AttributeDefinition[];
  clock: Clock;
}

function clampWeight(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function clampOffset(value: number): number {
  return Math.max(-OFFSET_LIMIT, Math.min(OFFSET_LIMIT, Math.round(value)));
}

function normalizeStrength(value: number): number {
  return Math.max(1, Math.min(15, Math.round(value)));
}

function collectHardConflictPairs(
  weights: AttributeWeights,
  definitionsById: Map<string, AttributeDefinition>,
): Set<string> {
  const pairs = new Set<string>();
  for (const definition of definitionsById.values()) {
    if ((weights[definition.id]?.weight ?? 0) <= 0) continue;
    for (const conflict of definition.conflicts) {
      if (conflict.kind !== "hard" || conflict.target === definition.id) continue;
      if (!definitionsById.has(conflict.target)) continue;
      if ((weights[conflict.target]?.weight ?? 0) <= 0) continue;
      pairs.add(
        definition.id < conflict.target
          ? `${definition.id}\u0000${conflict.target}`
          : `${conflict.target}\u0000${definition.id}`,
      );
    }
  }
  return pairs;
}

export class PersonaEvolutionService implements TraitAdaptationProjector {
  private readonly deps: PersonaEvolutionDependencies;

  constructor(deps: PersonaEvolutionDependencies) {
    this.deps = deps;
  }

  async offsets(userId: string, characterId: string): Promise<Record<string, number>> {
    const character = await this.requireCharacter(userId, characterId);
    return this.projectOffsets(character);
  }

  async getState(ownerId: string, characterId: string): Promise<PersonaStateDto> {
    const character = await this.requireCharacter(ownerId, characterId);
    const offsets = await this.projectOffsets(character);
    const weights = character.currentVersion.attributeWeights;
    const names = new Map(
      this.deps.attributeDefinitions.map((definition) => [definition.id, definition.names.zh]),
    );
    const adaptedIds = new Set<string>();
    for (const [attributeId, offset] of Object.entries(offsets)) {
      if (offset !== 0) adaptedIds.add(attributeId);
    }
    for (const [attributeId, setting] of Object.entries(weights)) {
      if (setting.locked) adaptedIds.add(attributeId);
    }
    const adaptations = [...adaptedIds].sort().map((attributeId) => {
      const setting = weights[attributeId];
      const baseWeight = setting?.weight ?? 0;
      const locked = setting?.locked ?? false;
      const offset = locked ? 0 : (offsets[attributeId] ?? 0);
      return {
        attributeId,
        attributeName: names.get(attributeId) ?? attributeId,
        baseWeight,
        effectiveWeight: clampWeight(baseWeight + offset),
        offset,
        locked,
      };
    });
    const updates = await this.deps.traits.listUpdates(ownerId, characterId, TIMELINE_LIMIT);
    const timeline: TraitTimelineEntryDto[] = [...updates]
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .map((update) => ({
        id: update.id,
        attributeId: update.attributeId,
        attributeName: names.get(update.attributeId) ?? update.attributeId,
        beforeWeight: update.beforeWeight,
        afterWeight: update.afterWeight,
        delta: update.afterWeight - update.beforeWeight,
        reason: update.reason,
        approvedBy: update.approvedBy,
        createdAt: update.createdAt.toISOString(),
      }));
    return {
      characterId,
      baseVersion: character.currentVersion.version,
      adaptations,
      timeline,
      updatedAt: timeline[0]?.createdAt ?? null,
    };
  }

  async applySignals(
    ownerId: string,
    characterId: string,
    signals: TraitSignal[],
    sourceMessageIds: string[],
  ): Promise<TraitSignalApplyResult> {
    const character = await this.requireCharacter(ownerId, characterId);
    if (character.personaFrozen)
      return {
        updates: [],
        rejected: [],
        rejectedCounts: {
          attribute_not_found: 0,
          locked: 0,
          attribute_disabled: 0,
          hard_conflict: 0,
          no_effect: 0,
        },
      };
    const baseWeights = character.currentVersion.attributeWeights;
    const definitions = this.deps.attributeDefinitions;
    const definitionsById = new Map(definitions.map((definition) => [definition.id, definition]));
    const offsets = await this.projectOffsets(character);
    const effectiveWeights: AttributeWeights = {};
    for (const attributeId of new Set([...Object.keys(baseWeights), ...Object.keys(offsets)])) {
      const setting = baseWeights[attributeId];
      const offset = setting?.locked === true ? 0 : (offsets[attributeId] ?? 0);
      effectiveWeights[attributeId] = {
        weight: clampWeight((setting?.weight ?? 0) + offset),
        locked: setting?.locked ?? false,
      };
    }
    const now = this.deps.clock.now();
    const evidence: TraitEvidence[] = [];
    const updates: TraitUpdate[] = [];
    const rejected: TraitSignalRejection[] = [];
    const rejectedCounts: Record<TraitSignalRejectionReason, number> = {
      attribute_not_found: 0,
      locked: 0,
      attribute_disabled: 0,
      hard_conflict: 0,
      no_effect: 0,
    };
    let hardConflicts = collectHardConflictPairs(effectiveWeights, definitionsById);
    for (const signal of signals) {
      const reject = (reason: TraitSignalRejectionReason) => {
        rejected.push({ attributeId: signal.attributeId, kind: signal.kind, reason });
        rejectedCounts[reason] += 1;
      };
      if (!definitionsById.has(signal.attributeId)) {
        reject("attribute_not_found");
        continue;
      }
      const setting = baseWeights[signal.attributeId];
      if (setting?.locked === true) {
        reject("locked");
        continue;
      }
      const baseWeight = setting?.weight ?? 0;
      if (baseWeight === 0 && signal.kind !== "explicit_preference") {
        reject("attribute_disabled");
        continue;
      }
      const currentOffset = offsets[signal.attributeId] ?? 0;
      const delta =
        signal.direction * Math.min(STEP_LIMITS[signal.kind], normalizeStrength(signal.strength));
      const nextOffset = clampOffset(currentOffset + delta);
      const beforeWeight = clampWeight(baseWeight + currentOffset);
      const afterWeight = clampWeight(baseWeight + nextOffset);
      if (afterWeight === beforeWeight) {
        reject("no_effect");
        continue;
      }
      const tentativeWeights: AttributeWeights = {
        ...effectiveWeights,
        [signal.attributeId]: { weight: afterWeight, locked: false },
      };
      const nextHardConflicts = collectHardConflictPairs(tentativeWeights, definitionsById);
      if ([...nextHardConflicts].some((pair) => !hardConflicts.has(pair))) {
        reject("hard_conflict");
        continue;
      }
      const evidenceId = uuidv7();
      evidence.push({
        id: evidenceId,
        userId: ownerId,
        characterId,
        attributeId: signal.attributeId,
        direction: signal.direction,
        strength: normalizeStrength(signal.strength),
        confidence: Math.max(0, Math.min(1, signal.confidence)),
        kind: signal.kind,
        sourceMessageIds: [...sourceMessageIds],
        note: signal.note,
        createdAt: now,
      });
      updates.push({
        id: uuidv7(),
        userId: ownerId,
        characterId,
        attributeId: signal.attributeId,
        beforeWeight,
        afterWeight,
        reason:
          signal.note.length > 0
            ? `${KIND_REASONS[signal.kind]}：${signal.note}`
            : KIND_REASONS[signal.kind],
        evidenceIds: [evidenceId],
        approvedBy: "auto",
        createdAt: now,
      });
      offsets[signal.attributeId] = nextOffset;
      effectiveWeights[signal.attributeId] = { weight: afterWeight, locked: false };
      hardConflicts = nextHardConflicts;
    }
    for (const item of evidence) await this.deps.traits.appendEvidence(item);
    await this.deps.traits.appendUpdates(updates);
    return { updates, rejected, rejectedCounts };
  }

  async rollback(
    ownerId: string,
    characterId: string,
    input: RollbackPersonaInput,
  ): Promise<PersonaStateDto> {
    const character = await this.requireCharacter(ownerId, characterId);
    const weights = character.currentVersion.attributeWeights;
    const offsets = await this.projectOffsets(character);
    const now = this.deps.clock.now();
    const updates: TraitUpdate[] = [];
    if (input.updateId === undefined) {
      for (const attributeId of Object.keys(offsets).sort()) {
        const offset = offsets[attributeId] ?? 0;
        if (offset === 0) continue;
        const baseWeight = weights[attributeId]?.weight ?? 0;
        updates.push({
          id: uuidv7(),
          userId: ownerId,
          characterId,
          attributeId,
          beforeWeight: clampWeight(baseWeight + offset),
          afterWeight: clampWeight(baseWeight),
          reason: "恢复到基础人格",
          evidenceIds: [],
          approvedBy: "user",
          createdAt: now,
        });
      }
    } else {
      const target = await this.deps.traits.findUpdate(input.updateId);
      if (target === null || target.userId !== ownerId || target.characterId !== characterId) {
        throw new PersonaEvolutionError("update_not_found", "人格更新记录不存在");
      }
      if (weights[target.attributeId]?.locked !== true) {
        const offset = offsets[target.attributeId] ?? 0;
        const baseWeight = weights[target.attributeId]?.weight ?? 0;
        const currentWeight = clampWeight(baseWeight + offset);
        updates.push({
          id: uuidv7(),
          userId: ownerId,
          characterId,
          attributeId: target.attributeId,
          beforeWeight: currentWeight,
          afterWeight: clampWeight(currentWeight - (target.afterWeight - target.beforeWeight)),
          reason: "回滚人格调整",
          evidenceIds: [],
          approvedBy: "user",
          createdAt: now,
        });
      }
    }
    await this.deps.traits.appendUpdates(updates);
    return this.getState(ownerId, characterId);
  }

  async decay(ownerId: string, characterId: string): Promise<TraitUpdate[]> {
    const character = await this.requireCharacter(ownerId, characterId);
    if (character.personaFrozen) return [];
    const weights = character.currentVersion.attributeWeights;
    const offsets = await this.projectOffsets(character);
    const now = this.deps.clock.now();
    const updates: TraitUpdate[] = [];
    for (const attributeId of Object.keys(offsets).sort()) {
      const offset = offsets[attributeId] ?? 0;
      if (offset === 0) continue;
      const nextOffset = Math.abs(offset) <= 1 ? 0 : Math.trunc(offset * 0.9);
      const baseWeight = weights[attributeId]?.weight ?? 0;
      updates.push({
        id: uuidv7(),
        userId: ownerId,
        characterId,
        attributeId,
        beforeWeight: clampWeight(baseWeight + offset),
        afterWeight: clampWeight(baseWeight + nextOffset),
        reason: "长期无证据，缓慢回落",
        evidenceIds: [],
        approvedBy: "auto",
        createdAt: now,
      });
    }
    await this.deps.traits.appendUpdates(updates);
    return updates;
  }

  private async projectOffsets(character: CharacterRecord): Promise<Record<string, number>> {
    const deltas = await this.deps.traits.aggregateDeltas(character.ownerId, character.id);
    const weights = character.currentVersion.attributeWeights;
    const attributeIds = new Set(Object.keys(deltas));
    for (const [attributeId, setting] of Object.entries(weights)) {
      if (setting.locked) attributeIds.add(attributeId);
    }
    const offsets: Record<string, number> = {};
    for (const attributeId of [...attributeIds].sort()) {
      offsets[attributeId] =
        weights[attributeId]?.locked === true ? 0 : clampOffset(deltas[attributeId] ?? 0);
    }
    return offsets;
  }

  private async requireCharacter(ownerId: string, characterId: string): Promise<CharacterRecord> {
    const character = await this.deps.characters.findById(characterId);
    if (character === null || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    return character;
  }
}
