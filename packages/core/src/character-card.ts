import { renderCharacterDialogue } from "./character-dialogue.ts";
import { inflateSync } from "node:zlib";
import { characterProfileSchema } from "@secho/contracts";
import type {
  CharacterCardExportFile,
  CharacterCardExportFormat,
  CharacterCore,
  CharacterProfile,
} from "@secho/contracts";
import type {
  CharacterRecord,
  CharacterVersion,
  LoreEntryDraft,
  LorePosition,
} from "./entities.ts";

export type ParsedLoreEntry = Omit<LoreEntryDraft, "id">;

const MAX_LORE_ENTRIES = 100;
const MAX_LORE_CONTENT = 4000;

const PNG_TEXT_MAX_BYTES = 4 * 1024 * 1024;
const PNG_TEXT_TOTAL_MAX_BYTES = 8 * 1024 * 1024;
const PNG_TEXT_MAX_CHARS = 4 * 1024 * 1024;

const CARD_TEXT_KEYWORDS = ["chara", "ccv3"] as const;

type CardTextKeyword = (typeof CARD_TEXT_KEYWORDS)[number];

export type CharacterCardSpec = "v1" | "chara_card_v2" | "chara_card_v3";

export interface ParsedCharacterCard {
  spec: CharacterCardSpec;
  name: string;
  nickname: string | null;
  core: CharacterCore;
  profile: CharacterProfile | null;
  tags: string[];
  sourceCard: Record<string, unknown>;
  loreEntries: ParsedLoreEntry[];
  warnings: string[];
}

export class CharacterCardError extends Error {
  readonly code: "invalid_card" | "invalid_png" | "missing_description" | "unsupported_spec";

  constructor(code: CharacterCardError["code"], message: string) {
    super(message);
    this.name = "CharacterCardError";
    this.code = code;
  }
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readChunkType(bytes: Uint8Array, offset: number): string {
  let type = "";
  for (let index = 0; index < 4; index += 1) {
    const code = bytes[offset + index];
    if (code === undefined) throw new CharacterCardError("invalid_png", "PNG 数据块不完整");
    type += String.fromCharCode(code);
  }
  return type;
}

function decodeText(bytes: Uint8Array, label: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CharacterCardError("invalid_png", `${label} 文本不是合法 UTF-8`);
  }
}

function decodeCardText(bytes: Uint8Array, label: string): string {
  const text = decodeText(bytes, label);
  if (text.length > PNG_TEXT_MAX_CHARS)
    throw new CharacterCardError("invalid_png", `${label} 文本体积超限`);
  return text;
}

function readCardKeyword(data: Uint8Array): { keyword: CardTextKeyword; separator: number } | null {
  const separator = data.indexOf(0);
  if (separator <= 0) return null;
  for (const keyword of CARD_TEXT_KEYWORDS) {
    if (separator !== keyword.length) continue;
    let matched = true;
    for (let index = 0; index < keyword.length; index += 1) {
      if (data[index] !== keyword.charCodeAt(index)) {
        matched = false;
        break;
      }
    }
    if (matched) return { keyword, separator };
  }
  return null;
}

interface PngTextScanState {
  totalInflatedBytes: number;
}

function inflateCardText(
  compressed: Uint8Array,
  label: string,
  state: PngTextScanState,
): Uint8Array {
  let inflated: Uint8Array;
  try {
    inflated = inflateSync(compressed, { maxOutputLength: PNG_TEXT_MAX_BYTES });
  } catch (error) {
    if (error instanceof RangeError || (isRecord(error) && error.code === "ERR_BUFFER_TOO_LARGE"))
      throw new CharacterCardError("invalid_png", `${label} 解压体积超限`);
    throw new CharacterCardError("invalid_png", `${label} 解压失败`);
  }
  state.totalInflatedBytes += inflated.length;
  if (state.totalInflatedBytes > PNG_TEXT_TOTAL_MAX_BYTES)
    throw new CharacterCardError("invalid_png", "PNG 文本块累计解压体积超限");
  return inflated;
}

interface CardTextChunk {
  keyword: CardTextKeyword;
  text: string;
}

function parsePngTextChunk(
  type: "tEXt" | "zTXt" | "iTXt",
  data: Uint8Array,
  state: PngTextScanState,
): CardTextChunk | null {
  const match = readCardKeyword(data);
  if (match === null) return null;
  const { keyword, separator } = match;
  const label = `${type} ${keyword}`;
  if (type === "tEXt")
    return { keyword, text: decodeCardText(data.subarray(separator + 1), label) };
  if (type === "zTXt") {
    if (data[separator + 1] !== 0)
      throw new CharacterCardError("invalid_png", `${label} 使用了不支持的压缩方式`);
    return {
      keyword,
      text: decodeCardText(inflateCardText(data.subarray(separator + 2), label, state), label),
    };
  }
  const compressionFlag = data[separator + 1];
  const compressionMethod = data[separator + 2];
  const languageEnd = data.indexOf(0, separator + 3);
  if (languageEnd < 0) throw new CharacterCardError("invalid_png", `${label} 缺少语言标记`);
  const translatedEnd = data.indexOf(0, languageEnd + 1);
  if (translatedEnd < 0) throw new CharacterCardError("invalid_png", `${label} 缺少翻译关键字`);
  const payload = data.subarray(translatedEnd + 1);
  if (compressionFlag === 1) {
    if (compressionMethod !== 0)
      throw new CharacterCardError("invalid_png", `${label} 使用了不支持的压缩方式`);
    return {
      keyword,
      text: decodeCardText(inflateCardText(payload, label, state), label),
    };
  }
  return { keyword, text: decodeCardText(payload, label) };
}

function decodeCardPayload(text: string, warnings: string[]): unknown {
  const trimmed = text.trim();
  try {
    const card: unknown = JSON.parse(trimmed);
    warnings.push("数据块为未编码 JSON（兼容读取）");
    return card;
  } catch {
    const decoded = Buffer.from(trimmed, "base64").toString("utf8");
    try {
      return JSON.parse(decoded);
    } catch {
      throw new CharacterCardError("invalid_card", "角色卡数据不是合法 JSON");
    }
  }
}

export function extractCharacterCardJsonFromPng(bytes: Uint8Array): {
  card: unknown;
  warnings: string[];
} {
  if (bytes.length < 8) throw new CharacterCardError("invalid_png", "文件太小，不是合法 PNG");
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index])
      throw new CharacterCardError("invalid_png", "文件不是合法 PNG");
  }
  const warnings: string[] = [];
  const scanState: PngTextScanState = { totalInflatedBytes: 0 };
  let charaPayload: string | null = null;
  let ccv3Payload: string | null = null;
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = Buffer.from(bytes.slice(offset, offset + 4)).readUInt32BE(0);
    const type = readChunkType(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length)
      throw new CharacterCardError("invalid_png", `PNG 数据块 ${type} 越界`);
    if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      const entry = parsePngTextChunk(type, bytes.subarray(dataStart, dataEnd), scanState);
      if (entry?.keyword === "ccv3") ccv3Payload = entry.text;
      else if (entry?.keyword === "chara") charaPayload = entry.text;
    }
    if (type === "IEND") break;
    offset = dataEnd + 4;
  }
  const payload = ccv3Payload ?? charaPayload;
  if (!payload) throw new CharacterCardError("invalid_card", "PNG 中没有 chara/ccv3 角色卡数据块");
  if (ccv3Payload && charaPayload)
    warnings.push("PNG 同时包含 ccv3 与 chara 数据块，优先使用 ccv3");
  return { card: decodeCardPayload(payload, warnings), warnings };
}

function readString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === "string" ? value : "";
}

function readTags(source: Record<string, unknown>): string[] {
  const value = source.tags;
  if (!Array.isArray(value)) return [];
  return value.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0);
}

function isEmptyProfile(profile: CharacterProfile): boolean {
  const texts = [
    profile.longDescription,
    profile.speechStyle,
    profile.relationships,
    profile.worldSetting,
    ...profile.stickerPacks,
    ...profile.greetingVariants,
    ...profile.quirks,
    ...profile.exampleDialogues.flatMap((dialogue) => [dialogue.user, dialogue.assistant]),
  ];
  if (profile.speech !== undefined) return false;
  return texts.every((text) => (text ?? "").length === 0);
}

function readSechoProfile(data: Record<string, unknown>): unknown {
  const extensions = data.extensions;
  if (isRecord(extensions) && isRecord(extensions.secho)) return extensions.secho.profile;
  if (isRecord(data.secho)) return data.secho.profile;
  return undefined;
}

function parseProfile(data: Record<string, unknown>, warnings: string[]): CharacterProfile | null {
  const raw = readSechoProfile(data);
  if (raw === undefined || raw === null) return null;
  const result = characterProfileSchema.safeParse(raw);
  if (!result.success) {
    warnings.push("扩展字段 secho.profile 格式无效，已忽略深度资料");
    return null;
  }
  return isEmptyProfile(result.data) ? null : result.data;
}

export function parseCharacterCard(card: unknown): ParsedCharacterCard {
  if (!isRecord(card)) throw new CharacterCardError("invalid_card", "角色卡必须是 JSON 对象");
  const warnings: string[] = [];
  const specValue = typeof card.spec === "string" ? card.spec : null;
  let spec: CharacterCardSpec;
  let data: Record<string, unknown>;
  if (specValue === "chara_card_v2" || specValue === "chara_card_v3") {
    spec = specValue;
    if (!isRecord(card.data)) throw new CharacterCardError("invalid_card", "角色卡缺少 data 对象");
    data = card.data;
  } else if (specValue === "chara_card_v1" || specValue === null) {
    spec = "v1";
    data = card;
    if (specValue !== null) warnings.push("chara_card_v1 按 V1 字段映射");
  } else {
    throw new CharacterCardError("unsupported_spec", `不支持的角色卡规范：${specValue}`);
  }
  const name = readString(data, "name").trim();
  if (name.length === 0) throw new CharacterCardError("invalid_card", "角色卡缺少 name");
  const description = readString(data, "description").trim();
  const personality = readString(data, "personality").trim();
  if (description.length === 0 && personality.length === 0)
    throw new CharacterCardError("missing_description", "角色卡缺少 description/personality");
  if (description.length === 0) warnings.push("角色卡没有 description，使用 personality 作为描述");
  const nickname = readString(data, "nickname").trim();
  const core: CharacterCore = {
    description: description.length > 0 ? description : personality,
    personality: description.length > 0 ? personality : "",
    scenario: readString(data, "scenario").trim(),
    firstMessage: readString(data, "first_mes").trim(),
    exampleDialogue: readString(data, "mes_example").trim(),
  };
  if (spec === "chara_card_v3" && Array.isArray(data.assets) && data.assets.length > 0)
    warnings.push("V3 资产字段已保留在 source_card，M1 暂不渲染");
  const lore = parseLoreEntries(data.character_book);
  warnings.push(...lore.warnings);
  const profile = parseProfile(data, warnings);
  if (profile?.exampleDialogues.length) core.exampleDialogue = "";
  const sourceCard: Record<string, unknown> =
    spec === "v1" ? { original: card } : { original: card, data };
  return {
    spec,
    name,
    nickname: nickname.length > 0 ? nickname : null,
    core,
    profile,
    tags: readTags(data),
    sourceCard,
    loreEntries: lore.entries,
    warnings,
  };
}

function readStringArray(value: unknown): string[] {
  if (Array.isArray(value))
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? [trimmed] : [];
  }
  return [];
}

function readLorePosition(value: unknown, warnings: string[], name: string): LorePosition {
  if (value === "after_char" || value === "at_depth" || value === "before_char") return value;
  if (value !== undefined && value !== null)
    warnings.push(
      `角色书条目 ${name} 的位置 ${JSON.stringify(value)} 暂不支持，按 before_char 处理`,
    );
  return "before_char";
}

function stripDecorators(content: string, warnings: string[], name: string): string {
  if (!content.includes("@@")) return content;
  const kept: string[] = [];
  let stripped = false;
  for (const line of content.split("\n")) {
    if (line.trimStart().startsWith("@@")) {
      stripped = true;
      continue;
    }
    kept.push(line);
  }
  if (stripped) warnings.push(`角色书条目 ${name} 的 V3 decorator 已忽略`);
  return kept.join("\n").trim();
}

export function parseLoreEntries(characterBook: unknown): {
  entries: ParsedLoreEntry[];
  warnings: string[];
} {
  if (characterBook === undefined || characterBook === null) return { entries: [], warnings: [] };
  if (!isRecord(characterBook)) return { entries: [], warnings: ["角色书格式无效，已忽略"] };
  const rawEntries = characterBook.entries;
  if (!Array.isArray(rawEntries)) return { entries: [], warnings: ["角色书缺少 entries，已忽略"] };
  const warnings: string[] = [];
  const entries: ParsedLoreEntry[] = [];
  for (const raw of rawEntries.slice(0, MAX_LORE_ENTRIES)) {
    if (!isRecord(raw)) continue;
    const name =
      typeof raw.name === "string" && raw.name.trim().length > 0 ? raw.name.trim() : "未命名";
    const content = typeof raw.content === "string" ? raw.content.trim() : "";
    if (content.length === 0) {
      warnings.push(`角色书条目 ${name} 没有内容，已跳过`);
      continue;
    }
    const keys = readStringArray(raw.keys ?? raw.key);
    const secondaryKeys = readStringArray(raw.secondary_keys ?? raw.keysecondary);
    const constant = raw.constant === true;
    if (keys.length === 0 && !constant) {
      warnings.push(`角色书条目 ${name} 没有关键词且非常驻，已跳过`);
      continue;
    }
    if (raw.use_regex === true)
      warnings.push(`角色书条目 ${name} 的正则关键词暂不支持，按普通关键词处理`);
    const cleaned = stripDecorators(content, warnings, name);
    if (cleaned.length === 0) continue;
    entries.push({
      keys,
      secondaryKeys,
      content: cleaned.slice(0, MAX_LORE_CONTENT),
      enabled: raw.enabled !== false,
      constant,
      selective: raw.selective === true || (secondaryKeys.length > 0 && raw.selective !== false),
      insertionOrder:
        typeof raw.insertion_order === "number" && Number.isFinite(raw.insertion_order)
          ? Math.trunc(raw.insertion_order)
          : 0,
      position: readLorePosition(raw.position, warnings, name),
      caseSensitive: raw.case_sensitive === true,
      name,
    });
  }
  if (rawEntries.length > MAX_LORE_ENTRIES)
    warnings.push(`角色书条目超过 ${MAX_LORE_ENTRIES} 条，仅导入前 ${MAX_LORE_ENTRIES} 条`);
  return { entries, warnings };
}

export function exportCharacterCard(input: {
  character: CharacterRecord;
  version: CharacterVersion;
  format: CharacterCardExportFormat;
}): CharacterCardExportFile {
  const { character, version, format } = input;
  const original: Record<string, unknown> = {};
  const sourceCard = version.sourceCard;
  if (isRecord(sourceCard.data)) Object.assign(original, sourceCard.data);
  else if (isRecord(sourceCard.original)) Object.assign(original, sourceCard.original);
  return {
    ...characterCardSpec(format),
    data: buildCharacterCardData(
      {
        name: character.name,
        nickname: character.nickname,
        core: version.core,
        profile: version.profile,
        original,
      },
      format,
    ),
  };
}

const TEMPLATE_CORE: CharacterCore = {
  description: "在这里写角色的身份、外貌、经历与关系。",
  personality: "在这里写角色稳定的性格与说话方式。",
  scenario: "在这里写对话发生的场景与前提。",
  firstMessage: "在这里写角色的开场白。",
  exampleDialogue: "用户：示例用户消息\n角色：示例角色回复",
};

export function characterCardTemplate(format: CharacterCardExportFormat): CharacterCardExportFile {
  return {
    ...characterCardSpec(format),
    data: buildCharacterCardData(
      { name: "示例角色", nickname: "小名", core: TEMPLATE_CORE, profile: null, original: {} },
      format,
    ),
  };
}

function characterCardSpec(format: CharacterCardExportFormat): {
  spec: CharacterCardExportFile["spec"];
  spec_version: string;
} {
  return format === "v2"
    ? { spec: "chara_card_v2", spec_version: "2.0" }
    : { spec: "chara_card_v3", spec_version: "3.0" };
}

function buildExtensions(
  original: Record<string, unknown>,
  profile: CharacterProfile | null,
): Record<string, unknown> {
  const extensions = isRecord(original.extensions) ? { ...original.extensions } : {};
  const secho = isRecord(extensions.secho) ? { ...extensions.secho } : {};
  if (profile === null) delete secho.profile;
  else secho.profile = profile;
  if (Object.keys(secho).length > 0) extensions.secho = secho;
  else delete extensions.secho;
  return extensions;
}

function buildCharacterCardData(
  input: {
    name: string;
    nickname: string | null;
    core: CharacterCore;
    profile: CharacterProfile | null;
    original: Record<string, unknown>;
  },
  format: CharacterCardExportFormat,
): Record<string, unknown> {
  const { name, nickname, core, profile, original } = input;
  const data: Record<string, unknown> = {
    ...original,
    name,
    description: core.description,
    personality: core.personality,
    scenario: core.scenario,
    first_mes: core.firstMessage,
    mes_example: renderCharacterDialogue(core, profile, nickname ?? name),
    tags: Array.isArray(original.tags) ? original.tags : [],
    extensions: buildExtensions(original, profile),
  };
  if (nickname !== null) data.nickname = nickname;
  if (format === "v2") {
    return {
      creator_notes: "",
      system_prompt: "",
      post_history_instructions: "",
      alternate_greetings: [],
      character_book: null,
      extensions: {},
      creator: "",
      character_version: "",
      ...data,
    };
  }
  return {
    nickname: nickname ?? "",
    creator_notes: "",
    system_prompt: "",
    post_history_instructions: "",
    alternate_greetings: [],
    group_only_greetings: [],
    character_book: null,
    extensions: {},
    creator: "",
    character_version: "",
    creation_date: 0,
    modification_date: 0,
    assets: [],
    ...data,
  };
}
