import type {
  PersonaAdaptationDto,
  RelationshipDto,
  RelationshipIntent,
  RelationshipStage,
  TraitTimelineEntryDto,
} from "@secho/contracts";

export const RELATIONSHIP_STAGE_LABELS: Record<RelationshipStage, string> = {
  stranger: "初识",
  acquaintance: "有来有往",
  familiar: "熟悉",
  close: "亲近",
  bonded: "长期默契",
};

export const RELATIONSHIP_INTENT_ORDER: readonly RelationshipIntent[] = [
  "friend",
  "romantic",
  "mentor",
  "colleague",
  "rival",
];

export const RELATIONSHIP_INTENT_LABELS: Record<RelationshipIntent, string> = {
  friend: "朋友",
  romantic: "恋爱",
  mentor: "导师",
  colleague: "同事",
  rival: "对手",
};

export const PERSONA_APPROVED_BY_LABELS: Record<TraitTimelineEntryDto["approvedBy"], string> = {
  auto: "自动",
  user: "人工",
};

type RelationshipMetricKey = keyof Pick<
  RelationshipDto,
  "familiarity" | "trust" | "affection" | "tension"
>;

export interface RelationshipMetricDefinition {
  key: RelationshipMetricKey;
  label: string;
}

export interface RelationshipMetric extends RelationshipMetricDefinition {
  value: number;
}

export const RELATIONSHIP_METRICS: readonly RelationshipMetricDefinition[] = [
  { key: "familiarity", label: "熟悉" },
  { key: "trust", label: "信任" },
  { key: "affection", label: "好感" },
  { key: "tension", label: "张力" },
];

export function relationshipMetrics(relationship: RelationshipDto): RelationshipMetric[] {
  return RELATIONSHIP_METRICS.map((metric) => ({ ...metric, value: relationship[metric.key] }));
}

export function metricPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export type DeltaTone = "up" | "down" | "flat";

export function deltaTone(delta: number): DeltaTone {
  if (delta > 0) return "up";
  if (delta < 0) return "down";
  return "flat";
}

export function formatDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}

export const DELTA_TONE_CLASS: Record<DeltaTone, string> = {
  up: "text-accent",
  down: "text-muted",
  flat: "text-muted/60",
};

const TIME_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatRelationshipTime(iso: string): string {
  return TIME_FORMAT.format(new Date(iso));
}

export function sortTimeline(entries: TraitTimelineEntryDto[]): TraitTimelineEntryDto[] {
  return [...entries].sort(
    (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt),
  );
}

export function sortAdaptations(adaptations: PersonaAdaptationDto[]): PersonaAdaptationDto[] {
  return [...adaptations].sort(
    (left, right) =>
      Math.abs(right.offset) - Math.abs(left.offset) ||
      left.attributeId.localeCompare(right.attributeId),
  );
}

export function visibleAdaptations(adaptations: PersonaAdaptationDto[]): PersonaAdaptationDto[] {
  return adaptations.filter((adaptation) => adaptation.offset !== 0 || adaptation.locked);
}
