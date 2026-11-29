import type { CharacterVisualProfileDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  EMPTY_VISUAL_PROFILE_FORM,
  buildUpdateVisualProfileInput,
  isVisualProfileFormDirty,
  referenceImagePath,
  validateReferenceImageFile,
  validateSeedLock,
  visualProfileFormFromDto,
  type VisualProfileFormValues,
} from "./visual-profile.ts";

const CHARACTER_ID = "00000000-0000-4000-8000-000000000001";
const PROVIDER_ID = "00000000-0000-4000-8000-000000000002";

const PROFILE: CharacterVisualProfileDto = {
  characterId: CHARACTER_ID,
  appearancePrompt: "银发红瞳，黑色水手服",
  style: "动画质感",
  negativePrompt: "低清晰度",
  seedLock: 123456,
  providerId: PROVIDER_ID,
  updatedAt: "2026-11-30T10:00:00.000Z",
};

function form(overrides: Partial<VisualProfileFormValues> = {}): VisualProfileFormValues {
  return { ...visualProfileFormFromDto(PROFILE), ...overrides };
}

describe("visualProfileFormFromDto", () => {
  it("回填文本、种子与 Provider", () => {
    expect(visualProfileFormFromDto(PROFILE)).toEqual({
      appearancePrompt: "银发红瞳，黑色水手服",
      style: "动画质感",
      negativePrompt: "低清晰度",
      seedLock: "123456",
      providerId: PROVIDER_ID,
    });
  });

  it("空档案与随机种子映射为空字符串", () => {
    expect(
      visualProfileFormFromDto({
        appearancePrompt: "",
        style: "",
        negativePrompt: "",
        seedLock: null,
        providerId: null,
      }),
    ).toEqual(EMPTY_VISUAL_PROFILE_FORM);
  });
});

describe("validateSeedLock", () => {
  it("留空表示随机种子", () => {
    expect(validateSeedLock("")).toBeNull();
    expect(validateSeedLock("   ")).toBeNull();
  });

  it("接受 32 位无符号整数边界", () => {
    expect(validateSeedLock("0")).toBeNull();
    expect(validateSeedLock("4294967295")).toBeNull();
  });

  it("拒绝非整数与越界值", () => {
    const message = "种子必须是 0 到 4294967295 的整数";
    expect(validateSeedLock("abc")).toBe(message);
    expect(validateSeedLock("-1")).toBe(message);
    expect(validateSeedLock("1.5")).toBe(message);
    expect(validateSeedLock("4294967296")).toBe(message);
    expect(validateSeedLock("99999999999999999999")).toBe(message);
  });
});

describe("isVisualProfileFormDirty", () => {
  it("未修改与仅首尾空白差异视为未变", () => {
    expect(isVisualProfileFormDirty(form(), PROFILE)).toBe(false);
    expect(isVisualProfileFormDirty(form({ style: " 动画质感 " }), PROFILE)).toBe(false);
  });

  it("任一字段变化即为脏", () => {
    expect(isVisualProfileFormDirty(form({ appearancePrompt: "白发" }), PROFILE)).toBe(true);
    expect(isVisualProfileFormDirty(form({ seedLock: "" }), PROFILE)).toBe(true);
    expect(isVisualProfileFormDirty(form({ providerId: "" }), PROFILE)).toBe(true);
  });
});

describe("buildUpdateVisualProfileInput", () => {
  it("清空字段时提交空字符串与 null", () => {
    expect(buildUpdateVisualProfileInput(EMPTY_VISUAL_PROFILE_FORM)).toEqual({
      ok: true,
      input: {
        appearancePrompt: "",
        style: "",
        negativePrompt: "",
        seedLock: null,
        providerId: null,
      },
    });
  });

  it("转换带种子与 Provider 的表单", () => {
    expect(buildUpdateVisualProfileInput(form())).toEqual({
      ok: true,
      input: {
        appearancePrompt: "银发红瞳，黑色水手服",
        style: "动画质感",
        negativePrompt: "低清晰度",
        seedLock: 123456,
        providerId: PROVIDER_ID,
      },
    });
  });

  it("校验种子、超长文本与 Provider 格式", () => {
    expect(buildUpdateVisualProfileInput(form({ seedLock: "abc" }))).toEqual({
      ok: false,
      error: "种子必须是 0 到 4294967295 的整数",
    });
    expect(buildUpdateVisualProfileInput(form({ appearancePrompt: "a".repeat(4001) }))).toEqual({
      ok: false,
      error: "外观 Prompt 不能超过 4000 字",
    });
    expect(buildUpdateVisualProfileInput(form({ style: "a".repeat(2001) }))).toEqual({
      ok: false,
      error: "风格不能超过 2000 字",
    });
    expect(buildUpdateVisualProfileInput(form({ negativePrompt: "a".repeat(4001) }))).toEqual({
      ok: false,
      error: "负向 Prompt 不能超过 4000 字",
    });
    expect(buildUpdateVisualProfileInput(form({ providerId: "not-a-uuid" })).ok).toBe(false);
  });
});

describe("validateReferenceImageFile", () => {
  it("接受 8 张以内的 JPEG/PNG/WebP", () => {
    expect(validateReferenceImageFile({ type: "image/png", size: 1024 }, 0)).toBeNull();
    expect(validateReferenceImageFile({ type: "image/webp", size: 1024 }, 7)).toBeNull();
  });

  it("超过 8 张时拒绝", () => {
    expect(validateReferenceImageFile({ type: "image/png", size: 1024 }, 8)).toBe(
      "参考图最多 8 张",
    );
  });

  it("拒绝不支持的类型、空文件与超过 10MB", () => {
    expect(validateReferenceImageFile({ type: "image/gif", size: 1024 }, 0)).toBe(
      "请选择 JPEG、PNG 或 WebP 图片",
    );
    expect(validateReferenceImageFile({ type: "image/png", size: 0 }, 0)).toBe("图片不能为空");
    expect(validateReferenceImageFile({ type: "image/png", size: 10 * 1024 * 1024 + 1 }, 0)).toBe(
      "参考图不能超过 10MB",
    );
  });
});

describe("referenceImagePath", () => {
  it("拼接同源参考图地址", () => {
    expect(referenceImagePath(CHARACTER_ID, PROVIDER_ID)).toBe(
      `/api/characters/${CHARACTER_ID}/reference-images/${PROVIDER_ID}`,
    );
  });
});
