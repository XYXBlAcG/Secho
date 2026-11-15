import type {
  AttributeCategory,
  AttributeDefinition,
  AttributeSelection,
  AttributeWeights,
  AttributeWeight,
  PersonaPatchDto,
} from "@secho/contracts";

export const ATTRIBUTE_CATEGORY_ORDER: readonly AttributeCategory[] = [
  "personality",
  "speech",
  "appearance",
  "relationship",
  "habit",
  "ability",
  "background",
];

const EMPTY_SETTING: AttributeWeight = { weight: 0, locked: false };

export interface AttributeCategoryView {
  category: AttributeCategory;
  label: string;
  budget: number;
  activeCount: number;
}

export interface SelectionGroup {
  category: AttributeCategory;
  label: string;
  items: AttributeSelection[];
}

export function readWeight(weights: AttributeWeights, attributeId: string): AttributeWeight {
  return weights[attributeId] ?? EMPTY_SETTING;
}

export function writeWeight(
  weights: AttributeWeights,
  attributeId: string,
  patch: { weight?: number; locked?: boolean },
): AttributeWeights {
  const current = readWeight(weights, attributeId);
  return {
    ...weights,
    [attributeId]: {
      weight: patch.weight ?? current.weight,
      locked: patch.locked ?? current.locked,
    },
  };
}

export function weightsEqual(left: AttributeWeights, right: AttributeWeights): boolean {
  const ids = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const id of ids) {
    const target = readWeight(left, id);
    const current = readWeight(right, id);
    if (target.weight !== current.weight) return false;
    if (target.weight > 0 && target.locked !== current.locked) return false;
  }
  return true;
}

export function isDirty(draft: AttributeWeights, saved: AttributeWeights): boolean {
  return !weightsEqual(draft, saved);
}

export function serializeWeights(weights: AttributeWeights): string {
  return JSON.stringify(
    Object.keys(weights)
      .sort()
      .map((id) => [id, readWeight(weights, id)] as const)
      .filter(([, setting]) => setting.weight > 0)
      .map(([id, setting]) => [id, setting.weight, setting.locked]),
  );
}

export function buildCategoryViews(
  definitions: AttributeDefinition[],
  labels: Record<string, string>,
  budgets: Record<string, number>,
  weights: AttributeWeights,
): AttributeCategoryView[] {
  return ATTRIBUTE_CATEGORY_ORDER.map((category) => ({
    category,
    label: labels[category] ?? category,
    budget: budgets[category] ?? 0,
    activeCount: definitions.filter(
      (definition) =>
        definition.category === category && readWeight(weights, definition.id).weight > 0,
    ).length,
  }));
}

export function groupSelectionsByCategory(
  selections: AttributeSelection[],
  labels: Record<string, string>,
): SelectionGroup[] {
  const groups: SelectionGroup[] = [];
  for (const category of ATTRIBUTE_CATEGORY_ORDER) {
    const items = selections.filter((selection) => selection.category === category);
    if (items.length === 0) continue;
    groups.push({ category, label: labels[category] ?? category, items });
  }
  return groups;
}

export interface AttributeDefinitionGroup<T> {
  parent: T;
  children: T[];
}

export function groupAttributeDefinitions<T extends { id: string; parent?: string | undefined }>(
  definitions: readonly T[],
): AttributeDefinitionGroup<T>[] {
  const ids = new Set(definitions.map((definition) => definition.id));
  const childrenByParent = new Map<string, T[]>();
  for (const definition of definitions) {
    const parentId = definition.parent;
    if (parentId === undefined || parentId === definition.id || !ids.has(parentId)) continue;
    const children = childrenByParent.get(parentId);
    if (children === undefined) childrenByParent.set(parentId, [definition]);
    else children.push(definition);
  }
  return definitions.flatMap((definition) => {
    const parentId = definition.parent;
    if (parentId !== undefined && parentId !== definition.id && ids.has(parentId)) return [];
    return [{ parent: definition, children: childrenByParent.get(definition.id) ?? [] }];
  });
}

export interface AttributeWeightDiff {
  attributeId: string;
  name: string;
  beforeWeight: number;
  afterWeight: number;
  delta: number;
}

export function applyPersonaPatches(
  weights: AttributeWeights,
  patches: PersonaPatchDto[],
): AttributeWeights {
  return patches.reduce((next, patch) => {
    if (readWeight(next, patch.attributeId).locked) return next;
    return writeWeight(next, patch.attributeId, { weight: patch.afterWeight });
  }, weights);
}

export function diffAttributeWeights(
  before: AttributeWeights,
  after: AttributeWeights,
  definitions: AttributeDefinition[],
): AttributeWeightDiff[] {
  const order = new Map(definitions.map((definition, index) => [definition.id, index]));
  const names = new Map(definitions.map((definition) => [definition.id, definition.names.zh]));
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  const diffs: AttributeWeightDiff[] = [];
  for (const attributeId of ids) {
    const beforeWeight = readWeight(before, attributeId).weight;
    const afterWeight = readWeight(after, attributeId).weight;
    if (beforeWeight === afterWeight) continue;
    diffs.push({
      attributeId,
      name: names.get(attributeId) ?? attributeId,
      beforeWeight,
      afterWeight,
      delta: afterWeight - beforeWeight,
    });
  }
  return diffs.sort((left, right) => {
    const leftOrder = order.get(left.attributeId) ?? Number.MAX_SAFE_INTEGER;
    const rightOrder = order.get(right.attributeId) ?? Number.MAX_SAFE_INTEGER;
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
    return left.attributeId.localeCompare(right.attributeId);
  });
}
