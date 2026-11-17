import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type {
  AttributeDefinition,
  AttributeWeights,
  CreateCharacterInput,
  TraitSignalKind,
} from "@secho/contracts";
import { personaStateSchema } from "@secho/contracts";
import { CharacterService } from "./character-service.ts";
import type { TraitSignal, TraitUpdate } from "./entities.ts";
import { PersonaEvolutionError, PersonaEvolutionService } from "./persona-evolution-service.ts";
import type { TraitSignalApplyResult } from "./persona-evolution-service.ts";
import { createCoreFixture } from "./testing/in-memory.ts";
import type { CoreFixture } from "./testing/in-memory.ts";

const OWNER = "owner-1";
const OTHER = "owner-2";

const BANDS: [string, string, string, string, string] = ["几乎不", "偶尔", "有时", "常常", "总是"];

const definitions: AttributeDefinition[] = [
  {
    id: "gentle",
    category: "personality",
    names: { zh: "温柔" },
    description: "待人温和",
    fragments: { behavior: "轻声细语地回应" },
    bands: [...BANDS],
    conflicts: [{ target: "sharp", kind: "hard", note: "温柔与锐利不能同时开启" }],
    synergies: [],
    source: "test",
    version: 1,
  },
  {
    id: "sharp",
    category: "personality",
    names: { zh: "锐利" },
    description: "说话直接",
    fragments: { behavior: "直截了当地点破" },
    bands: [...BANDS],
    conflicts: [{ target: "gentle", kind: "hard", note: "温柔与锐利不能同时开启" }],
    synergies: [],
    source: "test",
    version: 1,
  },
  {
    id: "curious",
    category: "habit",
    names: { zh: "好奇" },
    description: "喜欢追问细节",
    fragments: { behavior: "忍不住多问一句" },
    bands: [...BANDS],
    conflicts: [],
    synergies: [],
    source: "test",
    version: 1,
  },
];

const core: CreateCharacterInput["core"] = {
  description: "咖啡店店员。",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

function signal(
  attributeId: string,
  kind: TraitSignalKind,
  direction: 1 | -1 = 1,
  strength = 15,
): TraitSignal {
  return {
    attributeId,
    kind,
    direction,
    strength,
    confidence: 0.9,
    note: `${attributeId} 测试信号`,
  };
}

function requireUpdate(result: TraitSignalApplyResult): TraitUpdate {
  const [update] = result.updates;
  if (update === undefined) throw new Error("期望产生人格更新");
  return update;
}

async function appendHistoricalUpdates(
  fixture: CoreFixture,
  characterId: string,
  count: number,
): Promise<void> {
  const now = fixture.clock.now().getTime();
  const updates: TraitUpdate[] = Array.from({ length: count }, (_, index) => ({
    id: randomUUID(),
    userId: OWNER,
    characterId,
    attributeId: "curious",
    beforeWeight: index % 2 === 0 ? 50 : 51,
    afterWeight: index % 2 === 0 ? 51 : 50,
    reason: "历史填充",
    evidenceIds: [],
    approvedBy: "auto",
    createdAt: new Date(now + index),
  }));
  await fixture.repositories.traits.appendUpdates(updates);
}

async function build(attributeWeights: AttributeWeights = {}) {
  const fixture = createCoreFixture();
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: { next: () => randomUUID() },
    clock: fixture.clock,
  });
  const service = new PersonaEvolutionService({
    characters: fixture.repositories.characters,
    traits: fixture.repositories.traits,
    attributeDefinitions: definitions,
    clock: fixture.clock,
  });
  const character = await characters.create(OWNER, { name: "林晚", core, attributeWeights });
  return { fixture, characters, service, characterId: character.id };
}

describe("PersonaEvolutionService", () => {
  it("stops automatic updates and decay for a fixed persona but keeps explicit rollback", async () => {
    const { service, characters, characterId } = await build({
      gentle: { weight: 50, locked: false },
    });
    const signal: TraitSignal = {
      attributeId: "gentle",
      direction: 1,
      strength: 5,
      kind: "explicit_preference",
      confidence: 1,
      note: "用户表示喜欢温和的回应",
    };
    await service.applySignals(OWNER, characterId, [signal], ["message-1"]);
    const adapted = (await service.getState(OWNER, characterId)).adaptations.find(
      (item) => item.attributeId === "gentle",
    );
    expect(adapted?.offset).toBeGreaterThan(0);

    await characters.setPersonaFrozen(OWNER, characterId, true);
    const applied = await service.applySignals(OWNER, characterId, [signal], ["message-2"]);
    expect(applied.updates).toHaveLength(0);
    await expect(service.decay(OWNER, characterId)).resolves.toEqual([]);
    const frozen = (await service.getState(OWNER, characterId)).adaptations.find(
      (item) => item.attributeId === "gentle",
    );
    expect(frozen?.offset).toBe(adapted?.offset);

    const rolledBack = await service.rollback(OWNER, characterId, {});
    expect(
      rolledBack.adaptations.find((item) => item.attributeId === "gentle" && item.offset !== 0),
    ).toBeUndefined();
  });

  it("projects offsets from the update ledger with a ±25 clamp", async () => {
    const { service, characterId } = await build({ curious: { weight: 50, locked: false } });
    await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "explicit_preference"), signal("curious", "explicit_preference")],
      ["message-1"],
    );
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 25 });
    const state = await service.getState(OWNER, characterId);
    expect(state.adaptations).toEqual([
      {
        attributeId: "curious",
        attributeName: "好奇",
        baseWeight: 50,
        effectiveWeight: 75,
        offset: 25,
        locked: false,
      },
    ]);
    const blocked = await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "explicit_preference")],
      ["message-2"],
    );
    expect(blocked.updates).toEqual([]);
    expect(blocked.rejectedCounts.no_effect).toBe(1);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 25 });
  });

  it("caps each signal delta by its kind step limit", async () => {
    const cases: Array<[TraitSignalKind, number]> = [
      ["explicit_preference", 15],
      ["correction", 8],
      ["negative_feedback", 10],
      ["praise", 3],
      ["inference", 2],
    ];
    for (const [kind, step] of cases) {
      const { service, characterId } = await build({ curious: { weight: 50, locked: false } });
      const result = await service.applySignals(
        OWNER,
        characterId,
        [signal("curious", kind)],
        ["message-1"],
      );
      const update = requireUpdate(result);
      expect(update).toMatchObject({
        attributeId: "curious",
        beforeWeight: 50,
        afterWeight: 50 + step,
        approvedBy: "auto",
        evidenceIds: [expect.any(String)],
      });
      expect(await service.offsets(OWNER, characterId)).toEqual({ curious: step });
    }
  });

  it("normalizes signal strength into 1..15", async () => {
    const { service, characterId } = await build({ curious: { weight: 50, locked: false } });
    const weak = await service.applySignals(
      OWNER,
      characterId,
      [{ ...signal("curious", "explicit_preference"), strength: 0 }],
      ["message-1"],
    );
    expect(requireUpdate(weak).afterWeight).toBe(51);
    const strong = await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "praise", 1, 100)],
      ["message-2"],
    );
    expect(requireUpdate(strong).afterWeight).toBe(54);
  });

  it("never drifts locked attributes", async () => {
    const { fixture, service, characterId } = await build({
      curious: { weight: 50, locked: true },
    });
    const result = await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "explicit_preference")],
      ["message-1"],
    );
    expect(result.updates).toEqual([]);
    expect(result.rejectedCounts.locked).toBe(1);
    expect(fixture.repositories.traits.updates).toHaveLength(0);
    expect(fixture.repositories.traits.evidence).toHaveLength(0);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 0 });
    const state = await service.getState(OWNER, characterId);
    expect(state.adaptations).toEqual([
      {
        attributeId: "curious",
        attributeName: "好奇",
        baseWeight: 50,
        effectiveWeight: 50,
        offset: 0,
        locked: true,
      },
    ]);
  });

  it("rejects signals that would introduce a hard conflict", async () => {
    const { fixture, service, characterId } = await build({
      gentle: { weight: 40, locked: false },
      sharp: { weight: 0, locked: false },
      curious: { weight: 20, locked: false },
    });
    const result = await service.applySignals(
      OWNER,
      characterId,
      [signal("sharp", "explicit_preference"), signal("curious", "praise")],
      ["message-1"],
    );
    expect(result.rejectedCounts.hard_conflict).toBe(1);
    expect(result.updates).toHaveLength(1);
    expect(result.updates[0]?.attributeId).toBe("curious");
    expect(fixture.repositories.traits.updates).toHaveLength(1);
    expect(fixture.repositories.traits.evidence).toHaveLength(1);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 3 });
  });

  it("only rejects hard conflicts newly introduced by the signal", async () => {
    const { fixture, service, characterId } = await build({
      gentle: { weight: 40, locked: false },
      sharp: { weight: 30, locked: false },
      curious: { weight: 20, locked: false },
    });
    const result = await service.applySignals(
      OWNER,
      characterId,
      [
        signal("curious", "praise"),
        signal("gentle", "explicit_preference"),
        signal("sharp", "correction", -1),
      ],
      ["message-1"],
    );
    expect(result.rejectedCounts.hard_conflict).toBe(0);
    expect(result.updates.map((update) => update.attributeId)).toEqual([
      "curious",
      "gentle",
      "sharp",
    ]);
    expect(fixture.repositories.traits.evidence).toHaveLength(3);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({
      curious: 3,
      gentle: 15,
      sharp: -8,
    });
  });

  it("tracks pre-existing hard conflicts against the current effective weights", async () => {
    const { service, characterId } = await build({
      gentle: { weight: 40, locked: false },
      sharp: { weight: 10, locked: false },
    });
    const reduced = await service.applySignals(
      OWNER,
      characterId,
      [signal("sharp", "correction", -1), signal("sharp", "correction", -1)],
      ["message-1"],
    );
    expect(reduced.updates).toHaveLength(2);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ sharp: -10 });
    const restored = await service.applySignals(
      OWNER,
      characterId,
      [signal("gentle", "explicit_preference"), signal("sharp", "explicit_preference")],
      ["message-2"],
    );
    expect(restored.rejectedCounts.hard_conflict).toBe(1);
    expect(restored.updates.map((update) => update.attributeId)).toEqual(["gentle"]);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({
      gentle: 15,
      sharp: -10,
    });
  });

  it("rejects non-explicit signals for zero-base attributes", async () => {
    const { fixture, service, characterId } = await build({
      gentle: { weight: 40, locked: false },
    });
    const result = await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "inference"), signal("curious", "praise")],
      ["message-1"],
    );
    expect(result.rejectedCounts).toEqual({
      attribute_not_found: 0,
      locked: 0,
      attribute_disabled: 2,
      hard_conflict: 0,
      no_effect: 0,
    });
    expect(result.rejected.map((item) => item.reason)).toEqual([
      "attribute_disabled",
      "attribute_disabled",
    ]);
    expect(result.updates).toEqual([]);
    expect(fixture.repositories.traits.evidence).toHaveLength(0);
    expect(fixture.repositories.traits.updates).toHaveLength(0);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({});
    await expect(service.getState(OWNER, characterId)).resolves.toMatchObject({ adaptations: [] });
  });

  it("enables zero-base attributes from explicit preferences", async () => {
    const { service, characterId } = await build({
      gentle: { weight: 40, locked: false },
    });
    const result = await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "explicit_preference")],
      ["message-1"],
    );
    expect(requireUpdate(result)).toMatchObject({
      attributeId: "curious",
      beforeWeight: 0,
      afterWeight: 15,
    });
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 15 });
    const state = await service.getState(OWNER, characterId);
    expect(state.adaptations).toEqual([
      {
        attributeId: "curious",
        attributeName: "好奇",
        baseWeight: 0,
        effectiveWeight: 15,
        offset: 15,
        locked: false,
      },
    ]);
  });

  it("rejects unknown attributes", async () => {
    const { fixture, service, characterId } = await build({
      curious: { weight: 50, locked: false },
    });
    const result = await service.applySignals(
      OWNER,
      characterId,
      [signal("missing", "praise")],
      ["message-1"],
    );
    expect(result.rejectedCounts.attribute_not_found).toBe(1);
    expect(result.updates).toEqual([]);
    expect(fixture.repositories.traits.evidence).toHaveLength(0);
  });

  it("returns persona state with adaptations and newest-first timeline", async () => {
    const { fixture, service, characterId } = await build({
      gentle: { weight: 40, locked: false },
      curious: { weight: 50, locked: false },
    });
    await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "explicit_preference")],
      ["message-1"],
    );
    fixture.clock.advance(60_000);
    await service.applySignals(OWNER, characterId, [signal("curious", "praise")], ["message-2"]);
    const state = await service.getState(OWNER, characterId);
    personaStateSchema.parse(state);
    expect(state.baseVersion).toBe(1);
    expect(state.adaptations).toEqual([
      {
        attributeId: "curious",
        attributeName: "好奇",
        baseWeight: 50,
        effectiveWeight: 68,
        offset: 18,
        locked: false,
      },
    ]);
    expect(state.timeline.map((entry) => entry.delta)).toEqual([3, 15]);
    expect(state.timeline.map((entry) => entry.attributeName)).toEqual(["好奇", "好奇"]);
    expect(state.timeline[0]).toMatchObject({
      beforeWeight: 65,
      afterWeight: 68,
      approvedBy: "auto",
    });
    expect(state.timeline[0]?.reason).toContain("用户积极反馈");
    expect(state.updatedAt).toBe(fixture.clock.now().toISOString());
  });

  it("rolls back a single update", async () => {
    const { fixture, service, characterId } = await build({
      curious: { weight: 50, locked: false },
    });
    await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "explicit_preference")],
      ["message-1"],
    );
    fixture.clock.advance(1_000);
    const second = await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "praise")],
      ["message-2"],
    );
    const target = requireUpdate(second);
    const state = await service.rollback(OWNER, characterId, { updateId: target.id });
    personaStateSchema.parse(state);
    expect(fixture.repositories.traits.updates.at(-1)).toMatchObject({
      attributeId: "curious",
      beforeWeight: 68,
      afterWeight: 65,
      approvedBy: "user",
      evidenceIds: [],
      reason: "回滚人格调整",
    });
    expect(state.adaptations).toEqual([
      {
        attributeId: "curious",
        attributeName: "好奇",
        baseWeight: 50,
        effectiveWeight: 65,
        offset: 15,
        locked: false,
      },
    ]);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 15 });
    expect(fixture.repositories.traits.updates).toHaveLength(3);
  });

  it("rolls back every non-zero offset", async () => {
    const { fixture, service, characterId } = await build({
      gentle: { weight: 40, locked: false },
      curious: { weight: 50, locked: false },
    });
    await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "explicit_preference"), signal("gentle", "praise")],
      ["message-1"],
    );
    const state = await service.rollback(OWNER, characterId, {});
    expect(fixture.repositories.traits.updates.slice(-2)).toMatchObject([
      { attributeId: "curious", beforeWeight: 65, afterWeight: 50, approvedBy: "user" },
      { attributeId: "gentle", beforeWeight: 43, afterWeight: 40, approvedBy: "user" },
    ]);
    expect(state.adaptations).toEqual([]);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 0, gentle: 0 });
    expect(fixture.repositories.traits.updates).toHaveLength(4);
  });

  it("rejects rollback of an unknown update", async () => {
    const { characters, service, characterId } = await build({
      curious: { weight: 50, locked: false },
    });
    await expect(
      service.rollback(OWNER, characterId, { updateId: randomUUID() }),
    ).rejects.toBeInstanceOf(PersonaEvolutionError);
    const otherCharacter = await characters.create(OWNER, { name: "另一个角色", core });
    const applied = await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "praise")],
      ["message-1"],
    );
    const target = requireUpdate(applied);
    await expect(
      service.rollback(OWNER, otherCharacter.id, { updateId: target.id }),
    ).rejects.toBeInstanceOf(PersonaEvolutionError);
  });

  it("decays offsets toward zero without deleting history", async () => {
    const { fixture, service, characterId } = await build({
      curious: { weight: 50, locked: false },
    });
    await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "explicit_preference")],
      ["message-1"],
    );
    const decays = await service.decay(OWNER, characterId);
    expect(decays).toHaveLength(1);
    expect(decays[0]).toMatchObject({
      attributeId: "curious",
      beforeWeight: 65,
      afterWeight: 63,
      approvedBy: "auto",
      reason: "长期无证据，缓慢回落",
    });
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 13 });
    for (let index = 0; index < 30; index += 1) {
      await service.decay(OWNER, characterId);
    }
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 0 });
    expect(fixture.repositories.traits.updates.at(-1)?.afterWeight).toBe(50);
    await expect(service.decay(OWNER, characterId)).resolves.toEqual([]);
  });

  it("decays negative offsets toward zero", async () => {
    const { service, characterId } = await build({ curious: { weight: 50, locked: false } });
    await service.applySignals(
      OWNER,
      characterId,
      [signal("curious", "correction", -1)],
      ["message-1"],
    );
    const decays = await service.decay(OWNER, characterId);
    expect(decays[0]).toMatchObject({ beforeWeight: 42, afterWeight: 43 });
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: -7 });
  });

  it("projects offsets from the full ledger beyond the timeline window", async () => {
    const { fixture, service, characterId } = await build({
      gentle: { weight: 40, locked: false },
      curious: { weight: 50, locked: false },
    });
    await service.applySignals(
      OWNER,
      characterId,
      [signal("gentle", "explicit_preference")],
      ["message-1"],
    );
    await appendHistoricalUpdates(fixture, characterId, 550);

    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 0, gentle: 15 });
    const state = await service.getState(OWNER, characterId);
    expect(state.timeline).toHaveLength(100);
    expect(state.adaptations).toEqual([
      {
        attributeId: "gentle",
        attributeName: "温柔",
        baseWeight: 40,
        effectiveWeight: 55,
        offset: 15,
        locked: false,
      },
    ]);
  });

  it("rolls back an early update using the fully aggregated offset", async () => {
    const { fixture, service, characterId } = await build({
      gentle: { weight: 40, locked: false },
      curious: { weight: 50, locked: false },
    });
    const applied = await service.applySignals(
      OWNER,
      characterId,
      [signal("gentle", "explicit_preference")],
      ["message-1"],
    );
    const target = requireUpdate(applied);
    await appendHistoricalUpdates(fixture, characterId, 550);

    const state = await service.rollback(OWNER, characterId, { updateId: target.id });
    expect(fixture.repositories.traits.updates.at(-1)).toMatchObject({
      attributeId: "gentle",
      beforeWeight: 55,
      afterWeight: 40,
      approvedBy: "user",
    });
    expect(state.adaptations).toEqual([]);
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 0, gentle: 0 });
  });

  it("decays every offset projected from the full ledger", async () => {
    const { fixture, service, characterId } = await build({
      gentle: { weight: 40, locked: false },
      curious: { weight: 50, locked: false },
    });
    await service.applySignals(
      OWNER,
      characterId,
      [signal("gentle", "explicit_preference")],
      ["message-1"],
    );
    await appendHistoricalUpdates(fixture, characterId, 550);

    const decays = await service.decay(OWNER, characterId);
    expect(decays).toHaveLength(1);
    expect(decays[0]).toMatchObject({
      attributeId: "gentle",
      beforeWeight: 55,
      afterWeight: 53,
      reason: "长期无证据，缓慢回落",
    });
    await expect(service.offsets(OWNER, characterId)).resolves.toEqual({ curious: 0, gentle: 13 });
  });

  it("validates character ownership", async () => {
    const { service, characterId } = await build({ curious: { weight: 50, locked: false } });
    await expect(service.offsets(OTHER, characterId)).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(service.getState(OTHER, characterId)).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(
      service.applySignals(OTHER, characterId, [signal("curious", "praise")], []),
    ).rejects.toMatchObject({ code: "character_not_found" });
    await expect(service.rollback(OTHER, characterId, {})).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(service.decay(OTHER, characterId)).rejects.toMatchObject({
      code: "character_not_found",
    });
  });
});
