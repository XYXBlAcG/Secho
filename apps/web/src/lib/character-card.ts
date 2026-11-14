import {
  attributeWeightsSchema,
  type AttributeWeights,
  type CharacterCardExportFormat,
  type CharacterCardImportInput,
} from "@secho/contracts";

export interface CharacterImportNavigationState {
  suggestedAttributeWeights: AttributeWeights;
  warnings: string[];
}

export type CharacterCardFileKind = "json" | "png";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const INVALID_FILENAME_CHARACTERS = /[\\/:*?"<>|]/g;
const CONTROL_CHARACTERS = /\p{Cc}/gu;

export class CharacterCardFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CharacterCardFileError";
  }
}

export function toCharacterImportNavigationState(input: {
  suggestedAttributeWeights: AttributeWeights;
  warnings: string[];
}): CharacterImportNavigationState {
  return {
    suggestedAttributeWeights: input.suggestedAttributeWeights,
    warnings: input.warnings,
  };
}

export function readCharacterImportNavigationState(
  state: unknown,
): CharacterImportNavigationState | null {
  if (typeof state !== "object" || state === null) return null;
  const record = state as Record<string, unknown>;
  const weights = attributeWeightsSchema.safeParse(record.suggestedAttributeWeights);
  if (!weights.success) return null;
  const warnings = Array.isArray(record.warnings)
    ? record.warnings.filter((warning): warning is string => typeof warning === "string")
    : [];
  return { suggestedAttributeWeights: weights.data, warnings };
}

export function mergeImportedAttributeWeights(
  current: AttributeWeights,
  suggested: AttributeWeights,
): AttributeWeights {
  return { ...current, ...suggested };
}

export function isPngBytes(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}

export function detectCharacterCardFileKind(
  file: { name: string; type: string },
  bytes: Uint8Array,
): CharacterCardFileKind | null {
  const name = file.name.toLowerCase();
  if (name.endsWith(".json")) return "json";
  if (name.endsWith(".png")) return "png";
  if (file.type === "image/png") return "png";
  if (file.type === "application/json" || file.type.includes("+json")) return "json";
  if (isPngBytes(bytes)) return "png";
  const head = new TextDecoder().decode(bytes.slice(0, 64)).trimStart();
  if (head.startsWith("{") || head.startsWith("[")) return "json";
  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export function stripDataUrlPrefix(value: string): string {
  if (!value.startsWith("data:")) return value;
  const comma = value.indexOf(",");
  return comma === -1 ? value : value.slice(comma + 1);
}

export async function readCharacterCardFile(file: File): Promise<CharacterCardImportInput> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectCharacterCardFileKind(file, bytes);
  if (kind === null) throw new CharacterCardFileError("只支持 JSON 或 PNG 角色卡");
  if (kind === "png") {
    if (!isPngBytes(bytes)) throw new CharacterCardFileError("PNG 文件无效");
    return { kind: "png", pngBase64: stripDataUrlPrefix(bytesToBase64(bytes)) };
  }
  let card: unknown;
  try {
    card = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new CharacterCardFileError("角色卡 JSON 解析失败");
  }
  return { kind: "json", card };
}

export function characterCardFileName(name: string, format: CharacterCardExportFormat): string {
  const safeName =
    name.replace(INVALID_FILENAME_CHARACTERS, "").replace(CONTROL_CHARACTERS, "").trim() ||
    "character";
  return `${safeName}-${format}.json`;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
