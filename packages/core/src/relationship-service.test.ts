import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CreateCharacterInput } from "@secho/contracts";
import { relationshipSchema } from "@secho/contracts";
import { CharacterService } from "./character-service.ts";
import { RelationshipService } from "./relationship-service.ts";
import { createDefaultRelationship } from "./relationship-state.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER = "owner-1";
const OTHER = "owner-2";

const core: CreateCharacterInput["core"] = {
  description: "咖啡店店员。",
  personality: "",
  scenario: "",
  firstMessage: "",
  exampleDialogue: "",
};

async function build() {
  const fixture = createCoreFixture();
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: { next: () => randomUUID() },
    clock: fixture.clock,
  });
  const service = new RelationshipService({
    characters: fixture.repositories.characters,
    relationships: fixture.repositories.relationships,
    clock: fixture.clock,
  });
  const character = await characters.create(OWNER, { name: "林晚", core });
  return { fixture, characters, service, characterId: character.id };
}

describe("RelationshipService", () => {
  it("lazily creates and persists a default relationship", async () => {
    const { fixture, service, characterId } = await build();
    const dto = await service.get(OWNER, characterId);
    expect(dto).toMatchObject({
      characterId,
      stage: "stranger",
      intent: "friend",
      familiarity: 0,
      trust: 0,
      affection: 0,
      tension: 0,
      interactionCount: 0,
      lastInteractionAt: null,
    });
    relationshipSchema.parse(dto);
    expect(fixture.repositories.relationships.items).toHaveLength(1);
    await expect(service.get(OWNER, characterId)).resolves.toEqual(dto);
    expect(fixture.repositories.relationships.items).toHaveLength(1);
  });

  it("updates relationship intent lazily", async () => {
    const { fixture, service, characterId } = await build();
    const dto = await service.setIntent(OWNER, characterId, { intent: "romantic" });
    expect(dto).toMatchObject({ intent: "romantic", stage: "stranger" });
    expect(dto.updatedAt).toBe(fixture.clock.now().toISOString());
    await expect(service.get(OWNER, characterId)).resolves.toMatchObject({ intent: "romantic" });
    await expect(service.setIntent(OWNER, characterId, {})).resolves.toMatchObject({
      intent: "romantic",
    });
  });

  it("applies relationship signals within the ±5 bound", async () => {
    const { service, characterId } = await build();
    const dto = await service.applySignals(OWNER, characterId, {
      familiarity: 99,
      trust: -40,
      affection: 3,
      tension: 100,
    });
    expect(dto).toMatchObject({ familiarity: 5, trust: 0, affection: 3, tension: 5 });
    relationshipSchema.parse(dto);
  });

  it("persists signals and interactions across calls", async () => {
    const { service, characterId } = await build();
    await service.applySignals(OWNER, characterId, { trust: 5, affection: 4 });
    const dto = await service.recordInteraction(OWNER, characterId);
    expect(dto).toMatchObject({ familiarity: 1, interactionCount: 1, trust: 5, affection: 4 });
  });

  it("upgrades the stage from repeated interactions", async () => {
    const { fixture, service, characterId } = await build();
    for (let index = 0; index < 5; index += 1) {
      await service.recordInteraction(OWNER, characterId);
    }
    const dto = await service.get(OWNER, characterId);
    expect(dto).toMatchObject({ stage: "acquaintance", familiarity: 5, interactionCount: 5 });
    expect(dto.lastInteractionAt).toBe(fixture.clock.now().toISOString());
  });

  it("never regresses the stage", async () => {
    const { fixture, service, characterId } = await build();
    await fixture.repositories.relationships.upsert({
      ...createDefaultRelationship(OWNER, characterId, fixture.clock.now()),
      stage: "bonded",
    });
    const dto = await service.recordInteraction(OWNER, characterId);
    expect(dto).toMatchObject({ stage: "bonded", familiarity: 1, interactionCount: 1 });
  });

  it("hides relationships from other users and unknown characters", async () => {
    const { service, characterId } = await build();
    await expect(service.get(OTHER, characterId)).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(
      service.setIntent(OTHER, characterId, { intent: "romantic" }),
    ).rejects.toMatchObject({ code: "character_not_found" });
    await expect(service.applySignals(OTHER, characterId, { trust: 1 })).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(service.recordInteraction(OTHER, characterId)).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(service.get(OWNER, randomUUID())).rejects.toMatchObject({
      code: "character_not_found",
    });
  });
});
