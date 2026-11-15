import type { LlmProvider } from "@secho/contracts";
import type {
  AttributeDefinition,
  AttributeWeights,
  PersonaEditInput,
  PersonaEditResult,
} from "@secho/contracts";
import { compilePersona } from "@secho/attributes";
import { ChatServiceError } from "./errors.ts";
import type { CharacterRepository } from "./ports.ts";
import type { LlmProviderResolver } from "./ports.ts";

export type PersonaEditErrorCode = "invalid_instruction" | "llm_failed";

export class PersonaEditError extends Error {
  readonly code: PersonaEditErrorCode;

  constructor(code: PersonaEditErrorCode, message: string) {
    super(message);
    this.name = "PersonaEditError";
    this.code = code;
  }
}

export interface PersonaEditDependencies {
  characters: CharacterRepository;
  llmResolver: LlmProviderResolver;
  attributeDefinitions: AttributeDefinition[];
}

interface RawPatch {
  attributeId: string;
  weight: number;
  reason: string;
}

const MAX_PATCHES = 16;
const MAX_PATCH_OUTPUT_TOKENS = 1600;

function extractPatches(text: string): RawPatch[] | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const value = (parsed as { patches?: unknown }).patches;
  if (!Array.isArray(value)) return null;
  const patches: RawPatch[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as { attributeId?: unknown; weight?: unknown; reason?: unknown };
    if (typeof record.attributeId !== "string") continue;
    const weight =
      typeof record.weight === "number" ? Math.round(record.weight) : Number(record.weight);
    if (!Number.isFinite(weight)) continue;
    patches.push({
      attributeId: record.attributeId.trim(),
      weight: Math.min(100, Math.max(0, weight)),
      reason: typeof record.reason === "string" ? record.reason.trim().slice(0, 120) : "",
    });
    if (patches.length >= MAX_PATCHES) break;
  }
  return patches;
}

function buildSystemPrompt(): string {
  return [
    "你是角色人格编辑助手。用户会用自然语言要求调整角色属性权重。",
    '输出要求：只输出一个 JSON 对象，不要输出 markdown 或解释；格式为 {"patches":[{"attributeId":"...","weight":0,"reason":"..."}]}。',
    `规则：只修改用户要求涉及的属性，未提及的属性保持不变；可以同时调整多个类别或多个属性，最多返回 ${MAX_PATCHES} 条；当前未启用的属性（权重 0）也可以调整为正数来启用；weight 是 0-100 的整数（0 表示停用该属性）；只能使用给定列表里的 attributeId，禁止编造；reason 用一句中文说明原因。`,
    '如果用户的要求与现有属性都对不上，返回 {"patches":[]}。',
  ].join("\n");
}

export class PersonaEditService {
  private readonly deps: PersonaEditDependencies;

  constructor(deps: PersonaEditDependencies) {
    this.deps = deps;
  }

  async suggest(
    ownerId: string,
    characterId: string,
    input: PersonaEditInput,
  ): Promise<PersonaEditResult> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const currentWeights = character.currentVersion.attributeWeights;
    const catalog = this.deps.attributeDefinitions
      .map((definition) => {
        const weight = currentWeights[definition.id]?.weight ?? 0;
        return `- ${definition.id}（${definition.names.zh}，${definition.category}）：当前 ${weight}`;
      })
      .join("\n");
    const runtime = await this.deps.llmResolver.resolve(ownerId);
    let text: string;
    try {
      const result = await runtime.provider.generateText({
        model: runtime.model,
        system: buildSystemPrompt(),
        messages: [
          {
            role: "user",
            content: `调整要求：${input.instruction}\n\n可用属性：\n${catalog}`,
          },
        ],
        temperature: 0.2,
        maxOutputTokens: MAX_PATCH_OUTPUT_TOKENS,
      });
      text = result.text;
    } catch {
      throw new PersonaEditError("llm_failed", "模型调用失败，请稍后重试");
    }
    const rawPatches = extractPatches(text);
    if (rawPatches === null)
      throw new PersonaEditError("invalid_instruction", "模型无法解析这条调整指令，请换一种说法");
    const byId = new Map(this.deps.attributeDefinitions.map((item) => [item.id, item]));
    const applied = new Map<string, { weight: number; reason: string }>();
    for (const patch of rawPatches) {
      if (!byId.has(patch.attributeId)) continue;
      applied.set(patch.attributeId, { weight: patch.weight, reason: patch.reason });
    }
    if (applied.size === 0)
      throw new PersonaEditError("invalid_instruction", "没有识别到需要调整的属性，请换一种说法");
    const patchedWeights: AttributeWeights = { ...currentWeights };
    const patches: PersonaEditResult["patches"] = [];
    for (const [attributeId, value] of applied) {
      const definition = byId.get(attributeId);
      if (!definition) continue;
      const beforeWeight = currentWeights[attributeId]?.weight ?? 0;
      patchedWeights[attributeId] = {
        weight: value.weight,
        locked: currentWeights[attributeId]?.locked ?? false,
      };
      patches.push({
        attributeId,
        name: definition.names.zh,
        beforeWeight,
        afterWeight: value.weight,
        reason: value.reason,
      });
    }
    patches.sort((left, right) => left.attributeId.localeCompare(right.attributeId));
    const attributePlan = compilePersona({
      weights: patchedWeights,
      definitions: this.deps.attributeDefinitions,
    });
    return { patches, attributePlan };
  }
}

export type PersonaEditProvider = LlmProvider;
