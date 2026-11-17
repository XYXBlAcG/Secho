import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { CharacterRecord } from "./entities.ts";
import {
  CharacterCardError,
  characterCardTemplate,
  exportCharacterCard,
  extractCharacterCardJsonFromPng,
  parseCharacterCard,
} from "./character-card.ts";

const core = {
  description: "旧城区深夜书店的店员。",
  personality: "嘴硬心软。",
  scenario: "打烊前的半小时。",
  firstMessage: "欢迎光临。",
  exampleDialogue: "用户：今天有点累。\n店员：坐一会儿吧。",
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
    tags: ["书店", "温柔"],
    creator_notes: "示例卡",
    extensions: { custom: true },
  },
};

const cardV3 = {
  spec: "chara_card_v3",
  spec_version: "3.0",
  data: {
    ...cardV2.data,
    nickname: "小满",
    group_only_greetings: ["大家好。"],
    assets: [{ type: "icon", uri: "ccdefault:", name: "main", ext: "png" }],
    character_book: { entries: [] },
  },
};

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const header = new Uint8Array(8);
  new DataView(header.buffer).setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) header[4 + index] = type.charCodeAt(index);
  const crc = new Uint8Array(4);
  const chunk = new Uint8Array(8 + data.length + 4);
  chunk.set(header, 0);
  chunk.set(data, 8);
  chunk.set(crc, 8 + data.length);
  return chunk;
}

type PngTextKind = "tEXt" | "zTXt" | "iTXt";

interface PngTextEntry {
  keyword: string;
  text: string;
  kind: PngTextKind;
  compressed?: boolean;
}

function buildPng(entries: PngTextEntry[]): Uint8Array {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = new Uint8Array(13);
  const ihdr = pngChunk("IHDR", ihdrData);
  const textChunks = entries.map((entry) => {
    const encoder = new TextEncoder();
    const keyword = encoder.encode(`${entry.keyword}\0`);
    const payload = encoder.encode(entry.text);
    const data =
      entry.kind === "tEXt"
        ? new Uint8Array([...keyword, ...payload])
        : entry.kind === "zTXt"
          ? new Uint8Array([...keyword, 0, ...deflateSync(payload)])
          : new Uint8Array([
              ...keyword,
              entry.compressed === false ? 0 : 1,
              0,
              0,
              0,
              ...(entry.compressed === false ? payload : deflateSync(payload)),
            ]);
    return pngChunk(entry.kind, data);
  });
  const iend = pngChunk("IEND", new Uint8Array(0));
  const parts = [signature, ihdr, ...textChunks, iend];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function encodeCard(card: unknown): string {
  return Buffer.from(JSON.stringify(card), "utf8").toString("base64");
}

const MIB = 1024 * 1024;

function catchCharacterCardError(run: () => void): CharacterCardError {
  try {
    run();
  } catch (error) {
    if (error instanceof CharacterCardError) return error;
    throw error;
  }
  throw new Error("预期抛出 CharacterCardError");
}

describe("parseCharacterCard", () => {
  it("maps a V2 card into the normalized character core", () => {
    const parsed = parseCharacterCard(cardV2);
    expect(parsed.spec).toBe("chara_card_v2");
    expect(parsed.name).toBe("沈见微");
    expect(parsed.nickname).toBeNull();
    expect(parsed.core).toEqual(core);
    expect(parsed.tags).toEqual(["书店", "温柔"]);
    expect(parsed.warnings).toEqual([]);
    const sourceData = parsed.sourceCard["data"] as { name?: string } | undefined;
    expect(sourceData?.name).toBe("沈见微");
  });

  it("keeps V3 nickname and warns about assets", () => {
    const parsed = parseCharacterCard(cardV3);
    expect(parsed.spec).toBe("chara_card_v3");
    expect(parsed.nickname).toBe("小满");
    expect(parsed.warnings.join("")).toContain("资产");
    expect(parsed.loreEntries).toEqual([]);
  });

  it("normalizes character book entries", () => {
    const parsed = parseCharacterCard({
      spec: "chara_card_v3",
      data: {
        ...cardV3.data,
        assets: [],
        character_book: {
          entries: [
            {
              keys: ["书店", "打烊"],
              content: "书店在旧城区，晚上十点打烊。",
              enabled: true,
              constant: false,
              insertion_order: 5,
              position: "before_char",
              name: "书店",
            },
            {
              keys: [],
              content: "常驻设定。",
              constant: true,
              name: "常驻",
            },
            {
              keys: ["正则"],
              content: "@@depth 2\n带 decorator 的内容",
              use_regex: true,
              name: "旧格式",
            },
            {
              keys: ["空"],
              content: "",
              name: "空条目",
            },
          ],
        },
      },
    });
    expect(parsed.loreEntries).toHaveLength(3);
    expect(parsed.loreEntries[0]).toMatchObject({
      keys: ["书店", "打烊"],
      content: "书店在旧城区，晚上十点打烊。",
      insertionOrder: 5,
      position: "before_char",
    });
    expect(parsed.loreEntries[1]).toMatchObject({ constant: true, keys: [] });
    expect(parsed.loreEntries[2]?.content).toBe("带 decorator 的内容");
    expect(parsed.warnings.join("")).toContain("正则");
    expect(parsed.warnings.join("")).toContain("decorator");
    expect(parsed.warnings.join("")).toContain("没有内容");
  });

  it("maps a legacy V1 card", () => {
    const parsed = parseCharacterCard({
      name: "阿澄",
      description: "安静的少女。",
      personality: "话少。",
      scenario: "",
      first_mes: "嗯。",
      mes_example: "",
    });
    expect(parsed.spec).toBe("v1");
    expect(parsed.core.description).toBe("安静的少女。");
    expect(parsed.core.firstMessage).toBe("嗯。");
  });

  it("falls back to personality when description is missing", () => {
    const parsed = parseCharacterCard({
      spec: "chara_card_v2",
      data: { name: "阿澄", description: "", personality: "嘴硬心软。" },
    });
    expect(parsed.core.description).toBe("嘴硬心软。");
    expect(parsed.warnings.join("")).toContain("description");
  });

  it("rejects invalid cards", () => {
    expect(() => parseCharacterCard(null)).toThrow(CharacterCardError);
    expect(() => parseCharacterCard({ spec: "chara_card_v2", data: {} })).toThrow(/name/);
    expect(() => parseCharacterCard({ spec: "chara_card_v2", data: { name: "阿澄" } })).toThrow(
      /description/,
    );
    expect(() => parseCharacterCard({ spec: "chara_card_v9", data: {} })).toThrow(
      /不支持的角色卡规范/,
    );
  });
});

describe("extractCharacterCardJsonFromPng", () => {
  it("extracts base64 V2 payload from tEXt chunks", () => {
    const png = buildPng([{ keyword: "chara", text: encodeCard(cardV2), kind: "tEXt" }]);
    const result = extractCharacterCardJsonFromPng(png);
    expect(result.card).toMatchObject({ spec: "chara_card_v2" });
    expect(result.warnings).toEqual([]);
  });

  it("extracts deflate compressed payload from zTXt chunks", () => {
    const png = buildPng([{ keyword: "chara", text: encodeCard(cardV2), kind: "zTXt" }]);
    const result = extractCharacterCardJsonFromPng(png);
    expect(parseCharacterCard(result.card).name).toBe("沈见微");
  });

  it("prefers ccv3 over chara when both exist", () => {
    const png = buildPng([
      { keyword: "chara", text: encodeCard(cardV2), kind: "tEXt" },
      { keyword: "ccv3", text: encodeCard(cardV3), kind: "tEXt" },
    ]);
    const result = extractCharacterCardJsonFromPng(png);
    expect((result.card as { spec: string }).spec).toBe("chara_card_v3");
    expect(result.warnings.join("")).toContain("优先使用 ccv3");
  });

  it("accepts raw JSON payloads for compatibility", () => {
    const png = buildPng([{ keyword: "chara", text: JSON.stringify(cardV2), kind: "tEXt" }]);
    const result = extractCharacterCardJsonFromPng(png);
    expect(result.warnings.join("")).toContain("未编码 JSON");
  });

  it("extracts compressed and uncompressed payloads from iTXt chunks", () => {
    const compressed = buildPng([
      { keyword: "chara", text: encodeCard(cardV2), kind: "iTXt", compressed: true },
    ]);
    expect(parseCharacterCard(extractCharacterCardJsonFromPng(compressed).card).name).toBe(
      "沈见微",
    );
    const plain = buildPng([
      { keyword: "ccv3", text: encodeCard(cardV3), kind: "iTXt", compressed: false },
    ]);
    expect(parseCharacterCard(extractCharacterCardJsonFromPng(plain).card).spec).toBe(
      "chara_card_v3",
    );
  });

  it("rejects a zTXt compression bomb on the chara keyword", () => {
    const png = buildPng([{ keyword: "chara", text: "A".repeat(8 * MIB), kind: "zTXt" }]);
    const error = catchCharacterCardError(() => extractCharacterCardJsonFromPng(png));
    expect(error.code).toBe("invalid_png");
    expect(error.message).toContain("体积超限");
  });

  it("rejects an iTXt compression bomb on the ccv3 keyword", () => {
    const png = buildPng([
      { keyword: "ccv3", text: "A".repeat(8 * MIB), kind: "iTXt", compressed: true },
    ]);
    const error = catchCharacterCardError(() => extractCharacterCardJsonFromPng(png));
    expect(error.code).toBe("invalid_png");
    expect(error.message).toContain("体积超限");
  });

  it("rejects decompressed text exceeding the cumulative budget", () => {
    const png = buildPng([
      { keyword: "chara", text: "A".repeat(3 * MIB), kind: "zTXt" },
      { keyword: "chara", text: "A".repeat(3 * MIB), kind: "zTXt" },
      { keyword: "chara", text: "A".repeat(3 * MIB), kind: "zTXt" },
    ]);
    const error = catchCharacterCardError(() => extractCharacterCardJsonFromPng(png));
    expect(error.code).toBe("invalid_png");
    expect(error.message).toContain("累计");
  });

  it("ignores compressed bombs under unrelated keywords", () => {
    const png = buildPng([
      { keyword: "Comment", text: "A".repeat(8 * MIB), kind: "zTXt" },
      { keyword: "Description", text: "A".repeat(8 * MIB), kind: "iTXt", compressed: true },
      { keyword: "chara", text: encodeCard(cardV2), kind: "tEXt" },
    ]);
    const result = extractCharacterCardJsonFromPng(png);
    expect(parseCharacterCard(result.card).name).toBe("沈见微");
  });

  it("rejects oversized uncompressed tEXt payloads", () => {
    const png = buildPng([{ keyword: "chara", text: "A".repeat(4 * MIB + 1), kind: "tEXt" }]);
    const error = catchCharacterCardError(() => extractCharacterCardJsonFromPng(png));
    expect(error.code).toBe("invalid_png");
    expect(error.message).toContain("体积超限");
  });

  it("rejects files that are not card PNGs", () => {
    expect(() => extractCharacterCardJsonFromPng(new Uint8Array([1, 2, 3]))).toThrow(
      CharacterCardError,
    );
    const plainPng = buildPng([]);
    expect(() => extractCharacterCardJsonFromPng(plainPng)).toThrow(/chara/);
  });
});

const character: CharacterRecord = {
  id: "character-1",
  ownerId: "owner-1",
  name: "沈见微",
  nickname: "小满",
  visibility: "private",
  personaFrozen: false,
  currentVersionId: "version-2",
  currentVersion: {
    id: "version-2",
    characterId: "character-1",
    version: 2,
    core,
    profile: null,
    attributeWeights: {},
    sourceCard: { data: { extensions: { custom: true }, creator: "tester" } },
    createdAt: new Date("2026-11-14T00:00:00.000Z"),
  },
  createdAt: new Date("2026-11-14T00:00:00.000Z"),
};

const PROFILE = {
  longDescription: "她在旧城区的深夜书店工作，习惯把每本书按颜色摆回去。",
  speechStyle: "说话轻而慢，句尾偶尔带一个「嗯」。",
  relationships: "对常客保持恰到好处的距离，却记得每个人喜欢的书。",
  worldSetting: "旧城区常年下雨，书店晚上十点打烊。",
  greetingVariants: ["欢迎光临。", "外面还在下雨吗？"],
  quirks: ["会把客人留下的书签收进铁盒"],
  exampleDialogues: [{ user: "今天有点累。", assistant: "那就坐一会儿吧，水在那边。" }],
  stickerPacks: [],
};

describe("exportCharacterCard", () => {
  it("exports a V2 card for the current version", () => {
    const exported = exportCharacterCard({
      character,
      version: character.currentVersion,
      format: "v2",
    });
    expect(exported.spec).toBe("chara_card_v2");
    expect(exported.data).toMatchObject({
      name: "沈见微",
      description: core.description,
      personality: core.personality,
      first_mes: core.firstMessage,
      extensions: { custom: true },
      creator: "tester",
      alternate_greetings: [],
    });
  });

  it("exports a V3 card with nickname and required defaults", () => {
    const exported = exportCharacterCard({
      character,
      version: character.currentVersion,
      format: "v3",
    });
    expect(exported.spec).toBe("chara_card_v3");
    expect(exported.data).toMatchObject({
      name: "沈见微",
      nickname: "小满",
      group_only_greetings: [],
      assets: [],
    });
  });

  it("round trips exported V2 output through the parser", () => {
    const exported = exportCharacterCard({
      character,
      version: character.currentVersion,
      format: "v2",
    });
    const parsed = parseCharacterCard(exported);
    expect(parsed.name).toBe("沈见微");
    expect(parsed.core).toEqual(core);
  });
});

describe("secho.profile extension", () => {
  it("imports a profile from data.extensions.secho.profile", () => {
    const parsed = parseCharacterCard({
      spec: "chara_card_v3",
      data: {
        ...cardV3.data,
        extensions: { custom: true, secho: { profile: PROFILE } },
      },
    });
    expect(parsed.profile).toEqual(PROFILE);
    expect(parsed.warnings.join("")).not.toContain("profile");
  });

  it("imports a profile from data.secho.profile", () => {
    const parsed = parseCharacterCard({
      spec: "chara_card_v2",
      data: { ...cardV2.data, secho: { profile: PROFILE } },
    });
    expect(parsed.profile).toEqual(PROFILE);
  });

  it("ignores an invalid profile with a warning", () => {
    const parsed = parseCharacterCard({
      spec: "chara_card_v3",
      data: {
        ...cardV3.data,
        extensions: { secho: { profile: { longDescription: "字".repeat(20_001) } } },
      },
    });
    expect(parsed.profile).toBeNull();
    expect(parsed.warnings.join("")).toContain("secho.profile");
  });

  it("normalizes an empty profile to null", () => {
    const parsed = parseCharacterCard({
      spec: "chara_card_v3",
      data: { ...cardV3.data, extensions: { secho: { profile: {} } } },
    });
    expect(parsed.profile).toBeNull();
  });

  it("exports the profile in data.extensions.secho.profile", () => {
    const versioned = {
      ...character,
      currentVersion: { ...character.currentVersion, profile: PROFILE },
    };
    const exported = exportCharacterCard({
      character: versioned,
      version: versioned.currentVersion,
      format: "v3",
    });
    expect(exported.data.extensions).toEqual({
      custom: true,
      secho: { profile: PROFILE },
    });
    const parsed = parseCharacterCard(exported);
    expect(parsed.profile).toEqual(PROFILE);
  });

  it("keeps unrelated extensions and drops a stale profile when the version has none", () => {
    const versioned = {
      ...character,
      currentVersion: {
        ...character.currentVersion,
        profile: null,
        sourceCard: {
          data: {
            extensions: { custom: true, secho: { profile: PROFILE, stickers: ["开心"] } },
            creator: "tester",
          },
        },
      },
    };
    const exported = exportCharacterCard({
      character: versioned,
      version: versioned.currentVersion,
      format: "v2",
    });
    expect(exported.data.extensions).toEqual({
      custom: true,
      secho: { stickers: ["开心"] },
    });
  });
});

describe("characterCardTemplate", () => {
  it("builds a V2 template with example fields and empty arrays", () => {
    const template = characterCardTemplate("v2");
    expect(template).toMatchObject({
      spec: "chara_card_v2",
      spec_version: "2.0",
      data: {
        name: "示例角色",
        tags: [],
        alternate_greetings: [],
        character_book: null,
        extensions: {},
      },
    });
    expect(typeof template.data.description).toBe("string");
  });

  it("builds a V3 template that round trips through the parser", () => {
    const template = characterCardTemplate("v3");
    expect(template).toMatchObject({
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: { group_only_greetings: [], assets: [] },
    });
    const parsed = parseCharacterCard(template);
    expect(parsed.name).toBe("示例角色");
    expect(parsed.nickname).toBe("小名");
    expect(parsed.core.description.length).toBeGreaterThan(0);
  });
});

describe("dialogue example export", () => {
  it.each(["v2", "v3"] as const)("exports the structured source to %s mes_example", (format) => {
    const version = { ...character.currentVersion, profile: PROFILE };
    const exported = exportCharacterCard({ character, version, format });
    expect(exported.data.mes_example).toBe("用户：今天有点累。\n小满：那就坐一会儿吧，水在那边。");
    const parsed = parseCharacterCard(exported);
    expect(parsed.profile?.exampleDialogues).toEqual(PROFILE.exampleDialogues);
    expect(parsed.core.exampleDialogue).toBe("");
  });

  it("falls back to core examples when the profile has no examples", () => {
    const version = { ...character.currentVersion, profile: { ...PROFILE, exampleDialogues: [] } };
    expect(exportCharacterCard({ character, version, format: "v3" }).data.mes_example).toBe(
      core.exampleDialogue,
    );
  });
});
