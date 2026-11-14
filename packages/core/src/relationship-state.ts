import type { RelationshipIntent, RelationshipStage } from "@secho/contracts";
import type { RelationshipSignals, RelationshipState } from "./entities.ts";

export const DEFAULT_RELATIONSHIP_INTENT: RelationshipIntent = "friend";

export function createDefaultRelationship(
  userId: string,
  characterId: string,
  at: Date,
): RelationshipState {
  return {
    userId,
    characterId,
    familiarity: 0,
    trust: 0,
    affection: 0,
    tension: 0,
    stage: "stranger",
    intent: DEFAULT_RELATIONSHIP_INTENT,
    interactionCount: 0,
    lastInteractionAt: null,
    createdAt: at,
    updatedAt: at,
  };
}

function clampMetric(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function computeRelationshipStage(state: {
  familiarity: number;
  trust: number;
  affection: number;
  tension: number;
  interactionCount: number;
}): RelationshipStage {
  const score = state.familiarity * 0.4 + state.trust * 0.4 + state.affection * 0.2;
  const candidates: Array<[RelationshipStage, boolean]> = [
    [
      "bonded",
      score >= 80 &&
        state.trust >= 65 &&
        state.affection >= 60 &&
        state.interactionCount >= 60 &&
        state.tension < 60,
    ],
    ["close", score >= 60 && state.trust >= 45 && state.affection >= 40 && state.tension < 70],
    [
      "familiar",
      score >= 35 && state.trust >= 20 && state.interactionCount >= 15 && state.tension < 75,
    ],
    ["acquaintance", score >= 10 || state.interactionCount >= 5],
    ["stranger", true],
  ];
  const matched = candidates.find(([, condition]) => condition);
  if (!matched) return "stranger";
  return matched[0];
}

const STAGE_ORDER: RelationshipStage[] = [
  "stranger",
  "acquaintance",
  "familiar",
  "close",
  "bonded",
];

export function applyRelationshipInteraction(
  state: RelationshipState,
  at: Date,
): RelationshipState {
  const familiarity = clampMetric(state.familiarity + 1);
  const interactionCount = state.interactionCount + 1;
  const computed = computeRelationshipStage({
    familiarity,
    trust: state.trust,
    affection: state.affection,
    tension: state.tension,
    interactionCount,
  });
  const stage =
    STAGE_ORDER.indexOf(computed) > STAGE_ORDER.indexOf(state.stage) ? computed : state.stage;
  return {
    ...state,
    familiarity,
    interactionCount,
    stage,
    lastInteractionAt: at,
    updatedAt: at,
  };
}

export function applyRelationshipSignals(
  state: RelationshipState,
  signals: RelationshipSignals,
  at: Date,
): RelationshipState {
  const bounded = (value: number) => Math.max(-5, Math.min(5, Math.round(value)));
  const next = {
    ...state,
    familiarity: clampMetric(state.familiarity + bounded(signals.familiarity ?? 0)),
    trust: clampMetric(state.trust + bounded(signals.trust ?? 0)),
    affection: clampMetric(state.affection + bounded(signals.affection ?? 0)),
    tension: clampMetric(state.tension + bounded(signals.tension ?? 0)),
    updatedAt: at,
  };
  const computed = computeRelationshipStage(next);
  const stage =
    STAGE_ORDER.indexOf(computed) > STAGE_ORDER.indexOf(next.stage) ? computed : next.stage;
  return { ...next, stage };
}

export function relationshipFit(state: RelationshipState | null): number {
  if (state === null) return 0.5;
  return Math.max(0, Math.min(1, (state.trust * 0.6 + state.familiarity * 0.4) / 100));
}
