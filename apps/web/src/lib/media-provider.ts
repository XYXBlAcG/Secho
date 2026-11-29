import {
  comfyMappingSchema,
  createMediaProviderConfigInputSchema,
  updateMediaProviderConfigInputSchema,
  type ComfyMapping,
  type CreateMediaProviderConfigInput,
  type MediaProviderConfigDto,
  type UpdateMediaProviderConfigInput,
} from "@secho/contracts";

export const MEDIA_PROVIDER_NAME_MAX_LENGTH = 60;
export const MEDIA_PROVIDER_BASE_URL_MAX_LENGTH = 500;
export const COMFY_MAPPING_FIELD_MAX_LENGTH = 120;
export const COMFYUI_BASE_URL_PLACEHOLDER = "http://192.168.1.50:8188";
export const WORKFLOW_PLACEHOLDER = "粘贴 ComfyUI「Save (API Format)」导出的工作流 JSON";

export type ComfyMappingFormValues = Record<keyof ComfyMapping, string>;

export const COMFY_MAPPING_FIELD_LABELS: Record<keyof ComfyMapping, string> = {
  promptNodeId: "正向节点 ID",
  promptInput: "正向输入名",
  negativeNodeId: "负向节点 ID",
  negativeInput: "负向输入名",
  seedNodeId: "seed 节点 ID",
  seedInput: "seed 输入名",
  widthNodeId: "宽度节点 ID",
  widthInput: "宽度输入名",
  heightNodeId: "高度节点 ID",
  heightInput: "高度输入名",
};

export const COMFY_MAPPING_FIELD_ORDER: readonly (keyof ComfyMapping)[] = [
  "promptNodeId",
  "promptInput",
  "negativeNodeId",
  "negativeInput",
  "seedNodeId",
  "seedInput",
  "widthNodeId",
  "widthInput",
  "heightNodeId",
  "heightInput",
];

export interface MediaProviderFormValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  clearApiKey: boolean;
  workflowJson: string;
  mapping: ComfyMappingFormValues;
}

export const EMPTY_COMFY_MAPPING_FORM: ComfyMappingFormValues = {
  promptNodeId: "",
  promptInput: "",
  negativeNodeId: "",
  negativeInput: "",
  seedNodeId: "",
  seedInput: "",
  widthNodeId: "",
  widthInput: "",
  heightNodeId: "",
  heightInput: "",
};

export const EMPTY_MEDIA_PROVIDER_FORM: MediaProviderFormValues = {
  name: "",
  baseUrl: "",
  apiKey: "",
  clearApiKey: false,
  workflowJson: "",
  mapping: EMPTY_COMFY_MAPPING_FORM,
};

export function mediaProviderFormFromConfig(
  config: Pick<MediaProviderConfigDto, "name" | "baseUrl" | "workflow" | "mapping">,
): MediaProviderFormValues {
  const hasWorkflow = Object.keys(config.workflow).length > 0;
  return {
    name: config.name,
    baseUrl: config.baseUrl,
    apiKey: "",
    clearApiKey: false,
    workflowJson: hasWorkflow ? JSON.stringify(config.workflow, null, 2) : "",
    mapping: { ...config.mapping },
  };
}

export type WorkflowParseResult =
  { ok: true; workflow: Record<string, unknown> | null } | { ok: false; error: string };

export function parseWorkflowJson(text: string): WorkflowParseResult {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: true, workflow: null };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: "工作流 JSON 格式不正确" };
  }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return { ok: false, error: "工作流 JSON 必须是对象（ComfyUI API 格式）" };
  const workflow = value as Record<string, unknown>;
  if (Object.keys(workflow).length === 0) return { ok: false, error: "工作流 JSON 不能为空对象" };
  return { ok: true, workflow };
}

export function validateBaseUrl(raw: string): string | null {
  const baseUrl = raw.trim();
  if (baseUrl.length === 0) return "填写 Base URL";
  if (baseUrl.length > MEDIA_PROVIDER_BASE_URL_MAX_LENGTH) return "Base URL 过长";
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return "Base URL 不是合法地址";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "Base URL 只支持 http/https";
  return null;
}

export type MediaProviderBuildResult<T> = { ok: true; input: T } | { ok: false; error: string };

interface MediaProviderCore {
  name: string;
  baseUrl: string;
  workflow: Record<string, unknown> | null;
  mapping: ComfyMapping;
}

function buildProviderCore(
  values: MediaProviderFormValues,
): { ok: true; core: MediaProviderCore } | { ok: false; error: string } {
  const name = values.name.trim();
  if (name.length === 0) return { ok: false, error: "填写配置名称" };
  if (name.length > MEDIA_PROVIDER_NAME_MAX_LENGTH)
    return { ok: false, error: `配置名称不能超过 ${MEDIA_PROVIDER_NAME_MAX_LENGTH} 字` };
  const baseUrlError = validateBaseUrl(values.baseUrl);
  if (baseUrlError !== null) return { ok: false, error: baseUrlError };
  const workflow = parseWorkflowJson(values.workflowJson);
  if (!workflow.ok) return workflow;
  const mapping = {} as ComfyMapping;
  for (const field of COMFY_MAPPING_FIELD_ORDER) {
    const value = values.mapping[field].trim();
    if (value.length === 0)
      return { ok: false, error: `请填写：${COMFY_MAPPING_FIELD_LABELS[field]}` };
    if (value.length > COMFY_MAPPING_FIELD_MAX_LENGTH)
      return {
        ok: false,
        error: `${COMFY_MAPPING_FIELD_LABELS[field]}不能超过 ${COMFY_MAPPING_FIELD_MAX_LENGTH} 字`,
      };
    mapping[field] = value;
  }
  const parsed = comfyMappingSchema.safeParse(mapping);
  if (!parsed.success) return { ok: false, error: "节点映射格式不正确" };
  return {
    ok: true,
    core: {
      name,
      baseUrl: values.baseUrl.trim(),
      workflow: workflow.workflow,
      mapping: parsed.data,
    },
  };
}

export function buildCreateMediaProviderInput(
  values: MediaProviderFormValues,
): MediaProviderBuildResult<CreateMediaProviderConfigInput> {
  const core = buildProviderCore(values);
  if (!core.ok) return core;
  const apiKey = values.apiKey.trim();
  const parsed = createMediaProviderConfigInputSchema.safeParse({
    name: core.core.name,
    baseUrl: core.core.baseUrl,
    ...(apiKey.length > 0 ? { apiKey } : {}),
    ...(core.core.workflow === null ? {} : { workflow: core.core.workflow }),
    mapping: core.core.mapping,
  });
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "配置格式不正确" };
  return { ok: true, input: parsed.data };
}

export function buildUpdateMediaProviderInput(
  values: MediaProviderFormValues,
): MediaProviderBuildResult<UpdateMediaProviderConfigInput> {
  const core = buildProviderCore(values);
  if (!core.ok) return core;
  const apiKey = values.apiKey.trim();
  const apiKeyInput = values.clearApiKey ? { apiKey: null } : apiKey.length > 0 ? { apiKey } : {};
  const parsed = updateMediaProviderConfigInputSchema.safeParse({
    name: core.core.name,
    baseUrl: core.core.baseUrl,
    ...apiKeyInput,
    ...(core.core.workflow === null ? {} : { workflow: core.core.workflow }),
    mapping: core.core.mapping,
  });
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "配置格式不正确" };
  return { ok: true, input: parsed.data };
}

export function mappingSummary(mapping: ComfyMapping): string {
  return [
    `正向 ${mapping.promptNodeId}.${mapping.promptInput}`,
    `负向 ${mapping.negativeNodeId}.${mapping.negativeInput}`,
    `seed ${mapping.seedNodeId}.${mapping.seedInput}`,
    `尺寸 ${mapping.widthNodeId}.${mapping.widthInput}×${mapping.heightNodeId}.${mapping.heightInput}`,
  ].join(" · ");
}

export function activeMediaProvider(
  providers: readonly MediaProviderConfigDto[],
): MediaProviderConfigDto | null {
  return providers.find((provider) => provider.isActive) ?? null;
}
