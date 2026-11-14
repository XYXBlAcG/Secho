import type { PersonaAdaptationDto, TraitTimelineEntryDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  DELTA_TONE_CLASS,
  PERSONA_APPROVED_BY_LABELS,
  RELATIONSHIP_INTENT_LABELS,
  RELATIONSHIP_INTENT_ORDER,
  RELATIONSHIP_METRICS,
  RELATIONSHIP_STAGE_LABELS,
  deltaTone,
  formatDelta,
  metricPercent,
  relationshipMetrics,
  sortAdaptations,
  sortTimeline,
  visibleAdaptations,
} from "./relationship.ts";

let sequence = 0;

function timelineEntry(overrides: Partial<TraitTimelineEntryDto>): TraitTimelineEntryDto {
  sequence += 1;
  return {
    id: `00000000-0000-7000-8000-${String(sequence).padStart(12, "0")}`,
    attributeId: "gentle",
    attributeName: "温柔",
    beforeWeight: 40,
    afterWeight: 46,
    delta: 6,
    reason: "用户明确偏好",
    approvedBy: "auto",
    createdAt: "2026-11-14T08:00:00.000Z",
    ...overrides,
  };
}

function adaptation(overrides: Partial<PersonaAdaptationDto>): PersonaAdaptationDto {
  return {
    attributeId: "gentle",
    attributeName: "温柔",
    baseWeight: 40,
    effectiveWeight: 46,
    offset: 6,
    locked: false,
    ...overrides,
  };
}

describe("关系阶段与意图", () => {
  it("五个阶段都有中文名", () => {
    expect(RELATIONSHIP_STAGE_LABELS).toEqual({
      stranger: "初识",
      acquaintance: "有来有往",
      familiar: "熟悉",
      close: "亲近",
      bonded: "长期默契",
    });
  });

  it("五种意图都有中文名且顺序固定", () => {
    expect(RELATIONSHIP_INTENT_ORDER).toEqual([
      "friend",
      "romantic",
      "mentor",
      "colleague",
      "rival",
    ]);
    expect(RELATIONSHIP_INTENT_LABELS).toEqual({
      friend: "朋友",
      romantic: "恋爱",
      mentor: "导师",
      colleague: "同事",
      rival: "对手",
    });
  });

  it("审批方式显示自动或人工", () => {
    expect(PERSONA_APPROVED_BY_LABELS).toEqual({ auto: "自动", user: "人工" });
  });
});

describe("关系指标", () => {
  it("固定四项指标并取值", () => {
    const metrics = relationshipMetrics({
      characterId: "00000000-0000-7000-8000-000000000001",
      stage: "familiar",
      intent: "friend",
      familiarity: 42,
      trust: 31,
      affection: 18,
      tension: 7,
      interactionCount: 22,
      lastInteractionAt: null,
      updatedAt: "2026-11-14T08:00:00.000Z",
    });
    expect(RELATIONSHIP_METRICS.map((metric) => metric.label)).toEqual([
      "熟悉",
      "信任",
      "好感",
      "张力",
    ]);
    expect(metrics).toEqual([
      { key: "familiarity", label: "熟悉", value: 42 },
      { key: "trust", label: "信任", value: 31 },
      { key: "affection", label: "好感", value: 18 },
      { key: "tension", label: "张力", value: 7 },
    ]);
  });

  it("百分比限制在 0-100 并取整", () => {
    expect(metricPercent(-20)).toBe(0);
    expect(metricPercent(140)).toBe(100);
    expect(metricPercent(43.4)).toBe(43);
    expect(metricPercent(100)).toBe(100);
  });
});

describe("人格变化量", () => {
  it("正负与零分别有符号和语义", () => {
    expect(formatDelta(6)).toBe("+6");
    expect(formatDelta(-4)).toBe("-4");
    expect(formatDelta(0)).toBe("0");
    expect(deltaTone(6)).toBe("up");
    expect(deltaTone(-4)).toBe("down");
    expect(deltaTone(0)).toBe("flat");
  });

  it("颜色语义：增强用强调色，减弱用弱化色", () => {
    expect(DELTA_TONE_CLASS.up).toContain("accent");
    expect(DELTA_TONE_CLASS.down).toContain("muted");
    expect(DELTA_TONE_CLASS.flat).toContain("muted");
  });
});

describe("人格时间线排序", () => {
  it("按时间倒序，最新的排最前", () => {
    const entries = [
      timelineEntry({
        id: "10000000-0000-7000-8000-000000000001",
        createdAt: "2026-11-13T08:00:00.000Z",
      }),
      timelineEntry({
        id: "10000000-0000-7000-8000-000000000002",
        createdAt: "2026-11-15T08:00:00.000Z",
      }),
      timelineEntry({
        id: "10000000-0000-7000-8000-000000000003",
        createdAt: "2026-11-14T08:00:00.000Z",
      }),
    ];
    expect(sortTimeline(entries).map((entry) => entry.id)).toEqual([
      "10000000-0000-7000-8000-000000000002",
      "10000000-0000-7000-8000-000000000003",
      "10000000-0000-7000-8000-000000000001",
    ]);
    expect(entries[0]?.id).toBe("10000000-0000-7000-8000-000000000001");
  });

  it("时间相同时保持稳定顺序", () => {
    const entries = [
      timelineEntry({ id: "20000000-0000-7000-8000-000000000001", attributeName: "温柔" }),
      timelineEntry({ id: "20000000-0000-7000-8000-000000000002", attributeName: "傲娇" }),
    ];
    expect(sortTimeline(entries).map((entry) => entry.attributeName)).toEqual(["温柔", "傲娇"]);
  });
});

describe("当前与原始偏移", () => {
  it("按偏移绝对值从大到小排序，同值按属性 id 稳定排序", () => {
    const adaptations = [
      adaptation({ attributeId: "gentle", offset: 6 }),
      adaptation({ attributeId: "tsundere", offset: -18 }),
      adaptation({ attributeId: "calm", offset: 6 }),
    ];
    expect(sortAdaptations(adaptations).map((item) => item.attributeId)).toEqual([
      "tsundere",
      "calm",
      "gentle",
    ]);
    expect(adaptations[0]?.attributeId).toBe("gentle");
  });

  it("只展示有偏移或锁定的属性", () => {
    expect(
      visibleAdaptations([
        adaptation({ attributeId: "gentle", offset: 0, locked: false }),
        adaptation({ attributeId: "calm", offset: 0, locked: true }),
        adaptation({ attributeId: "sharp_tongue", offset: -3 }),
      ]).map((item) => item.attributeId),
    ).toEqual(["calm", "sharp_tongue"]);
  });

  it("无偏移也无锁定时为空", () => {
    expect(visibleAdaptations([adaptation({ offset: 0, locked: false })])).toEqual([]);
  });
});
