import type { AttributeDefinition, AttributeSelection, PersonaPatchDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  applyPersonaPatches,
  buildCategoryViews,
  diffAttributeWeights,
  groupAttributeDefinitions,
  groupSelectionsByCategory,
  isDirty,
  readWeight,
  serializeWeights,
  weightsEqual,
  writeWeight,
} from "./persona.ts";

const labels: Record<string, string> = {
  appearance: "外貌",
  personality: "性格",
  relationship: "关系",
  speech: "语言",
  habit: "习惯",
  ability: "能力",
  background: "背景",
};

const budgets: Record<string, number> = {
  appearance: 15,
  personality: 40,
  relationship: 10,
  speech: 15,
  habit: 10,
  ability: 5,
  background: 5,
};

function definition(id: string, category: AttributeDefinition["category"]): AttributeDefinition {
  return {
    id,
    category,
    names: { zh: id },
    description: `${id} 描述`,
    fragments: { behavior: `${id} 行为` },
    bands: ["a", "b", "c", "d", "e"],
    conflicts: [],
    synergies: [],
    source: "test",
    version: 1,
  };
}

function selection(
  attributeId: string,
  category: AttributeSelection["category"],
  bandText: string,
): AttributeSelection {
  return {
    attributeId,
    category,
    name: attributeId,
    weight: 60,
    band: 2,
    bandText,
    behavior: "行为",
    speech: null,
    appearance: null,
  };
}

describe("权重读写", () => {
  it("缺省视为未启用", () => {
    expect(readWeight({}, "tsundere")).toEqual({ weight: 0, locked: false });
  });

  it("只更新目标属性且保留其它设置", () => {
    const weights = writeWeight({ tsundere: { weight: 40, locked: true } }, "gentle", {
      weight: 70,
    });
    expect(weights).toEqual({
      tsundere: { weight: 40, locked: true },
      gentle: { weight: 70, locked: false },
    });
  });

  it("锁定时保留权重", () => {
    const weights = writeWeight({ tsundere: { weight: 40, locked: false } }, "tsundere", {
      locked: true,
    });
    expect(weights.tsundere).toEqual({ weight: 40, locked: true });
  });
});

describe("权重比较", () => {
  it("缺省与零权重等价，脏值不受零权重锁定影响", () => {
    expect(weightsEqual({}, { tsundere: { weight: 0, locked: true } })).toBe(true);
    expect(isDirty({}, { tsundere: { weight: 0, locked: false } })).toBe(false);
  });

  it("权重变化或启用后的锁定变化都算脏", () => {
    expect(isDirty({ tsundere: { weight: 40, locked: false } }, {})).toBe(true);
    expect(
      isDirty(
        { tsundere: { weight: 40, locked: true } },
        { tsundere: { weight: 40, locked: false } },
      ),
    ).toBe(true);
  });

  it("相同启用设置与顺序无关", () => {
    const left = {
      tsundere: { weight: 40, locked: true },
      gentle: { weight: 20, locked: false },
    };
    const right = {
      gentle: { weight: 20, locked: false },
      tsundere: { weight: 40, locked: true },
    };
    expect(isDirty(left, right)).toBe(false);
  });
});

describe("权重序列化", () => {
  it("排序稳定并忽略未启用属性", () => {
    expect(
      serializeWeights({
        gentle: { weight: 20, locked: false },
        tsundere: { weight: 40, locked: true },
        ahoge: { weight: 0, locked: true },
      }),
    ).toBe(
      serializeWeights({
        tsundere: { weight: 40, locked: true },
        gentle: { weight: 20, locked: false },
      }),
    );
    expect(serializeWeights({ ahoge: { weight: 0, locked: true } })).toBe("[]");
  });
});

describe("分类视图", () => {
  const definitions = [
    definition("gentle", "personality"),
    definition("tsundere", "personality"),
    definition("silver_hair", "appearance"),
  ];

  it("按固定顺序输出分类、预算与已启用数量", () => {
    const views = buildCategoryViews(definitions, labels, budgets, {
      tsundere: { weight: 40, locked: false },
    });
    expect(views.map((view) => view.category)).toEqual([
      "personality",
      "speech",
      "appearance",
      "relationship",
      "habit",
      "ability",
      "background",
    ]);
    expect(views[0]).toEqual({
      category: "personality",
      label: "性格",
      budget: 40,
      activeCount: 1,
    });
    expect(views[2]).toEqual({
      category: "appearance",
      label: "外貌",
      budget: 15,
      activeCount: 0,
    });
  });
});

describe("按分类分组", () => {
  it("固定分类顺序、跳过空分类并保留组内顺序", () => {
    const groups = groupSelectionsByCategory(
      [
        selection("silver_hair", "appearance", "银发显眼"),
        selection("tsundere", "personality", "嘴上不认"),
        selection("gentle", "personality", "说话放轻"),
      ],
      labels,
    );
    expect(groups.map((group) => group.category)).toEqual(["personality", "appearance"]);
    expect(groups[0]?.label).toBe("性格");
    expect(groups[0]?.items.map((item) => item.name)).toEqual(["tsundere", "gentle"]);
    expect(groups[1]?.items.map((item) => item.bandText)).toEqual(["银发显眼"]);
  });

  it("缺少标签时回落到分类 id", () => {
    const groups = groupSelectionsByCategory([selection("ahoge", "appearance", "呆毛")], {});
    expect(groups[0]?.label).toBe("appearance");
  });
});

function patch(attributeId: string, afterWeight: number, beforeWeight = 0): PersonaPatchDto {
  return { attributeId, name: attributeId, beforeWeight, afterWeight, reason: "调整" };
}

describe("应用自然语言补丁", () => {
  it("按 afterWeight 合并进草稿并保留其它属性", () => {
    const weights = {
      tsundere: { weight: 40, locked: false },
      gentle: { weight: 20, locked: true },
    };
    expect(
      applyPersonaPatches(weights, [
        patch("tsundere", 80, 40),
        patch("gentle", 60, 20),
        patch("maid", 30),
      ]),
    ).toEqual({
      tsundere: { weight: 80, locked: false },
      gentle: { weight: 20, locked: true },
      maid: { weight: 30, locked: false },
    });
  });

  it("锁定的属性保持原值", () => {
    const next = applyPersonaPatches({ tsundere: { weight: 40, locked: true } }, [
      patch("tsundere", 90, 40),
    ]);
    expect(next).toEqual({ tsundere: { weight: 40, locked: true } });
  });

  it("空补丁保持草稿原样", () => {
    const weights = { tsundere: { weight: 40, locked: true } };
    expect(applyPersonaPatches(weights, [])).toEqual(weights);
  });

  it("应用后与已保存权重不同即为 dirty，相同则不是", () => {
    expect(isDirty(applyPersonaPatches({}, [patch("tsundere", 80)]), {})).toBe(true);
    expect(
      isDirty(
        applyPersonaPatches({ tsundere: { weight: 80, locked: false } }, [
          patch("tsundere", 80, 40),
        ]),
        { tsundere: { weight: 80, locked: false } },
      ),
    ).toBe(false);
  });
});

describe("版本权重差异", () => {
  const definitions = [
    { ...definition("gentle", "personality"), names: { zh: "温柔" } },
    { ...definition("tsundere", "personality"), names: { zh: "傲娇" } },
    { ...definition("silver_hair", "appearance"), names: { zh: "银发" } },
  ];

  it("只返回变化的属性，带中文名与增减", () => {
    expect(
      diffAttributeWeights(
        {
          gentle: { weight: 20, locked: false },
          tsundere: { weight: 40, locked: true },
        },
        {
          gentle: { weight: 20, locked: false },
          tsundere: { weight: 70, locked: true },
          silver_hair: { weight: 30, locked: false },
        },
        definitions,
      ),
    ).toEqual([
      { attributeId: "tsundere", name: "傲娇", beforeWeight: 40, afterWeight: 70, delta: 30 },
      { attributeId: "silver_hair", name: "银发", beforeWeight: 0, afterWeight: 30, delta: 30 },
    ]);
  });

  it("按属性目录顺序排序，未知属性排在最后", () => {
    const diffs = diffAttributeWeights(
      {
        tsundere: { weight: 10, locked: false },
        known_but_unlisted: { weight: 10, locked: false },
        gentle: { weight: 10, locked: false },
      },
      {
        tsundere: { weight: 60, locked: false },
        known_but_unlisted: { weight: 60, locked: false },
        gentle: { weight: 60, locked: false },
      },
      definitions,
    );
    expect(diffs.map((diff) => diff.attributeId)).toEqual([
      "gentle",
      "tsundere",
      "known_but_unlisted",
    ]);
  });

  it("无权重变化时返回空数组", () => {
    expect(
      diffAttributeWeights(
        { gentle: { weight: 20, locked: true } },
        { gentle: { weight: 20, locked: false } },
        definitions,
      ),
    ).toEqual([]);
  });

  it("缺失属性按零权重参与比较", () => {
    expect(
      diffAttributeWeights({}, { gentle: { weight: 25, locked: false } }, definitions),
    ).toEqual([
      { attributeId: "gentle", name: "温柔", beforeWeight: 0, afterWeight: 25, delta: 25 },
    ]);
  });
});

describe("属性父子分组", () => {
  it("按父属性分组并保留定义顺序", () => {
    const groups = groupAttributeDefinitions([
      { id: "animal_ears" },
      { id: "rabbit_ears", parent: "animal_ears" },
      { id: "gentle" },
      { id: "cat_ears", parent: "animal_ears" },
    ]);
    expect(
      groups.map((group) => [group.parent.id, group.children.map((child) => child.id)]),
    ).toEqual([
      ["animal_ears", ["rabbit_ears", "cat_ears"]],
      ["gentle", []],
    ]);
  });

  it("父属性缺失或自引用时按根属性展示", () => {
    const groups = groupAttributeDefinitions([
      { id: "orphan", parent: "missing" },
      { id: "self", parent: "self" },
    ]);
    expect(groups.map((group) => group.parent.id)).toEqual(["orphan", "self"]);
    expect(groups.every((group) => group.children.length === 0)).toBe(true);
  });

  it("子属性计入所属分类的启用计数", () => {
    const parent = definition("animal_ears", "appearance");
    const child = {
      ...definition("rabbit_ears", "appearance"),
      parent: "animal_ears",
    } as AttributeDefinition;
    const views = buildCategoryViews([parent, child], labels, budgets, {
      animal_ears: { weight: 0, locked: false },
      rabbit_ears: { weight: 60, locked: false },
    });
    expect(views.find((view) => view.category === "appearance")?.activeCount).toBe(1);
  });
});
