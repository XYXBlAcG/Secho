import { describe, expect, it } from "vitest";
import type { AttributeDefinition } from "@secho/contracts";
import { PersonaEditError, PersonaEditService } from "./persona-edit-service.ts";
import {
  StubLlmProvider,
  createStaticLlmResolver,
  type CoreFixture,
  createCoreFixture,
} from "./testing/in-memory.ts";
import { CharacterService } from "./character-service.ts";

const definitions: AttributeDefinition[] = [
  {
    id: "tsundere",
    category: "personality",
    names: { zh: "傲娇" },
    description: "嘴硬心软",
    fragments: { behavior: "嘴硬" },
    bands: ["一", "二", "三", "四", "五"],
    conflicts: [{ target: "gentle", kind: "soft", note: "张力" }],
    synergies: [],
    source: "test",
    version: 1,
  },
  {
    id: "gentle",
    category: "personality",
    names: { zh: "温柔" },
    description: "温和",
    fragments: { behavior: "温和" },
    bands: ["一", "二", "三", "四", "五"],
    conflicts: [{ target: "tsundere", kind: "soft", note: "张力" }],
    synergies: [],
    source: "test",
    version: 1,
  },
];

const OWNER = "owner-1";

function build(
  behavior: { text?: string; error?: Error } = {},
  attributeDefinitions: AttributeDefinition[] = definitions,
) {
  const llm = new StubLlmProvider({
    text: behavior.text ?? "",
    ...(behavior.error === undefined ? {} : { error: behavior.error }),
  });
  const fixture: CoreFixture = createCoreFixture({ llm });
  const characters = new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: fixture.ids,
    clock: fixture.clock,
  });
  const service = new PersonaEditService({
    characters: fixture.repositories.characters,
    llmResolver: createStaticLlmResolver(fixture.llm),
    attributeDefinitions,
  });
  return { fixture, llm, characters, service };
}

async function seedCharacter(
  characters: CharacterService,
  weights: Record<string, { weight: number; locked: boolean }>,
) {
  return characters.create(OWNER, {
    name: "林晚",
    core: {
      description: "咖啡店店员。",
      personality: "",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
    attributeWeights: weights,
  });
}

describe("PersonaEditService", () => {
  it("turns an instruction into validated patches and a preview plan", async () => {
    const { characters, service } = build({
      text: '{"patches":[{"attributeId":"tsundere","weight":80,"reason":"用户想更傲娇"},{"attributeId":"unknown","weight":50,"reason":"无效"}]}',
    });
    const character = await seedCharacter(characters, {
      tsundere: { weight: 40, locked: true },
      gentle: { weight: 30, locked: false },
    });

    const result = await service.suggest(OWNER, character.id, { instruction: "再傲娇一点" });

    expect(result.patches).toEqual([
      {
        attributeId: "tsundere",
        name: "傲娇",
        beforeWeight: 40,
        afterWeight: 80,
        reason: "用户想更傲娇",
      },
    ]);
    expect(
      result.attributePlan.selections.find((item) => item.attributeId === "tsundere")?.weight,
    ).toBe(80);
    const stored = await characters.get(OWNER, character.id);
    expect(stored.currentVersion.attributeWeights.tsundere?.weight).toBe(40);
  });

  it("clamps weights into 0..100", async () => {
    const { characters, service } = build({
      text: '{"patches":[{"attributeId":"tsundere","weight":180,"reason":"过冲"}]}',
    });
    const character = await seedCharacter(characters, {});
    const result = await service.suggest(OWNER, character.id, { instruction: "非常傲娇" });
    expect(result.patches[0]?.afterWeight).toBe(100);
  });

  it("rejects unparseable or empty model output", async () => {
    const malformed = build({ text: "我建议她更傲娇一点" });
    const character = await seedCharacter(malformed.characters, {});
    await expect(
      malformed.service.suggest(OWNER, character.id, { instruction: "更傲娇" }),
    ).rejects.toMatchObject({ code: "invalid_instruction" });

    const empty = build({ text: '{"patches":[]}' });
    const emptyCharacter = await seedCharacter(empty.characters, {});
    await expect(
      empty.service.suggest(OWNER, emptyCharacter.id, { instruction: "随便" }),
    ).rejects.toMatchObject({ code: "invalid_instruction" });
  });

  it("maps provider failures to llm_failed", async () => {
    const service = build({ error: new Error("boom") });
    const character = await seedCharacter(service.characters, {});
    await expect(
      service.service.suggest(OWNER, character.id, { instruction: "更傲娇" }),
    ).rejects.toMatchObject({ code: "llm_failed" });
  });

  it("hides characters of other owners", async () => {
    const { characters, service } = build({ text: '{"patches":[]}' });
    const character = await seedCharacter(characters, {});
    await expect(
      service.suggest("other", character.id, { instruction: "更傲娇" }),
    ).rejects.toBeInstanceOf(Error);
    await expect(
      service.suggest("other", character.id, { instruction: "更傲娇" }),
    ).rejects.toMatchObject({ code: "character_not_found" });
  });

  it("keeps locked flags when patching", async () => {
    const { characters, service } = build({
      text: '{"patches":[{"attributeId":"tsundere","weight":55,"reason":"微调"}]}',
    });
    const character = await seedCharacter(characters, {
      tsundere: { weight: 40, locked: true },
    });
    const result = await service.suggest(OWNER, character.id, { instruction: "傲娇一点" });
    expect(
      result.attributePlan.selections.find((item) => item.attributeId === "tsundere")?.weight,
    ).toBe(55);
    expect(result.patches[0]?.beforeWeight).toBe(40);
  });

  it("enables an attribute that is not active yet", async () => {
    const { characters, service } = build({
      text: '{"patches":[{"attributeId":"tsundere","weight":60,"reason":"希望更明显"}]}',
    });
    const character = await seedCharacter(characters, {});
    const result = await service.suggest(OWNER, character.id, { instruction: "多表现一点傲娇" });
    expect(result.patches).toEqual([
      {
        attributeId: "tsundere",
        name: "傲娇",
        beforeWeight: 0,
        afterWeight: 60,
        reason: "希望更明显",
      },
    ]);
    expect(result.attributePlan.selections.map((selection) => selection.attributeId)).toContain(
      "tsundere",
    );
  });

  it("caps the model patches at 16", async () => {
    const manyDefinitions: AttributeDefinition[] = Array.from({ length: 20 }, (_, index) => ({
      id: `trait_${index}`,
      category: "personality",
      names: { zh: `属性${index}` },
      description: "测试属性",
      fragments: { behavior: "行为片段" },
      bands: ["一", "二", "三", "四", "五"],
      conflicts: [],
      synergies: [],
      source: "test",
      version: 1,
    }));
    const raw = Array.from(
      { length: 20 },
      (_, index) => `{"attributeId":"trait_${index}","weight":${50 + index},"reason":"批量调整"}`,
    ).join(",");
    const { llm, characters, service } = build({ text: `{"patches":[${raw}]}` }, manyDefinitions);
    const character = await seedCharacter(characters, {});
    const result = await service.suggest(OWNER, character.id, { instruction: "整体调整一下" });
    expect(result.patches).toHaveLength(16);
    expect(result.patches.map((patch) => patch.attributeId).sort()).toEqual(
      Array.from({ length: 16 }, (_, index) => `trait_${index}`).sort(),
    );
    expect(llm.requests.at(-1)?.maxOutputTokens).toBe(1600);
  });
});

describe("PersonaEditError", () => {
  it("exposes stable codes", () => {
    expect(new PersonaEditError("llm_failed", "x").code).toBe("llm_failed");
  });
});
