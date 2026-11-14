import type { AttributeWeights } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  bytesToBase64,
  characterCardFileName,
  detectCharacterCardFileKind,
  mergeImportedAttributeWeights,
  readCharacterCardFile,
  readCharacterImportNavigationState,
  stripDataUrlPrefix,
  toCharacterImportNavigationState,
  type CharacterImportNavigationState,
} from "./character-card.ts";
import { isDirty } from "./persona.ts";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const JSON_BYTES = new TextEncoder().encode(
  JSON.stringify({ name: "雪乃", tags: ["傲娇", "银发"], description: "银发傲娇" }),
);

describe("detectCharacterCardFileKind", () => {
  it("优先按扩展名识别", () => {
    expect(detectCharacterCardFileKind({ name: "card.json", type: "" }, PNG_BYTES)).toBe("json");
    expect(detectCharacterCardFileKind({ name: "card.png", type: "" }, JSON_BYTES)).toBe("png");
  });

  it("扩展名缺失时按 MIME 识别", () => {
    expect(
      detectCharacterCardFileKind({ name: "card", type: "application/json" }, JSON_BYTES),
    ).toBe("json");
    expect(detectCharacterCardFileKind({ name: "card", type: "image/png" }, PNG_BYTES)).toBe("png");
  });

  it("扩展名与 MIME 都缺失时按字节头识别", () => {
    expect(detectCharacterCardFileKind({ name: "card", type: "" }, PNG_BYTES)).toBe("png");
    expect(detectCharacterCardFileKind({ name: "card", type: "" }, JSON_BYTES)).toBe("json");
    expect(
      detectCharacterCardFileKind(
        { name: "card", type: "" },
        new TextEncoder().encode("  \n [1, 2]"),
      ),
    ).toBe("json");
  });

  it("无法识别的内容返回 null", () => {
    expect(
      detectCharacterCardFileKind(
        { name: "notes.txt", type: "text/plain" },
        new TextEncoder().encode("hello"),
      ),
    ).toBeNull();
  });
});

function base64Of(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

describe("bytesToBase64 / stripDataUrlPrefix", () => {
  it("编码为纯 base64 且不含 data URL 前缀", () => {
    expect(bytesToBase64(PNG_BYTES)).toBe(base64Of(PNG_BYTES));
    expect(bytesToBase64(PNG_BYTES)).not.toContain("data:");
  });

  it("去掉 data URL 前缀", () => {
    expect(stripDataUrlPrefix("data:image/png;base64,iVBORw0KGgo=")).toBe("iVBORw0KGgo=");
    expect(stripDataUrlPrefix("iVBORw0KGgo=")).toBe("iVBORw0KGgo=");
  });
});

describe("readCharacterCardFile", () => {
  it("解析 JSON 角色卡为 card 输入", async () => {
    const file = new File([JSON_BYTES], "雪乃.json", { type: "application/json" });
    const input = await readCharacterCardFile(file);
    expect(input.kind).toBe("json");
    if (input.kind !== "json") throw new Error("unexpected kind");
    expect(input.card).toMatchObject({ name: "雪乃", tags: ["傲娇", "银发"] });
  });

  it("JSON 解析失败给出提示", async () => {
    const file = new File(["not json"], "broken.json", { type: "application/json" });
    await expect(readCharacterCardFile(file)).rejects.toThrow("角色卡 JSON 解析失败");
  });

  it("不支持的扩展名给出提示", async () => {
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    await expect(readCharacterCardFile(file)).rejects.toThrow("只支持 JSON 或 PNG 角色卡");
  });

  it("PNG 转为无前缀 base64", async () => {
    const file = new File([PNG_BYTES], "card.png", { type: "image/png" });
    const input = await readCharacterCardFile(file);
    expect(input).toEqual({ kind: "png", pngBase64: base64Of(PNG_BYTES) });
  });
});

describe("mergeImportedAttributeWeights", () => {
  const current: AttributeWeights = {
    a: { weight: 20, locked: true },
    b: { weight: 10, locked: false },
  };
  const suggested: AttributeWeights = {
    a: { weight: 85, locked: false },
    c: { weight: 60, locked: false },
  };

  it("推荐权重覆盖同 id 的当前权重并保留其他属性", () => {
    expect(mergeImportedAttributeWeights(current, suggested)).toEqual({
      a: { weight: 85, locked: false },
      b: { weight: 10, locked: false },
      c: { weight: 60, locked: false },
    });
  });

  it("覆盖后相对当前版本为 dirty", () => {
    expect(isDirty(mergeImportedAttributeWeights(current, suggested), current)).toBe(true);
    expect(isDirty(mergeImportedAttributeWeights(current, {}), current)).toBe(false);
  });
});

describe("characterCardFileName", () => {
  it("使用角色名与导出格式命名", () => {
    expect(characterCardFileName("雪乃", "v2")).toBe("雪乃-v2.json");
    expect(characterCardFileName("雪乃", "v3")).toBe("雪乃-v3.json");
  });

  it("清理路径分隔符与控制字符并为空名兜底", () => {
    expect(characterCardFileName("a/b:c", "v3")).toBe("abc-v3.json");
    expect(characterCardFileName("a\u0000b", "v2")).toBe("ab-v2.json");
    expect(characterCardFileName("   ", "v2")).toBe("character-v2.json");
  });
});

describe("character import navigation state", () => {
  it("从导入结果构造可传递的 state", () => {
    const state = toCharacterImportNavigationState({
      suggestedAttributeWeights: { tsundere: { weight: 85, locked: false } },
      warnings: ["未知装饰器已忽略"],
    });
    expect(state.suggestedAttributeWeights).toEqual({ tsundere: { weight: 85, locked: false } });
    expect(state.warnings).toEqual(["未知装饰器已忽略"]);
  });

  it("校验缺失历史 state", () => {
    expect(readCharacterImportNavigationState(undefined)).toBeNull();
    expect(readCharacterImportNavigationState({ warnings: [] })).toBeNull();
    expect(
      readCharacterImportNavigationState({
        suggestedAttributeWeights: { tsundere: { weight: 200, locked: false } },
      }),
    ).toBeNull();
  });

  it("解析合法 state 并过滤非字符串 warning", () => {
    const state: CharacterImportNavigationState | null = readCharacterImportNavigationState({
      suggestedAttributeWeights: { tsundere: { weight: 85, locked: false } },
      warnings: ["标题过长已截断", 42],
    });
    expect(state).toEqual({
      suggestedAttributeWeights: { tsundere: { weight: 85, locked: false } },
      warnings: ["标题过长已截断"],
    });
  });
});
