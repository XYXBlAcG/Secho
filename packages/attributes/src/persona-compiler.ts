import { computeAttributePlanHash } from "@secho/contracts";
import type {
  AttributeConflictResolution,
  AttributeDefinition,
  AttributeDropped,
  AttributePlan,
  AttributeSelection,
  AttributeWeights,
  CategoryBudgets,
} from "@secho/contracts";
import {
  ATTRIBUTE_RENDER_ORDER,
  DEFAULT_CATEGORY_BUDGETS,
  DEFAULT_MAX_ATTRIBUTES,
  PERSONA_TEMPLATE_VERSION,
} from "./budgets.ts";

export interface PersonaCompileInput {
  weights: AttributeWeights;
  definitions: AttributeDefinition[];
  categoryBudgets?: CategoryBudgets;
  maxAttributes?: number;
}

type Band = 0 | 1 | 2 | 3 | 4;

interface Candidate {
  definition: AttributeDefinition;
  weight: number;
  locked: boolean;
  band: Band;
  bandText: string;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function toBand(weight: number): Band {
  return Math.min(4, Math.floor((weight - 1) / 20)) as Band;
}

function lowerBand(band: Band): Band {
  return band === 0 ? 0 : ((band - 1) as Band);
}

function pairKey(left: string, right: string): string {
  return left < right ? `${left}\u0000${right}` : `${right}\u0000${left}`;
}

export function validateAttributeDefinitions(definitions: AttributeDefinition[]): void {
  const definitionsById = new Map<string, AttributeDefinition>();
  for (const definition of definitions) {
    if (definitionsById.has(definition.id)) {
      throw new Error(`属性定义 id 重复：${definition.id}`);
    }
    definitionsById.set(definition.id, definition);
  }
  for (const definition of definitions) {
    if (definition.parent !== undefined) {
      const parent = definitionsById.get(definition.parent);
      if (parent === undefined) {
        throw new Error(`属性 ${definition.id} 的父属性 ${definition.parent} 不存在`);
      }
      if (parent.category !== definition.category) {
        throw new Error(`属性 ${definition.id} 的父属性 ${definition.parent} 类别不一致`);
      }
    }
    for (const conflict of definition.conflicts) {
      const target = definitionsById.get(conflict.target);
      if (target === undefined) {
        throw new Error(`属性 ${definition.id} 的冲突目标 ${conflict.target} 不存在`);
      }
      if (conflict.kind !== "hard") continue;
      const mutual = target.conflicts.some(
        (reverse) => reverse.target === definition.id && reverse.kind === "hard",
      );
      if (!mutual) {
        throw new Error(`属性 ${definition.id} 与 ${conflict.target} 的 hard 冲突必须双向声明`);
      }
    }
    for (const targetId of definition.synergies) {
      if (!definitionsById.has(targetId)) {
        throw new Error(`属性 ${definition.id} 的协同目标 ${targetId} 不存在`);
      }
    }
  }
  for (const definition of definitions) {
    const visited = new Set<string>();
    let current: AttributeDefinition | undefined = definition;
    while (current !== undefined) {
      if (visited.has(current.id)) {
        throw new Error(`属性 ${definition.id} 的父属性链出现循环`);
      }
      visited.add(current.id);
      current = current.parent === undefined ? undefined : definitionsById.get(current.parent);
    }
  }
}

export function compilePersona(input: PersonaCompileInput): AttributePlan {
  validateAttributeDefinitions(input.definitions);

  const definitionsById = new Map(
    input.definitions.map((definition) => [definition.id, definition]),
  );
  const active = new Map<string, Candidate>();
  for (const [attributeId, setting] of Object.entries(input.weights)) {
    const definition = definitionsById.get(attributeId);
    if (definition === undefined || setting.weight <= 0) continue;
    const band = toBand(setting.weight);
    active.set(attributeId, {
      definition,
      weight: setting.weight,
      locked: setting.locked,
      band,
      bandText: definition.bands[band],
    });
  }

  const conflicts: AttributeConflictResolution[] = [];
  const dropped: AttributeDropped[] = [];

  const hardPairs = new Map<string, { left: string; right: string; note: string }>();
  const sortedCandidates = [...active.values()].sort((left, right) =>
    compareIds(left.definition.id, right.definition.id),
  );
  for (const candidate of sortedCandidates) {
    for (const conflict of candidate.definition.conflicts) {
      if (conflict.kind !== "hard" || conflict.target === candidate.definition.id) continue;
      if (!active.has(conflict.target)) continue;
      const key = pairKey(candidate.definition.id, conflict.target);
      if (hardPairs.has(key)) continue;
      hardPairs.set(key, {
        left: candidate.definition.id < conflict.target ? candidate.definition.id : conflict.target,
        right:
          candidate.definition.id < conflict.target ? conflict.target : candidate.definition.id,
        note: conflict.note,
      });
    }
  }
  const sortedHardPairs = [...hardPairs.values()].sort(
    (left, right) => compareIds(left.left, right.left) || compareIds(left.right, right.right),
  );
  for (const pair of sortedHardPairs) {
    const leftCandidate = active.get(pair.left);
    const rightCandidate = active.get(pair.right);
    if (leftCandidate === undefined || rightCandidate === undefined) continue;
    const keepLeft =
      leftCandidate.weight > rightCandidate.weight ||
      (leftCandidate.weight === rightCandidate.weight && pair.left < pair.right);
    const kept = keepLeft ? leftCandidate : rightCandidate;
    const removed = keepLeft ? rightCandidate : leftCandidate;
    active.delete(removed.definition.id);
    dropped.push({ attributeId: removed.definition.id, reason: "hard-conflict" });
    conflicts.push({
      kind: "hard",
      attributes: [pair.left, pair.right],
      kept: [kept.definition.id],
      dropped: [removed.definition.id],
      note:
        leftCandidate.weight === rightCandidate.weight
          ? `${pair.note}；权重并列，按 id 决定`
          : pair.note,
    });
  }

  const budgets = input.categoryBudgets ?? DEFAULT_CATEGORY_BUDGETS;
  const maxAttributes = input.maxAttributes ?? DEFAULT_MAX_ATTRIBUTES;
  const selectedCandidates = new Map<string, Candidate>();
  for (const category of ATTRIBUTE_RENDER_ORDER) {
    const group = [...active.values()]
      .filter((candidate) => candidate.definition.category === category)
      .sort(
        (left, right) =>
          right.weight - left.weight || compareIds(left.definition.id, right.definition.id),
      );
    if (group.length === 0) continue;
    const percent = budgets[category];
    const baseQuota = percent === 0 ? 0 : Math.max(1, Math.round((percent / 100) * maxAttributes));
    const locked = group.filter((candidate) => candidate.locked);
    const openSlots = Math.max(baseQuota, locked.length) - locked.length;
    let filled = 0;
    for (const candidate of group) {
      if (candidate.locked || filled < openSlots) {
        selectedCandidates.set(candidate.definition.id, candidate);
        if (!candidate.locked) filled += 1;
        continue;
      }
      dropped.push({ attributeId: candidate.definition.id, reason: "category-budget" });
    }
  }

  const subsumedParents = new Set<string>();
  for (const candidate of selectedCandidates.values()) {
    const parentId = candidate.definition.parent;
    if (parentId === undefined) continue;
    if (selectedCandidates.has(parentId)) subsumedParents.add(parentId);
  }
  for (const attributeId of [...subsumedParents].sort(compareIds)) {
    selectedCandidates.delete(attributeId);
    dropped.push({ attributeId, reason: "subsumed-by-child" });
  }

  const selectedEntries = [...selectedCandidates.entries()].sort(([leftId], [rightId]) =>
    compareIds(leftId, rightId),
  );

  const softPairs = new Map<string, { left: Candidate; right: Candidate; note: string }>();
  for (const [attributeId, candidate] of selectedEntries) {
    for (const conflict of candidate.definition.conflicts) {
      if (conflict.kind !== "soft" || conflict.target === attributeId) continue;
      const target = selectedCandidates.get(conflict.target);
      if (target === undefined) continue;
      const key = pairKey(attributeId, conflict.target);
      if (softPairs.has(key)) continue;
      softPairs.set(
        key,
        attributeId < conflict.target
          ? { left: candidate, right: target, note: conflict.note }
          : { left: target, right: candidate, note: conflict.note },
      );
    }
  }
  const sortedSoftPairs = [...softPairs.values()].sort(
    (left, right) =>
      compareIds(left.left.definition.id, right.left.definition.id) ||
      compareIds(left.right.definition.id, right.right.definition.id),
  );
  for (const pair of sortedSoftPairs) {
    for (const candidate of [pair.left, pair.right]) {
      candidate.band = lowerBand(candidate.band);
      candidate.bandText = candidate.definition.bands[candidate.band];
    }
    conflicts.push({
      kind: "soft",
      attributes: [pair.left.definition.id, pair.right.definition.id],
      kept: [pair.left.definition.id, pair.right.definition.id],
      dropped: [],
      note: pair.note,
    });
  }

  const synergyGroups = new Map<string, { attributes: string[]; note: string }>();
  for (const [attributeId, candidate] of selectedEntries) {
    if (candidate.definition.synergies.length === 0) continue;
    const members = [{ id: attributeId, name: candidate.definition.names.zh }];
    let complete = true;
    for (const targetId of candidate.definition.synergies) {
      const target = selectedCandidates.get(targetId);
      if (target === undefined) {
        complete = false;
        break;
      }
      members.push({ id: targetId, name: target.definition.names.zh });
    }
    if (!complete) continue;
    const uniqueMembers = [...new Map(members.map((member) => [member.id, member])).values()].sort(
      (left, right) => compareIds(left.id, right.id),
    );
    const key = uniqueMembers.map((member) => member.id).join("\u0000");
    if (synergyGroups.has(key)) continue;
    synergyGroups.set(key, {
      attributes: uniqueMembers.map((member) => member.id),
      note: uniqueMembers.map((member) => `「${member.name}」`).join("") + " 协同",
    });
  }

  const selections: AttributeSelection[] = ATTRIBUTE_RENDER_ORDER.flatMap((category) =>
    [...selectedCandidates.values()]
      .filter((candidate) => candidate.definition.category === category)
      .sort(
        (left, right) =>
          right.weight - left.weight || compareIds(left.definition.id, right.definition.id),
      )
      .map((candidate) => ({
        attributeId: candidate.definition.id,
        category: candidate.definition.category,
        name: candidate.definition.names.zh,
        weight: candidate.weight,
        band: candidate.band,
        bandText: candidate.bandText,
        behavior: candidate.definition.fragments.behavior,
        speech: candidate.definition.fragments.speech ?? null,
        appearance: candidate.definition.fragments.appearance ?? null,
      })),
  );

  const definitionsVersion = input.definitions.reduce(
    (max, definition) => Math.max(max, definition.version),
    0,
  );

  return {
    templateVersion: PERSONA_TEMPLATE_VERSION,
    selections,
    dropped: dropped.sort((left, right) => compareIds(left.attributeId, right.attributeId)),
    conflicts: conflicts.sort((left, right) =>
      compareIds(left.attributes.join("\u0000"), right.attributes.join("\u0000")),
    ),
    synergies: [...synergyGroups.values()].sort((left, right) =>
      compareIds(left.attributes.join("\u0000"), right.attributes.join("\u0000")),
    ),
    categoryBudgets: { ...budgets },
    hash: computeAttributePlanHash({
      weights: input.weights,
      categoryBudgets: budgets,
      definitionsVersion,
    }),
  };
}
