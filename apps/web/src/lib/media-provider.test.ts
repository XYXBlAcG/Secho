import type { ComfyMapping, MediaProviderConfigDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  EMPTY_MEDIA_PROVIDER_FORM,
  activeMediaProvider,
  buildCreateMediaProviderInput,
  buildUpdateMediaProviderInput,
  mappingSummary,
  mediaProviderFormFromConfig,
  parseWorkflowJson,
  validateBaseUrl,
  type MediaProviderFormValues,
} from "./media-provider.ts";

const MAPPING: ComfyMapping = {
  promptNodeId: "6",
  promptInput: "text",
  negativeNodeId: "7",
  negativeInput: "text",
  seedNodeId: "3",
  seedInput: "seed",
  widthNodeId: "5",
  widthInput: "width",
  heightNodeId: "5",
  heightInput: "height",
};

const WORKFLOW = {
  "3": { class_type: "KSampler", inputs: { seed: 1 } },
  "6": { class_type: "CLIPTextEncode", inputs: { text: "" } },
};

function provider(overrides: Partial<MediaProviderConfigDto> = {}): MediaProviderConfigDto {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "家用 ComfyUI",
    kind: "comfyui",
    baseUrl: "http://192.168.1.50:8188",
    hasApiKey: false,
    apiKeyHint: null,
    isActive: true,
    workflow: WORKFLOW,
    mapping: MAPPING,
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T10:00:00.000Z",
    ...overrides,
  };
}

function form(overrides: Partial<MediaProviderFormValues> = {}): MediaProviderFormValues {
  return {
    name: "家用 ComfyUI",
    baseUrl: "http://192.168.1.50:8188",
    apiKey: "",
    clearApiKey: false,
    workflowJson: JSON.stringify(WORKFLOW),
    mapping: { ...MAPPING },
    ...overrides,
  };
}

describe("parseWorkflowJson", () => {
  it("空白文本表示未配置工作流", () => {
    expect(parseWorkflowJson("   ")).toEqual({ ok: true, workflow: null });
  });

  it("解析对象形式的工作流", () => {
    expect(parseWorkflowJson(JSON.stringify(WORKFLOW))).toEqual({ ok: true, workflow: WORKFLOW });
  });

  it("解析失败返回格式错误", () => {
    expect(parseWorkflowJson("{")).toEqual({ ok: false, error: "工作流 JSON 格式不正确" });
  });

  it("拒绝数组与空对象", () => {
    expect(parseWorkflowJson("[]")).toEqual({
      ok: false,
      error: "工作流 JSON 必须是对象（ComfyUI API 格式）",
    });
    expect(parseWorkflowJson("{}")).toEqual({ ok: false, error: "工作流 JSON 不能为空对象" });
  });
});

describe("validateBaseUrl", () => {
  it("接受局域网 http 地址与 https 地址", () => {
    expect(validateBaseUrl("http://192.168.1.50:8188")).toBeNull();
    expect(validateBaseUrl(" https://comfy.example.com ")).toBeNull();
  });

  it("拒绝空值、非法地址与非 http 协议", () => {
    expect(validateBaseUrl("  ")).toBe("填写 Base URL");
    expect(validateBaseUrl("not a url")).toBe("Base URL 不是合法地址");
    expect(validateBaseUrl("ftp://192.168.1.50")).toBe("Base URL 只支持 http/https");
  });

  it("拒绝超长地址", () => {
    expect(validateBaseUrl(`http://example.com/${"a".repeat(600)}`)).toBe("Base URL 过长");
  });
});

describe("mediaProviderFormFromConfig", () => {
  it("编辑时回填名称、地址、工作流与映射，不填充已存密钥", () => {
    const values = mediaProviderFormFromConfig(provider({ hasApiKey: true, apiKeyHint: "…abcd" }));
    expect(values.name).toBe("家用 ComfyUI");
    expect(values.baseUrl).toBe("http://192.168.1.50:8188");
    expect(values.apiKey).toBe("");
    expect(values.clearApiKey).toBe(false);
    expect(parseWorkflowJson(values.workflowJson)).toEqual({ ok: true, workflow: WORKFLOW });
    expect(values.mapping).toEqual(MAPPING);
  });

  it("未配置工作流时文本为空", () => {
    expect(mediaProviderFormFromConfig(provider({ workflow: {} })).workflowJson).toBe("");
  });
});

describe("buildCreateMediaProviderInput", () => {
  it("转换完整表单并去除首尾空白", () => {
    const result = buildCreateMediaProviderInput(
      form({ name: " 家用 ", baseUrl: " http://192.168.1.50:8188 " }),
    );
    expect(result).toEqual({
      ok: true,
      input: {
        name: "家用",
        baseUrl: "http://192.168.1.50:8188",
        workflow: WORKFLOW,
        mapping: MAPPING,
      },
    });
  });

  it("未填密钥与工作流时省略对应字段", () => {
    const result = buildCreateMediaProviderInput(form({ workflowJson: "", apiKey: "  " }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).not.toHaveProperty("apiKey");
    expect(result.input).not.toHaveProperty("workflow");
  });

  it("只填密钥时包含 apiKey", () => {
    const result = buildCreateMediaProviderInput(form({ apiKey: " comfy-secret " }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.apiKey).toBe("comfy-secret");
  });

  it("校验名称、地址、工作流与节点映射", () => {
    expect(buildCreateMediaProviderInput(form({ name: " " }))).toEqual({
      ok: false,
      error: "填写配置名称",
    });
    expect(buildCreateMediaProviderInput(form({ name: "a".repeat(61) }))).toEqual({
      ok: false,
      error: "配置名称不能超过 60 字",
    });
    expect(buildCreateMediaProviderInput(form({ baseUrl: "" }))).toEqual({
      ok: false,
      error: "填写 Base URL",
    });
    expect(buildCreateMediaProviderInput(form({ workflowJson: "[1]" }))).toEqual({
      ok: false,
      error: "工作流 JSON 必须是对象（ComfyUI API 格式）",
    });
    expect(
      buildCreateMediaProviderInput(form({ mapping: { ...MAPPING, seedNodeId: "  " } })),
    ).toEqual({ ok: false, error: "请填写：seed 节点 ID" });
  });
});

describe("buildUpdateMediaProviderInput", () => {
  it("留空密钥表示保持原值", () => {
    const result = buildUpdateMediaProviderInput(form({ apiKey: "" }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).not.toHaveProperty("apiKey");
    expect(result.input.workflow).toEqual(WORKFLOW);
  });

  it("填写密钥时更新密钥", () => {
    const result = buildUpdateMediaProviderInput(form({ apiKey: "new-key" }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.apiKey).toBe("new-key");
  });

  it("勾选清除时提交 null", () => {
    const result = buildUpdateMediaProviderInput(form({ apiKey: "ignored", clearApiKey: true }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.apiKey).toBeNull();
  });

  it("沿用创建时的校验错误", () => {
    expect(buildUpdateMediaProviderInput(form({ baseUrl: "nope" }))).toEqual({
      ok: false,
      error: "Base URL 不是合法地址",
    });
  });
});

describe("mappingSummary", () => {
  it("汇总正向、负向、seed 与尺寸节点", () => {
    expect(mappingSummary(MAPPING)).toBe(
      "正向 6.text · 负向 7.text · seed 3.seed · 尺寸 5.width×5.height",
    );
  });
});

describe("activeMediaProvider", () => {
  it("返回激活配置，没有激活时返回 null", () => {
    const inactive = provider({ id: "00000000-0000-4000-8000-000000000002", isActive: false });
    expect(activeMediaProvider([inactive])).toBeNull();
    const active = provider();
    expect(activeMediaProvider([inactive, active])).toBe(active);
  });
});

describe("EMPTY_MEDIA_PROVIDER_FORM", () => {
  it("映射字段全部为空", () => {
    expect(Object.values(EMPTY_MEDIA_PROVIDER_FORM.mapping).every((value) => value === "")).toBe(
      true,
    );
  });
});
