import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CreateCharacterInput } from "@secho/contracts";
import { proactivePreferencesSchema } from "@secho/contracts";
import { CharacterService } from "./character-service.ts";
import { ChatServiceError } from "./errors.ts";
import { ProactivePreferencesService } from "./proactive-preferences-service.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER = "owner-1";
const OTHER = "owner-2";

const core: CreateCharacterInput["core"] = {
  description: "安静的图书管理员。",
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
  const service = new ProactivePreferencesService({
    characters: fixture.repositories.characters,
    proactivePreferences: fixture.repositories.proactivePreferences,
    clock: fixture.clock,
  });
  const character = await characters.create(OWNER, { name: "林晚", core });
  return { fixture, service, characterId: character.id };
}

describe("ProactivePreferencesService", () => {
  it("returns defaults without writing a record", async () => {
    const { fixture, service, characterId } = await build();
    const dto = await service.get(OWNER, characterId);
    expect(dto).toEqual({
      characterId,
      enabled: true,
      frequency: "normal",
      quietStart: "23:00",
      quietEnd: "08:00",
      timezone: "UTC",
      pausedUntil: null,
      updatedAt: fixture.clock.now().toISOString(),
    });
    proactivePreferencesSchema.parse(dto);
    expect(fixture.repositories.proactivePreferences.items).toHaveLength(0);
  });

  it("persists a partial update and merges it over defaults", async () => {
    const { fixture, service, characterId } = await build();
    const dto = await service.update(OWNER, characterId, {
      frequency: "high",
      quietStart: "22:30",
      timezone: "Asia/Shanghai",
    });
    expect(dto).toMatchObject({
      characterId,
      enabled: true,
      frequency: "high",
      quietStart: "22:30",
      quietEnd: "08:00",
      timezone: "Asia/Shanghai",
    });
    await expect(service.get(OWNER, characterId)).resolves.toEqual(dto);
    const store = fixture.repositories.proactivePreferences.items;
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({ userId: OWNER, frequency: "high" });
  });

  it("updates pause windows and clears them", async () => {
    const { service, characterId } = await build();
    const pausedUntil = new Date("2026-11-18T00:00:00.000Z");
    const paused = await service.update(OWNER, characterId, {
      pausedUntil: pausedUntil.toISOString(),
    });
    expect(paused.pausedUntil).toBe(pausedUntil.toISOString());
    await expect(service.update(OWNER, characterId, { pausedUntil: null })).resolves.toMatchObject({
      pausedUntil: null,
    });
  });

  it("toggles a pause directly", async () => {
    const { fixture, service, characterId } = await build();
    const until = new Date("2026-11-17T00:00:00.000Z");
    await expect(service.togglePause(OWNER, characterId, until)).resolves.toMatchObject({
      pausedUntil: until.toISOString(),
    });
    await expect(service.togglePause(OWNER, characterId, null)).resolves.toMatchObject({
      pausedUntil: null,
    });
    expect(fixture.repositories.proactivePreferences.items).toHaveLength(1);
  });

  it("enforces character ownership", async () => {
    const { service, characterId } = await build();
    await expect(service.get(OTHER, characterId)).rejects.toMatchObject({
      code: "character_not_found",
    });
    await expect(service.update(OTHER, characterId, { enabled: false })).rejects.toBeInstanceOf(
      ChatServiceError,
    );
    await expect(service.get(OWNER, randomUUID())).rejects.toMatchObject({
      code: "character_not_found",
    });
  });
});
