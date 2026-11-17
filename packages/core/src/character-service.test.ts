import type { CharacterCore, CharacterProfile } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { parseCharacterCard } from "./character-card.ts";
import { CharacterService } from "./character-service.ts";
import type { LoreEntry } from "./entities.ts";
import { createCoreFixture } from "./testing/in-memory.ts";

const OWNER_ID = "owner-1";

const core: CharacterCore = {
  description: "旧城区深夜书店的店员，说话轻而慢。",
  personality: "嘴硬心软。",
  scenario: "打烊前的半小时。",
  firstMessage: "欢迎光临。",
  exampleDialogue: "用户：今天有点累。\n沈见微：坐一会儿吧。",
};

const cardV2 = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "沈见微",
    description: core.description,
    personality: core.personality,
    scenario: core.scenario,
    first_mes: core.firstMessage,
    mes_example: core.exampleDialogue,
    tags: ["傲娇", "银发"],
    extensions: { source: "audit-r07", depth_prompt: { depth: 4 } },
    character_book: {
      entries: [
        {
          keys: ["书店", "打烊"],
          content: "书店在旧城区，晚上十点打烊。",
          enabled: true,
          insertion_order: 5,
          position: "before_char",
          name: "书店",
        },
        {
          keys: [],
          content: "旧城区常年下雨。",
          constant: true,
          insertion_order: 1,
          position: "after_char",
          name: "天气",
        },
      ],
    },
  },
};

const editedCore: CharacterCore = {
  ...core,
  description: "旧城区深夜书店的店员，会在打烊后留一盏灯。",
};

const profile: CharacterProfile = {
  longDescription: "她把每本书按颜色摆回去，雨天会在门口放一把伞。",
  speechStyle: "说话轻而慢，句尾偶尔带一个「嗯」。",
  relationships: "与常客保持恰到好处的距离，却记得每个人喜欢的书。",
  worldSetting: "旧城区常年下雨，书店晚上十点打烊。",
  greetingVariants: ["欢迎光临。"],
  quirks: ["会把客人留下的书签收进铁盒"],
  exampleDialogues: [{ user: "今天有点累。", assistant: "那就坐一会儿吧。" }],
  stickerPacks: [],
};

const cardWithProfile = {
  ...cardV2,
  data: { ...cardV2.data, extensions: { source: "n4", secho: { profile } } },
};

function build(fixture: ReturnType<typeof createCoreFixture>): CharacterService {
  return new CharacterService({
    characters: fixture.repositories.characters,
    lore: fixture.repositories.lore,
    addresses: fixture.repositories.addresses,
    ids: fixture.ids,
    clock: fixture.clock,
  });
}

function comparableLore(entries: LoreEntry[]): Array<Record<string, unknown>> {
  return entries
    .map((entry) => ({
      keys: entry.keys,
      secondaryKeys: entry.secondaryKeys,
      content: entry.content,
      enabled: entry.enabled,
      constant: entry.constant,
      selective: entry.selective,
      insertionOrder: entry.insertionOrder,
      position: entry.position,
      caseSensitive: entry.caseSensitive,
      name: entry.name,
    }))
    .sort((left, right) => left.insertionOrder - right.insertionOrder);
}

describe("CharacterService version snapshots", () => {
  it("inherits the imported world book and source card into a new version", async () => {
    const fixture = createCoreFixture();
    const service = build(fixture);
    const parsed = parseCharacterCard(cardV2);
    const imported = await service.importCard(OWNER_ID, parsed);
    const importedVersionId = imported.currentVersion.id;
    const importedLore = await fixture.repositories.lore.listByCharacterVersion(importedVersionId);
    expect(importedLore).toHaveLength(2);

    const updated = await service.createVersion(OWNER_ID, imported.id, {
      core: editedCore,
      attributeWeights: { tsundere: { weight: 85, locked: false } },
    });

    expect(updated.currentVersion.version).toBe(2);
    expect(updated.currentVersion.core).toEqual(editedCore);
    expect(updated.currentVersion.attributeWeights).toEqual({
      tsundere: { weight: 85, locked: false },
    });
    const record = await fixture.repositories.characters.findById(imported.id);
    expect(record?.currentVersion.sourceCard).toEqual(parsed.sourceCard);
    expect(record?.currentVersion.sourceCard).not.toBe(parsed.sourceCard);

    const inheritedLore = await fixture.repositories.lore.listByCharacterVersion(
      updated.currentVersion.id,
    );
    expect(comparableLore(inheritedLore)).toEqual(comparableLore(importedLore));
    expect(inheritedLore.map((entry) => entry.characterVersionId)).toEqual(
      inheritedLore.map(() => updated.currentVersion.id),
    );
    expect(inheritedLore.map((entry) => entry.id)).not.toEqual(
      importedLore.map((entry) => entry.id),
    );

    const remainingLore = await fixture.repositories.lore.listByCharacterVersion(importedVersionId);
    expect(comparableLore(remainingLore)).toEqual(comparableLore(importedLore));
  });

  it("exports the character book and extensions from the new version snapshot", async () => {
    const fixture = createCoreFixture();
    const service = build(fixture);
    const imported = await service.importCard(OWNER_ID, parseCharacterCard(cardV2));

    await service.createVersion(OWNER_ID, imported.id, { core: editedCore, attributeWeights: {} });

    const v2 = await service.exportCard(OWNER_ID, imported.id, "v2");
    expect(v2.data.character_book).toEqual(cardV2.data.character_book);
    expect(v2.data.extensions).toEqual(cardV2.data.extensions);
    expect(v2.data.tags).toEqual(["傲娇", "银发"]);
    expect(v2.data.description).toBe(editedCore.description);

    const v3 = await service.exportCard(OWNER_ID, imported.id, "v3");
    expect(v3.data.character_book).toEqual(cardV2.data.character_book);
    expect(v3.data.extensions).toEqual(cardV2.data.extensions);
  });

  it("restores the snapshot of an activated version when deriving the next version", async () => {
    const fixture = createCoreFixture();
    const service = build(fixture);
    const parsed = parseCharacterCard(cardV2);
    const imported = await service.importCard(OWNER_ID, parsed);
    const second = await service.createVersion(OWNER_ID, imported.id, {
      core: editedCore,
      attributeWeights: {},
    });
    await service.activateVersion(OWNER_ID, imported.id, imported.currentVersion.id);

    const third = await service.createVersion(OWNER_ID, imported.id, {
      core,
      attributeWeights: {},
    });

    expect(third.currentVersion.version).toBe(3);
    const record = await fixture.repositories.characters.findById(imported.id);
    expect(record?.currentVersion.sourceCard).toEqual(parsed.sourceCard);
    const lore = await fixture.repositories.lore.listByCharacterVersion(third.currentVersion.id);
    expect(lore).toHaveLength(2);
    expect(second.currentVersion.version).toBe(2);
  });

  it("keeps an empty snapshot for characters created without a card", async () => {
    const fixture = createCoreFixture();
    const service = build(fixture);
    const created = await service.create(OWNER_ID, { name: "小满", core });

    const updated = await service.createVersion(OWNER_ID, created.id, {
      core,
      attributeWeights: { tsundere: { weight: 50, locked: false } },
    });

    const record = await fixture.repositories.characters.findById(created.id);
    expect(record?.currentVersion.sourceCard).toEqual({});
    await expect(
      fixture.repositories.lore.listByCharacterVersion(updated.currentVersion.id),
    ).resolves.toEqual([]);
  });
});

describe("CharacterService deep profile", () => {
  it("keeps the profile in the version snapshot and inherits it into new versions", async () => {
    const fixture = createCoreFixture();
    const service = build(fixture);
    const created = await service.create(OWNER_ID, { name: "小满", core, profile });
    expect(created.currentVersion.profile).toEqual(profile);

    const inherited = await service.createVersion(OWNER_ID, created.id, {
      core: editedCore,
      attributeWeights: {},
    });
    expect(inherited.currentVersion.profile).toEqual(profile);

    const overridden = await service.createVersion(OWNER_ID, created.id, {
      core: editedCore,
      profile: { ...profile, speechStyle: "语速快，爱用感叹号。" },
      attributeWeights: {},
    });
    expect(overridden.currentVersion.profile?.speechStyle).toBe("语速快，爱用感叹号。");

    const cleared = await service.createVersion(OWNER_ID, created.id, {
      core: editedCore,
      profile: null,
      attributeWeights: {},
    });
    expect(cleared.currentVersion.profile).toBeNull();

    const record = await fixture.repositories.characters.findById(created.id);
    expect(record?.currentVersion.profile).toBeNull();
  });

  it("imports and exports the profile through the secho extension", async () => {
    const fixture = createCoreFixture();
    const service = build(fixture);
    const imported = await service.importCard(OWNER_ID, parseCharacterCard(cardWithProfile));
    expect(imported.currentVersion.profile).toEqual(profile);

    const exported = await service.exportCard(OWNER_ID, imported.id, "v3");
    expect(exported.data.extensions).toEqual({ source: "n4", secho: { profile } });

    const repared = parseCharacterCard(exported);
    expect(repared.profile).toEqual(profile);
  });

  it("defaults the profile to null for characters created without one", async () => {
    const fixture = createCoreFixture();
    const service = build(fixture);
    const created = await service.create(OWNER_ID, { name: "小满", core });
    expect(created.currentVersion.profile).toBeNull();

    const exported = await service.exportCard(OWNER_ID, created.id, "v2");
    expect(exported.data.extensions).toEqual({});
  });

  it("applies the fixed-persona default of a preset and lets the owner toggle it", async () => {
    const fixture = createCoreFixture();
    const service = build(fixture);
    const created = await service.createFromPreset(OWNER_ID, {
      id: "preset-fixed",
      name: "林晚",
      nickname: null,
      tags: [],
      defaultAddress: null,
      personaFrozenByDefault: true,
      core,
      attributeWeights: {},
    });
    expect(created.personaFrozen).toBe(true);

    const loosened = await service.setPersonaFrozen(OWNER_ID, created.id, false);
    expect(loosened.personaFrozen).toBe(false);

    const custom = await service.create(OWNER_ID, { name: "小满", core });
    expect(custom.personaFrozen).toBe(false);
  });
});
