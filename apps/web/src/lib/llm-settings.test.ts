import type { LlmSettingsDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  baseUrlPlaceholder,
  formValuesFromSettings,
  llmSettingsSourceLabel,
  toSaveLlmSettingsInput,
  validateLlmSettingsForm,
  type LlmSettingsFormValues,
} from "./llm-settings.ts";

const OPENAI_FORM: LlmSettingsFormValues = {
  provider: "openai-compatible",
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  apiKey: "",
};

function form(patch: Partial<LlmSettingsFormValues>): LlmSettingsFormValues {
  return { ...OPENAI_FORM, ...patch };
}

const USER_SETTINGS: LlmSettingsDto = {
  provider: "openai-compatible",
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  hasApiKey: true,
  apiKeyHint: "…1234",
  source: "user",
  updatedAt: "2026-11-14T12:00:00.000Z",
};

describe("validateLlmSettingsForm", () => {
  it("接受 https 远程 Base URL", () => {
    expect(validateLlmSettingsForm(OPENAI_FORM)).toBeNull();
  });

  it("接受 localhost 与 127.0.0.1 的 http 地址", () => {
    expect(validateLlmSettingsForm(form({ baseUrl: "http://localhost:8000/v1" }))).toBeNull();
    expect(validateLlmSettingsForm(form({ baseUrl: "http://127.0.0.1:8000/v1" }))).toBeNull();
  });

  it("拒绝远程 http 地址", () => {
    expect(validateLlmSettingsForm(form({ baseUrl: "http://api.deepseek.com/v1" }))).toBe(
      "远程地址必须使用 HTTPS",
    );
  });

  it("拒绝非法 URL 与非 http 协议", () => {
    expect(validateLlmSettingsForm(form({ baseUrl: "not a url" }))).toBe("Base URL 不是合法地址");
    expect(validateLlmSettingsForm(form({ baseUrl: "ftp://example.com" }))).toBe(
      "Base URL 只支持 http/https",
    );
  });

  it("openai-compatible 缺少 Base URL 时提示填写", () => {
    expect(validateLlmSettingsForm(form({ baseUrl: "  " }))).toBe("填写 Base URL");
  });

  it("ollama 允许留空 Base URL 使用本地默认值", () => {
    expect(validateLlmSettingsForm(form({ provider: "ollama", baseUrl: "" }))).toBeNull();
  });

  it("fake provider 不校验 Base URL，但模型名必填", () => {
    expect(
      validateLlmSettingsForm(form({ provider: "fake", baseUrl: "http://remote.example.com" })),
    ).toBeNull();
    expect(validateLlmSettingsForm(form({ model: "   " }))).toBe("填写模型名称");
  });
});

describe("toSaveLlmSettingsInput", () => {
  it("输入 key 时提交 apiKey", () => {
    expect(toSaveLlmSettingsInput(form({ apiKey: "  sk-abc  " }))).toEqual({
      provider: "openai-compatible",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      apiKey: "sk-abc",
    });
  });

  it("留空 key 时省略 apiKey 以沿用已保存密钥", () => {
    expect(toSaveLlmSettingsInput(form({ apiKey: "   " }))).toEqual({
      provider: "openai-compatible",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
    });
  });

  it("fake provider 省略 Base URL 与 API Key", () => {
    expect(
      toSaveLlmSettingsInput(
        form({ provider: "fake", baseUrl: "https://ignored.example.com", apiKey: "sk-x" }),
      ),
    ).toEqual({ provider: "fake", model: "deepseek-chat" });
  });

  it("ollama 留空 Base URL 时省略该字段", () => {
    expect(toSaveLlmSettingsInput(form({ provider: "ollama", baseUrl: "" }))).toEqual({
      provider: "ollama",
      model: "deepseek-chat",
    });
  });
});

describe("formValuesFromSettings", () => {
  it("从用户设置填充并清空 key 输入", () => {
    expect(formValuesFromSettings(USER_SETTINGS)).toEqual({
      provider: "openai-compatible",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      apiKey: "",
    });
  });

  it("服务端默认的 null baseUrl 转为空字符串", () => {
    expect(
      formValuesFromSettings({
        ...USER_SETTINGS,
        baseUrl: null,
        source: "server-default",
        hasApiKey: false,
        apiKeyHint: null,
        updatedAt: null,
      }).baseUrl,
    ).toBe("");
  });
});

describe("llmSettingsSourceLabel", () => {
  it("区分服务端默认与已保存密钥", () => {
    expect(llmSettingsSourceLabel(USER_SETTINGS)).toBe("已保存 …1234");
    expect(
      llmSettingsSourceLabel({
        ...USER_SETTINGS,
        source: "server-default",
        hasApiKey: false,
        apiKeyHint: null,
      }),
    ).toBe("使用服务端默认配置");
    expect(llmSettingsSourceLabel({ ...USER_SETTINGS, hasApiKey: false, apiKeyHint: null })).toBe(
      "已保存",
    );
  });
});

describe("baseUrlPlaceholder", () => {
  it("按 provider 给出不同占位符", () => {
    expect(baseUrlPlaceholder("openai-compatible")).toBe("https://api.deepseek.com/v1");
    expect(baseUrlPlaceholder("ollama")).toBe("http://127.0.0.1:11434/v1");
  });
});
