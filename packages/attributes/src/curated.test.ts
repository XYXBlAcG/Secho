import { describe, expect, it } from "vitest";
import type { AttributeCategory } from "@secho/contracts";
import { compilePersona, curatedAttributes, validateAttributeDefinitions } from "./index.ts";

const REQUIRED_CATEGORIES: AttributeCategory[] = [
  "appearance",
  "personality",
  "relationship",
  "speech",
  "habit",
  "ability",
  "background",
];

describe("curated attributes", () => {
  it("loads a consistent curated catalog", () => {
    expect(curatedAttributes.length).toBeGreaterThanOrEqual(70);
    expect(() => validateAttributeDefinitions(curatedAttributes)).not.toThrow();
    const categories = new Set(curatedAttributes.map((definition) => definition.category));
    expect([...REQUIRED_CATEGORIES].every((category) => categories.has(category))).toBe(true);
    for (const definition of curatedAttributes) {
      expect(definition.bands).toHaveLength(5);
      expect(definition.bands.join("")).not.toMatch(/[0-9]/);
      expect(definition.description.length).toBeGreaterThan(0);
    }
  });

  it("compiles a curated weight profile deterministically", () => {
    const weights = {
      tsundere: { weight: 78, locked: false },
      gentle: { weight: 62, locked: false },
      denial: { weight: 70, locked: false },
      silver_hair: { weight: 45, locked: false },
    };
    const first = compilePersona({ weights, definitions: curatedAttributes });
    const second = compilePersona({ weights, definitions: curatedAttributes });

    expect(first.selections.map((selection) => selection.attributeId)).toEqual(
      expect.arrayContaining(["tsundere", "gentle", "denial", "silver_hair"]),
    );
    expect(first.hash).toHaveLength(16);
    expect(second).toEqual(first);
  });

  it("keeps three weight profiles clearly distinguishable", () => {
    const profiles = [
      { tsundere: { weight: 90, locked: false }, denial: { weight: 80, locked: false } },
      { gentle: { weight: 90, locked: false }, keigo: { weight: 75, locked: false } },
      { taciturn: { weight: 90, locked: false }, calm: { weight: 70, locked: false } },
    ];
    const plans = profiles.map((weights) =>
      compilePersona({ weights, definitions: curatedAttributes }),
    );
    const hashes = new Set(plans.map((plan) => plan.hash));
    expect(hashes.size).toBe(3);
    expect(plans[0]?.selections.some((selection) => selection.attributeId === "tsundere")).toBe(
      true,
    );
    expect(plans[1]?.selections.some((selection) => selection.attributeId === "gentle")).toBe(true);
    expect(plans[2]?.selections.some((selection) => selection.attributeId === "taciturn")).toBe(
      true,
    );
    expect(plans[0]?.selections.some((selection) => selection.attributeId === "gentle")).toBe(
      false,
    );
  });

  it("never selects both sides of a hard conflict", () => {
    const plan = compilePersona({
      weights: {
        denial: { weight: 90, locked: false },
        frank: { weight: 80, locked: false },
      },
      definitions: curatedAttributes,
    });
    const selected = plan.selections.map((selection) => selection.attributeId);
    expect(selected).toContain("denial");
    expect(selected).not.toContain("frank");
    expect(plan.conflicts.some((conflict) => conflict.kind === "hard")).toBe(true);
  });
});
