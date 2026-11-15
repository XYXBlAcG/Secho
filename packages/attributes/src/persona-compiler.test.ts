import { describe, expect, it } from "vitest";
import { computeAttributePlanHash } from "@secho/contracts";
import type { AttributeCategory, AttributeDefinition, AttributeWeights } from "@secho/contracts";
import {
  ATTRIBUTE_CATEGORY_LABELS,
  ATTRIBUTE_RENDER_ORDER,
  DEFAULT_CATEGORY_BUDGETS,
  DEFAULT_MAX_ATTRIBUTES,
  PERSONA_TEMPLATE_VERSION,
} from "./budgets.ts";
import { compilePersona, validateAttributeDefinitions } from "./persona-compiler.ts";

interface DefinitionInput {
  id: string;
  category?: AttributeCategory;
  parent?: string;
  conflicts?: AttributeDefinition["conflicts"];
  synergies?: string[];
}

function createDefinition(input: DefinitionInput): AttributeDefinition {
  return {
    id: input.id,
    category: input.category ?? "personality",
    ...(input.parent === undefined ? {} : { parent: input.parent }),
    names: { zh: `名${input.id}` },
    description: `描述${input.id}`,
    fragments: { behavior: `行为${input.id}` },
    bands: [`${input.id}-0`, `${input.id}-1`, `${input.id}-2`, `${input.id}-3`, `${input.id}-4`],
    conflicts: input.conflicts ?? [],
    synergies: input.synergies ?? [],
    source: "test",
    version: 1,
  };
}

function createWeights(entries: Array<[string, number, boolean?]>): AttributeWeights {
  const weights: AttributeWeights = {};
  for (const [attributeId, weight, locked = false] of entries) {
    weights[attributeId] = { weight, locked };
  }
  return weights;
}

function selectIds(plan: ReturnType<typeof compilePersona>): string[] {
  return plan.selections.map((selection) => selection.attributeId);
}

describe("budget constants", () => {
  it("exposes the single source of truth for persona budgets and ordering", () => {
    expect(PERSONA_TEMPLATE_VERSION).toBe("persona-v1");
    expect(DEFAULT_MAX_ATTRIBUTES).toBe(30);
    expect(DEFAULT_CATEGORY_BUDGETS).toEqual({
      personality: 40,
      speech: 15,
      appearance: 15,
      relationship: 10,
      habit: 10,
      ability: 5,
      background: 5,
    });
    expect(ATTRIBUTE_CATEGORY_LABELS).toEqual({
      appearance: "外貌",
      personality: "性格",
      relationship: "关系",
      speech: "语言",
      habit: "习惯",
      ability: "能力",
      background: "背景",
    });
    expect(ATTRIBUTE_RENDER_ORDER).toEqual([
      "background",
      "personality",
      "speech",
      "appearance",
      "relationship",
      "habit",
      "ability",
    ]);
  });
});

describe("compilePersona band mapping", () => {
  it("maps every weight to its five-band boundary", () => {
    const definition = createDefinition({ id: "band_probe" });
    const cases: Array<[number, number]> = [
      [1, 0],
      [20, 0],
      [21, 1],
      [40, 1],
      [41, 2],
      [60, 2],
      [61, 3],
      [80, 3],
      [81, 4],
      [100, 4],
    ];
    for (const [weight, band] of cases) {
      const plan = compilePersona({
        weights: createWeights([["band_probe", weight]]),
        definitions: [definition],
      });
      expect(plan.selections).toHaveLength(1);
      expect(plan.selections[0]).toMatchObject({
        attributeId: "band_probe",
        weight,
        band,
        bandText: `band_probe-${band}`,
      });
    }
  });

  it("fills selection fields from the definition", () => {
    const definition: AttributeDefinition = {
      ...createDefinition({ id: "frag_a" }),
      names: { zh: "名字" },
      fragments: { behavior: "行为片段", speech: "语言片段" },
    };
    const plan = compilePersona({
      weights: createWeights([["frag_a", 55]]),
      definitions: [definition],
    });
    expect(plan.selections).toEqual([
      {
        attributeId: "frag_a",
        category: "personality",
        name: "名字",
        weight: 55,
        band: 2,
        bandText: "frag_a-2",
        behavior: "行为片段",
        speech: "语言片段",
        appearance: null,
      },
    ]);
  });

  it("ignores zero weights and ids without a definition", () => {
    const plan = compilePersona({
      weights: createWeights([
        ["band_probe", 0],
        ["missing_a", 50],
      ]),
      definitions: [createDefinition({ id: "band_probe" })],
    });
    expect(plan.selections).toEqual([]);
    expect(plan.dropped).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.synergies).toEqual([]);
  });
});

describe("compilePersona hard conflicts", () => {
  function createHardPair(): AttributeDefinition[] {
    return [
      createDefinition({
        id: "hard_a",
        conflicts: [{ target: "hard_b", kind: "hard", note: "共存会撕裂" }],
      }),
      createDefinition({
        id: "hard_b",
        conflicts: [{ target: "hard_a", kind: "hard", note: "反向声明" }],
      }),
    ];
  }

  it("keeps the heavier attribute and records the conflict once", () => {
    const plan = compilePersona({
      weights: createWeights([
        ["hard_a", 70],
        ["hard_b", 40],
      ]),
      definitions: createHardPair(),
    });
    expect(selectIds(plan)).toEqual(["hard_a"]);
    expect(plan.dropped).toEqual([{ attributeId: "hard_b", reason: "hard-conflict" }]);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]).toEqual({
      kind: "hard",
      attributes: ["hard_a", "hard_b"],
      kept: ["hard_a"],
      dropped: ["hard_b"],
      note: "共存会撕裂",
    });
  });

  it("breaks equal weights by id and marks the tie in the note", () => {
    const plan = compilePersona({
      weights: createWeights([
        ["hard_a", 50],
        ["hard_b", 50],
      ]),
      definitions: createHardPair(),
    });
    expect(selectIds(plan)).toEqual(["hard_a"]);
    expect(plan.dropped).toEqual([{ attributeId: "hard_b", reason: "hard-conflict" }]);
    expect(plan.conflicts[0]).toEqual({
      kind: "hard",
      attributes: ["hard_a", "hard_b"],
      kept: ["hard_a"],
      dropped: ["hard_b"],
      note: "共存会撕裂；权重并列，按 id 决定",
    });
  });

  it("orders conflicts and dropped entries deterministically", () => {
    const definitions = [
      ...createHardPair().slice(0, 1),
      ...createHardPair().slice(1),
      createDefinition({
        id: "hard_y",
        conflicts: [{ target: "hard_z", kind: "hard", note: "yz" }],
      }),
      createDefinition({
        id: "hard_z",
        conflicts: [{ target: "hard_y", kind: "hard", note: "yz" }],
      }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["hard_z", 80],
        ["hard_a", 70],
        ["hard_b", 60],
        ["hard_y", 90],
      ]),
      definitions,
    });
    expect(selectIds(plan)).toEqual(["hard_y", "hard_a"]);
    expect(plan.dropped).toEqual([
      { attributeId: "hard_b", reason: "hard-conflict" },
      { attributeId: "hard_z", reason: "hard-conflict" },
    ]);
    expect(plan.conflicts.map((conflict) => conflict.attributes)).toEqual([
      ["hard_a", "hard_b"],
      ["hard_y", "hard_z"],
    ]);
  });
});

describe("compilePersona soft conflicts", () => {
  it("keeps both attributes and lowers each band once", () => {
    const definitions = [
      createDefinition({
        id: "soft_a",
        conflicts: [{ target: "soft_b", kind: "soft", note: "傲娇不是刻薄" }],
      }),
      createDefinition({ id: "soft_b" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["soft_a", 45],
        ["soft_b", 25],
      ]),
      definitions,
    });
    expect(plan.selections).toEqual([
      expect.objectContaining({ attributeId: "soft_a", band: 1, bandText: "soft_a-1" }),
      expect.objectContaining({ attributeId: "soft_b", band: 0, bandText: "soft_b-0" }),
    ]);
    expect(plan.conflicts).toEqual([
      {
        kind: "soft",
        attributes: ["soft_a", "soft_b"],
        kept: ["soft_a", "soft_b"],
        dropped: [],
        note: "傲娇不是刻薄",
      },
    ]);
  });

  it("never lowers a band below zero", () => {
    const definitions = [
      createDefinition({
        id: "soft_a",
        conflicts: [{ target: "soft_b", kind: "soft", note: "低强度张力" }],
      }),
      createDefinition({ id: "soft_b" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["soft_a", 15],
        ["soft_b", 10],
      ]),
      definitions,
    });
    expect(plan.selections).toEqual([
      expect.objectContaining({ attributeId: "soft_a", band: 0, bandText: "soft_a-0" }),
      expect.objectContaining({ attributeId: "soft_b", band: 0, bandText: "soft_b-0" }),
    ]);
    expect(plan.conflicts).toHaveLength(1);
  });
});

describe("compilePersona category budgets", () => {
  it("keeps locked attributes beyond the category quota", () => {
    const definitions = [
      createDefinition({ id: "big_weight" }),
      createDefinition({ id: "mid_weight" }),
      createDefinition({ id: "locked_low" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["big_weight", 95],
        ["mid_weight", 60],
        ["locked_low", 30, true],
      ]),
      definitions,
      maxAttributes: 1,
    });
    expect(selectIds(plan)).toEqual(["locked_low"]);
    expect(plan.dropped).toEqual([
      { attributeId: "big_weight", reason: "category-budget" },
      { attributeId: "mid_weight", reason: "category-budget" },
    ]);
  });

  it("raises the category quota to fit every locked attribute", () => {
    const definitions = [
      createDefinition({ id: "other_a" }),
      createDefinition({ id: "locked_a" }),
      createDefinition({ id: "locked_b" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["other_a", 90],
        ["locked_a", 30, true],
        ["locked_b", 20, true],
      ]),
      definitions,
      maxAttributes: 1,
    });
    expect(selectIds(plan)).toEqual(["locked_a", "locked_b"]);
    expect(plan.dropped).toEqual([{ attributeId: "other_a", reason: "category-budget" }]);
  });

  it("ignores locked attributes with zero weight", () => {
    const plan = compilePersona({
      weights: createWeights([["locked_low", 0, true]]),
      definitions: [createDefinition({ id: "locked_low" })],
    });
    expect(plan.selections).toEqual([]);
    expect(plan.dropped).toEqual([]);
  });

  it("drops unlocked attributes beyond the category quota", () => {
    const definitions = [
      createDefinition({ id: "person_a" }),
      createDefinition({ id: "person_b" }),
      createDefinition({ id: "person_c" }),
      createDefinition({ id: "person_d" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["person_a", 80],
        ["person_b", 70],
        ["person_c", 60],
        ["person_d", 50],
      ]),
      definitions,
      categoryBudgets: { ...DEFAULT_CATEGORY_BUDGETS, personality: 20 },
      maxAttributes: 10,
    });
    expect(selectIds(plan)).toEqual(["person_a", "person_b"]);
    expect(plan.dropped).toEqual([
      { attributeId: "person_c", reason: "category-budget" },
      { attributeId: "person_d", reason: "category-budget" },
    ]);
    expect(plan.categoryBudgets).toEqual({ ...DEFAULT_CATEGORY_BUDGETS, personality: 20 });
  });

  it("selects nothing from a category with a zero budget", () => {
    const plan = compilePersona({
      weights: createWeights([["skill_one", 90]]),
      definitions: [createDefinition({ id: "skill_one", category: "ability" })],
      categoryBudgets: { ...DEFAULT_CATEGORY_BUDGETS, ability: 0 },
    });
    expect(plan.selections).toEqual([]);
    expect(plan.dropped).toEqual([{ attributeId: "skill_one", reason: "category-budget" }]);
  });
});

describe("compilePersona parent refinement", () => {
  function createFamily(): AttributeDefinition[] {
    return [
      createDefinition({ id: "shape" }),
      createDefinition({ id: "shape_round", parent: "shape" }),
    ];
  }

  it("subsumes the parent when parent and child are both selected", () => {
    const plan = compilePersona({
      weights: createWeights([
        ["shape", 70],
        ["shape_round", 62],
      ]),
      definitions: createFamily(),
    });
    expect(selectIds(plan)).toEqual(["shape_round"]);
    expect(plan.dropped).toEqual([{ attributeId: "shape", reason: "subsumed-by-child" }]);
    expect(plan.conflicts).toEqual([]);
  });

  it("keeps the parent when only the parent is selected", () => {
    const plan = compilePersona({
      weights: createWeights([
        ["shape", 70],
        ["shape_round", 0],
      ]),
      definitions: createFamily(),
    });
    expect(selectIds(plan)).toEqual(["shape"]);
    expect(plan.dropped).toEqual([]);
  });

  it("keeps the child when only the child is selected", () => {
    const plan = compilePersona({
      weights: createWeights([
        ["shape", 0],
        ["shape_round", 62],
      ]),
      definitions: createFamily(),
    });
    expect(selectIds(plan)).toEqual(["shape_round"]);
    expect(plan.dropped).toEqual([]);
  });

  it("keeps the parent when the child is trimmed by the category budget", () => {
    const plan = compilePersona({
      weights: createWeights([
        ["shape", 80],
        ["shape_round", 50],
      ]),
      definitions: createFamily(),
      categoryBudgets: { ...DEFAULT_CATEGORY_BUDGETS, personality: 10 },
      maxAttributes: 10,
    });
    expect(selectIds(plan)).toEqual(["shape"]);
    expect(plan.dropped).toEqual([{ attributeId: "shape_round", reason: "category-budget" }]);
  });

  it("does not reallocate the slot that a subsumed parent frees", () => {
    const plan = compilePersona({
      weights: createWeights([
        ["shape", 90],
        ["shape_round", 80],
        ["shape_other", 70],
      ]),
      definitions: [...createFamily(), createDefinition({ id: "shape_other" })],
      categoryBudgets: { ...DEFAULT_CATEGORY_BUDGETS, personality: 20 },
      maxAttributes: 10,
    });
    expect(selectIds(plan)).toEqual(["shape_round"]);
    expect(plan.dropped).toEqual([
      { attributeId: "shape", reason: "subsumed-by-child" },
      { attributeId: "shape_other", reason: "category-budget" },
    ]);
  });

  it("keeps the parent when the child loses a hard conflict", () => {
    const definitions = [
      createDefinition({ id: "shape" }),
      createDefinition({
        id: "shape_round",
        parent: "shape",
        conflicts: [{ target: "shape_rival", kind: "hard", note: "互斥" }],
      }),
      createDefinition({
        id: "shape_rival",
        category: "ability",
        conflicts: [{ target: "shape_round", kind: "hard", note: "互斥" }],
      }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["shape", 40],
        ["shape_round", 60],
        ["shape_rival", 90],
      ]),
      definitions,
    });
    expect(selectIds(plan)).toEqual(["shape", "shape_rival"]);
    expect(plan.dropped).toContainEqual({ attributeId: "shape_round", reason: "hard-conflict" });
    expect(plan.dropped.some((entry) => entry.reason === "subsumed-by-child")).toBe(false);
  });

  it("does not let a subsumed parent keep lowering bands through soft conflicts", () => {
    const definitions = [
      createDefinition({
        id: "shape",
        conflicts: [{ target: "shape_texture", kind: "soft", note: "粗粝与圆润难以兼得" }],
      }),
      createDefinition({ id: "shape_round", parent: "shape" }),
      createDefinition({ id: "shape_texture" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["shape", 70],
        ["shape_round", 65],
        ["shape_texture", 50],
      ]),
      definitions,
    });
    expect(selectIds(plan)).toEqual(["shape_round", "shape_texture"]);
    expect(plan.selections).toEqual([
      expect.objectContaining({ attributeId: "shape_round", band: 3 }),
      expect.objectContaining({ attributeId: "shape_texture", band: 2 }),
    ]);
    expect(plan.conflicts).toEqual([]);
  });

  it("subsumes every selected ancestor along a refinement chain", () => {
    const definitions = [
      createDefinition({ id: "shape" }),
      createDefinition({ id: "shape_braid", parent: "shape" }),
      createDefinition({ id: "shape_braid_neat", parent: "shape_braid" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["shape", 70],
        ["shape_braid", 60],
        ["shape_braid_neat", 50],
      ]),
      definitions,
    });
    expect(selectIds(plan)).toEqual(["shape_braid_neat"]);
    expect(plan.dropped).toEqual([
      { attributeId: "shape", reason: "subsumed-by-child" },
      { attributeId: "shape_braid", reason: "subsumed-by-child" },
    ]);
  });

  it("keeps the plan and hash stable for reordered parent-aware definitions", () => {
    const definitions = [...createFamily(), createDefinition({ id: "shape_other" })];
    const weights = createWeights([
      ["shape", 70],
      ["shape_round", 62],
      ["shape_other", 50],
    ]);
    const plan = compilePersona({ weights, definitions });
    const reordered = compilePersona({ weights, definitions: [...definitions].reverse() });

    expect(reordered).toEqual(plan);
    expect(plan.hash).toBe(
      computeAttributePlanHash({
        weights,
        categoryBudgets: DEFAULT_CATEGORY_BUDGETS,
        definitionsVersion: 1,
      }),
    );
  });
});

describe("compilePersona ordering", () => {
  it("renders selections in the stable category order", () => {
    const definitions = ATTRIBUTE_RENDER_ORDER.map((category, index) =>
      createDefinition({ id: `order_${index}`, category }),
    );
    const weights = createWeights(
      ATTRIBUTE_RENDER_ORDER.map((_category, index): [string, number] => [`order_${index}`, 50]),
    );
    const plan = compilePersona({ weights, definitions });
    expect(plan.selections.map((selection) => selection.category)).toEqual(ATTRIBUTE_RENDER_ORDER);
  });

  it("orders same-category selections by weight then id", () => {
    const definitions = [
      createDefinition({ id: "tone_a" }),
      createDefinition({ id: "tone_b" }),
      createDefinition({ id: "tone_c" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["tone_b", 50],
        ["tone_a", 50],
        ["tone_c", 60],
      ]),
      definitions,
    });
    expect(selectIds(plan)).toEqual(["tone_c", "tone_a", "tone_b"]);
  });
});

describe("compilePersona determinism", () => {
  it("produces identical plans and hashes for identical input", () => {
    const definitions = [
      createDefinition({ id: "det_a" }),
      { ...createDefinition({ id: "det_b" }), version: 3 },
    ];
    const weights = createWeights([
      ["det_a", 55],
      ["det_b", 35],
    ]);
    const first = compilePersona({ weights, definitions });
    const second = compilePersona({ weights, definitions });

    expect(second).toEqual(first);
    expect(first.templateVersion).toBe(PERSONA_TEMPLATE_VERSION);
    expect(first.categoryBudgets).toEqual(DEFAULT_CATEGORY_BUDGETS);
    expect(first.hash).toBe(
      computeAttributePlanHash({
        weights,
        categoryBudgets: DEFAULT_CATEGORY_BUDGETS,
        definitionsVersion: 3,
      }),
    );
    expect(
      compilePersona({
        weights: createWeights([
          ["det_a", 56],
          ["det_b", 35],
        ]),
        definitions,
      }).hash,
    ).not.toBe(first.hash);
  });

  it("validates definitions before compiling", () => {
    expect(() =>
      compilePersona({
        weights: createWeights([["dup_def", 50]]),
        definitions: [createDefinition({ id: "dup_def" }), createDefinition({ id: "dup_def" })],
      }),
    ).toThrow(/dup_def/);
  });
});

describe("compilePersona synergies", () => {
  it("records a synergy when every referenced attribute is selected", () => {
    const definitions = [
      createDefinition({ id: "syn_a", synergies: ["syn_b", "syn_c"] }),
      createDefinition({ id: "syn_b" }),
      createDefinition({ id: "syn_c" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["syn_a", 60],
        ["syn_b", 50],
        ["syn_c", 40],
      ]),
      definitions,
    });
    expect(plan.synergies).toEqual([
      { attributes: ["syn_a", "syn_b", "syn_c"], note: "「名syn_a」「名syn_b」「名syn_c」 协同" },
    ]);
  });

  it("records each synergy group once for mutual declarations", () => {
    const definitions = [
      createDefinition({ id: "syn_a", synergies: ["syn_b"] }),
      createDefinition({ id: "syn_b", synergies: ["syn_a"] }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["syn_a", 60],
        ["syn_b", 50],
      ]),
      definitions,
    });
    expect(plan.synergies).toEqual([
      { attributes: ["syn_a", "syn_b"], note: "「名syn_a」「名syn_b」 协同" },
    ]);
  });

  it("skips a synergy when a member is not selected", () => {
    const definitions = [
      createDefinition({ id: "syn_a", synergies: ["syn_b"] }),
      createDefinition({ id: "syn_b" }),
    ];
    const plan = compilePersona({
      weights: createWeights([
        ["syn_a", 60],
        ["syn_b", 0],
      ]),
      definitions,
    });
    expect(plan.synergies).toEqual([]);
  });
});

describe("validateAttributeDefinitions", () => {
  it("accepts consistent definitions without mutating them", () => {
    const definitions = [
      createDefinition({
        id: "val_a",
        conflicts: [{ target: "val_b", kind: "hard", note: "冲突" }],
        synergies: ["val_b"],
      }),
      createDefinition({
        id: "val_b",
        conflicts: [{ target: "val_a", kind: "hard", note: "冲突" }],
        synergies: ["val_a"],
      }),
    ];
    const snapshot = structuredClone(definitions);
    expect(() => validateAttributeDefinitions(definitions)).not.toThrow();
    expect(definitions).toEqual(snapshot);
  });

  it("rejects duplicate ids", () => {
    expect(() =>
      validateAttributeDefinitions([
        createDefinition({ id: "val_dup" }),
        createDefinition({ id: "val_dup" }),
      ]),
    ).toThrow(/val_dup/);
  });

  it("rejects dangling conflict and synergy targets", () => {
    expect(() =>
      validateAttributeDefinitions([
        createDefinition({
          id: "val_a",
          conflicts: [{ target: "ghost_a", kind: "soft", note: "冲突" }],
        }),
      ]),
    ).toThrow(/val_a/);
    expect(() =>
      validateAttributeDefinitions([createDefinition({ id: "val_b", synergies: ["ghost_b"] })]),
    ).toThrow(/val_b/);
  });

  it("rejects one-way hard conflicts", () => {
    const definitions = [
      createDefinition({
        id: "val_a",
        conflicts: [{ target: "val_b", kind: "hard", note: "冲突" }],
      }),
      createDefinition({ id: "val_b" }),
    ];
    expect(() => validateAttributeDefinitions(definitions)).toThrow(/val_a/);
    expect(() => validateAttributeDefinitions(definitions)).toThrow(/双向/);
  });

  it("rejects dangling parent ids", () => {
    expect(() =>
      validateAttributeDefinitions([createDefinition({ id: "val_child", parent: "val_ghost" })]),
    ).toThrow(/val_child/);
  });

  it("rejects parents in a different category", () => {
    expect(() =>
      validateAttributeDefinitions([
        createDefinition({ id: "val_parent", category: "personality" }),
        createDefinition({ id: "val_child", category: "speech", parent: "val_parent" }),
      ]),
    ).toThrow(/val_child/);
  });

  it("rejects parent cycles", () => {
    expect(() =>
      validateAttributeDefinitions([createDefinition({ id: "val_self", parent: "val_self" })]),
    ).toThrow(/循环/);
    expect(() =>
      validateAttributeDefinitions([
        createDefinition({ id: "val_a", parent: "val_b" }),
        createDefinition({ id: "val_b", parent: "val_a" }),
      ]),
    ).toThrow(/循环/);
  });
});
