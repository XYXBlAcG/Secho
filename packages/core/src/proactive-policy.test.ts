import { describe, expect, it } from "vitest";
import {
  buildTriggerCandidates,
  dailyCap,
  getLocalTime,
  isPaused,
  isWithinQuietHours,
  isMemoryFollowupWindow,
  kindDislikeAdjustment,
  minGapHours,
  scoreCandidate,
  selectCandidate,
} from "./proactive-policy.ts";
import type {
  ProactiveCandidate,
  ProactiveMemorySignal,
  ProactivePreferencesWindow,
} from "./proactive-policy.ts";
import type { ProactiveTriggerKind } from "@secho/contracts";

const NOW = new Date("2026-11-16T12:00:00.000Z");

function preferences(
  overrides: Partial<ProactivePreferencesWindow> = {},
): ProactivePreferencesWindow {
  return {
    enabled: true,
    frequency: "normal",
    quietStart: "23:00",
    quietEnd: "08:00",
    timezone: "UTC",
    pausedUntil: null,
    ...overrides,
  };
}

function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * 3_600_000);
}

const MEMORY: ProactiveMemorySignal = {
  memoryId: "memory-1",
  summary: "用户提过周末要考试",
  sourceMessageAt: hoursAgo(36),
};

describe("getLocalTime", () => {
  it("converts UTC instants into the requested local calendar day", () => {
    expect(getLocalTime(new Date("2026-11-16T00:30:00.000Z"), "Asia/Shanghai")).toEqual({
      localDate: "2026-11-16",
      localHour: 8,
      localMinute: 30,
    });
    expect(getLocalTime(new Date("2026-11-16T00:30:00.000Z"), "UTC")).toEqual({
      localDate: "2026-11-16",
      localHour: 0,
      localMinute: 30,
    });
  });

  it("rolls back the calendar day for negative offsets", () => {
    expect(getLocalTime(new Date("2026-01-15T03:00:00.000Z"), "America/New_York")).toEqual({
      localDate: "2026-01-14",
      localHour: 22,
      localMinute: 0,
    });
  });
});

describe("isWithinQuietHours", () => {
  it("handles a quiet window that crosses midnight", () => {
    const window = preferences();
    expect(isWithinQuietHours(new Date("2026-11-16T23:00:00.000Z"), window)).toBe(true);
    expect(isWithinQuietHours(new Date("2026-11-16T07:59:00.000Z"), window)).toBe(true);
    expect(isWithinQuietHours(new Date("2026-11-16T00:30:00.000Z"), window)).toBe(true);
    expect(isWithinQuietHours(new Date("2026-11-16T08:00:00.000Z"), window)).toBe(false);
    expect(isWithinQuietHours(new Date("2026-11-16T12:00:00.000Z"), window)).toBe(false);
  });

  it("handles a same-day quiet window", () => {
    const window = preferences({ quietStart: "13:00", quietEnd: "15:00" });
    expect(isWithinQuietHours(new Date("2026-11-16T14:00:00.000Z"), window)).toBe(true);
    expect(isWithinQuietHours(new Date("2026-11-16T12:59:00.000Z"), window)).toBe(false);
    expect(isWithinQuietHours(new Date("2026-11-16T15:00:00.000Z"), window)).toBe(false);
  });

  it("treats equal start and end as no quiet window", () => {
    const window = preferences({ quietStart: "08:00", quietEnd: "08:00" });
    expect(isWithinQuietHours(new Date("2026-11-16T08:00:00.000Z"), window)).toBe(false);
  });

  it("uses the preference timezone", () => {
    const window = preferences({
      timezone: "Asia/Shanghai",
      quietStart: "23:00",
      quietEnd: "08:00",
    });
    expect(isWithinQuietHours(new Date("2026-11-16T15:30:00.000Z"), window)).toBe(true);
    expect(isWithinQuietHours(new Date("2026-11-16T12:00:00.000Z"), window)).toBe(false);
  });
});

describe("isPaused", () => {
  it("is paused before pausedUntil and resumes at it", () => {
    expect(isPaused(NOW, preferences({ pausedUntil: new Date(NOW.getTime() + 60_000) }))).toBe(
      true,
    );
    expect(isPaused(NOW, preferences({ pausedUntil: NOW }))).toBe(false);
    expect(isPaused(NOW, preferences({ pausedUntil: hoursAgo(1) }))).toBe(false);
    expect(isPaused(NOW, preferences())).toBe(false);
  });
});

describe("frequency budgets", () => {
  it("maps frequency to a daily cap", () => {
    expect(dailyCap("low")).toBe(1);
    expect(dailyCap("normal")).toBe(2);
    expect(dailyCap("high")).toBe(3);
  });

  it("maps frequency to a minimum gap", () => {
    expect(minGapHours("low")).toBe(24);
    expect(minGapHours("normal")).toBe(12);
    expect(minGapHours("high")).toBe(6);
  });
});

describe("kindDislikeAdjustment", () => {
  it("converts per-kind dislike counts into a capped penalty", () => {
    expect(kindDislikeAdjustment("greeting", undefined)).toEqual({ penalty: 0, count: 0 });
    expect(kindDislikeAdjustment("greeting", { greeting: 1 })).toEqual({ penalty: 0.15, count: 1 });
    expect(kindDislikeAdjustment("greeting", { greeting: 3 })).toEqual({ penalty: 0.45, count: 3 });
    expect(kindDislikeAdjustment("greeting", { greeting: 5 })).toEqual({ penalty: 0.45, count: 3 });
    expect(kindDislikeAdjustment("greeting", { reconnect: 2 })).toEqual({ penalty: 0, count: 0 });
    expect(kindDislikeAdjustment("greeting", { greeting: -1 })).toEqual({ penalty: 0, count: 0 });
  });
});

describe("scoreCandidate", () => {
  const candidate: ProactiveCandidate = { kind: "greeting", reason: "问候", baseScore: 0.8 };

  it("scales the base score by relationship fit", () => {
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 1,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: false,
      }),
    ).toBe(0.8);
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 0,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: false,
      }),
    ).toBe(0.4);
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 0.5,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: false,
      }),
    ).toBe(0.6);
  });

  it("decays with recent proactive messages and unanswered user messages", () => {
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 1,
        recentProactiveCount24h: 1,
        hasUnansweredUserMessage: false,
      }),
    ).toBe(0.6);
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 1,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: true,
      }),
    ).toBe(0.5);
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 1,
        recentProactiveCount24h: 3,
        hasUnansweredUserMessage: true,
      }),
    ).toBe(0);
  });

  it("clamps relationship fit and never leaves 0..1", () => {
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 2,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: false,
      }),
    ).toBe(0.8);
    expect(
      scoreCandidate(candidate, {
        relationshipFit: -1,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: false,
      }),
    ).toBe(0.4);
  });

  it("deducts per-kind dislike penalties after the base and unanswered penalties", () => {
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 1,
        recentProactiveCount24h: 1,
        hasUnansweredUserMessage: false,
        kindDislikes: { greeting: 1 },
      }),
    ).toBe(0.45);
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 1,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: true,
        kindDislikes: { greeting: 3 },
      }),
    ).toBe(0.05);
  });

  it("does not penalize likes or dislikes of other kinds", () => {
    const score = scoreCandidate(candidate, {
      relationshipFit: 1,
      recentProactiveCount24h: 0,
      hasUnansweredUserMessage: false,
    });
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 1,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: false,
        kindDislikes: { greeting: 0 },
      }),
    ).toBe(score);
    expect(
      scoreCandidate(candidate, {
        relationshipFit: 1,
        recentProactiveCount24h: 0,
        hasUnansweredUserMessage: false,
        kindDislikes: { reconnect: 3, memory_followup: 2 },
      }),
    ).toBe(score);
  });
});

describe("buildTriggerCandidates", () => {
  const base = {
    now: NOW,
    lastUserMessageAt: hoursAgo(1),
    lastAssistantMessageAt: hoursAgo(1),
    recentMemory: null,
    lastProactiveAt: null,
  };

  it("creates greeting candidates only in greeting windows without a recent proactive message", () => {
    expect(buildTriggerCandidates({ ...base, localHour: 9 }).map((item) => item.kind)).toEqual([
      "greeting",
    ]);
    expect(buildTriggerCandidates({ ...base, localHour: 22 }).map((item) => item.kind)).toEqual([
      "greeting",
    ]);
    expect(buildTriggerCandidates({ ...base, localHour: 15 })).toEqual([]);
    expect(buildTriggerCandidates({ ...base, localHour: 7 })).toEqual([]);
    expect(buildTriggerCandidates({ ...base, localHour: 11 })).toEqual([]);
    expect(buildTriggerCandidates({ ...base, localHour: 9, lastProactiveAt: hoursAgo(2) })).toEqual(
      [],
    );
    expect(
      buildTriggerCandidates({ ...base, localHour: 9, lastProactiveAt: hoursAgo(25) }).map(
        (item) => item.kind,
      ),
    ).toEqual(["greeting"]);
  });

  it("creates a reconnect candidate after 48 quiet hours without an unanswered message", () => {
    const reconnect = buildTriggerCandidates({
      ...base,
      localHour: 15,
      lastUserMessageAt: hoursAgo(49),
      lastAssistantMessageAt: hoursAgo(48),
    });
    expect(reconnect.map((item) => item.kind)).toEqual(["reconnect"]);
    expect(reconnect[0]?.baseScore).toBeGreaterThan(0.6);
  });

  it("skips reconnect while the user message is unanswered or younger than 48 hours", () => {
    expect(
      buildTriggerCandidates({
        ...base,
        localHour: 15,
        lastUserMessageAt: hoursAgo(49),
        lastAssistantMessageAt: hoursAgo(50),
      }).map((item) => item.kind),
    ).toEqual([]);
    expect(
      buildTriggerCandidates({
        ...base,
        localHour: 15,
        lastUserMessageAt: hoursAgo(47),
        lastAssistantMessageAt: hoursAgo(46),
      }).map((item) => item.kind),
    ).toEqual([]);
  });

  it("creates a memory follow-up for a 1-3 day old memory", () => {
    const memory = buildTriggerCandidates({ ...base, localHour: 15, recentMemory: MEMORY });
    expect(memory.map((item) => item.kind)).toEqual(["memory_followup"]);
    expect(memory[0]?.sourceMemoryId).toBe("memory-1");
    expect(memory[0]?.reason).toContain("记忆回访");
  });

  it("skips memory follow-up outside the 1-3 day window", () => {
    expect(
      buildTriggerCandidates({
        ...base,
        localHour: 15,
        recentMemory: { ...MEMORY, sourceMessageAt: hoursAgo(10) },
      }),
    ).toEqual([]);
    expect(
      buildTriggerCandidates({
        ...base,
        localHour: 15,
        recentMemory: { ...MEMORY, sourceMessageAt: hoursAgo(100) },
      }),
    ).toEqual([]);
  });

  it("exposes the 1-3 day memory window for worker candidate discovery", () => {
    expect(isMemoryFollowupWindow(hoursAgo(24), NOW)).toBe(true);
    expect(isMemoryFollowupWindow(hoursAgo(72), NOW)).toBe(true);
    expect(isMemoryFollowupWindow(hoursAgo(23), NOW)).toBe(false);
    expect(isMemoryFollowupWindow(hoursAgo(73), NOW)).toBe(false);
  });

  it("orders candidates by priority: memory_followup, reconnect, greeting", () => {
    const all = buildTriggerCandidates({
      ...base,
      localHour: 9,
      lastUserMessageAt: hoursAgo(49),
      lastAssistantMessageAt: hoursAgo(48),
      recentMemory: MEMORY,
    });
    expect(all.map((item) => item.kind)).toEqual(["memory_followup", "reconnect", "greeting"]);
  });
});

describe("selectCandidate", () => {
  const memoryCandidate: ProactiveCandidate = {
    kind: "memory_followup",
    reason: "记忆回访：用户提过周末要考试",
    baseScore: 0.9,
    sourceMemoryId: "memory-1",
  };
  const greetingCandidate: ProactiveCandidate = {
    kind: "greeting",
    reason: "早间问候",
    baseScore: 0.6,
  };

  function context(
    overrides: {
      preferences?: Partial<ProactivePreferencesWindow>;
      relationshipFit?: number;
      recentProactiveCount24h?: number;
      hasUnansweredUserMessage?: boolean;
      lastProactiveAt?: Date | null;
      kindDislikes?: Partial<Record<ProactiveTriggerKind, number>>;
    } = {},
  ) {
    return {
      now: NOW,
      preferences: preferences(overrides.preferences),
      relationshipFit: overrides.relationshipFit ?? 1,
      recentProactiveCount24h: overrides.recentProactiveCount24h ?? 0,
      hasUnansweredUserMessage: overrides.hasUnansweredUserMessage ?? false,
      lastProactiveAt: overrides.lastProactiveAt ?? null,
      ...(overrides.kindDislikes === undefined ? {} : { kindDislikes: overrides.kindDislikes }),
    };
  }

  it("accepts a high scoring candidate with an explanation", () => {
    const decision = selectCandidate([memoryCandidate], context());
    expect(decision.accepted).toBe(true);
    expect(decision.candidate?.kind).toBe("memory_followup");
    expect(decision.score).toBe(0.9);
    expect(decision.reason).toContain("记忆回访");
  });

  it("rejects when proactive messages are disabled", () => {
    const decision = selectCandidate(
      [memoryCandidate],
      context({ preferences: { enabled: false } }),
    );
    expect(decision.accepted).toBe(false);
    expect(decision.candidate).toBeNull();
    expect(decision.reason).toContain("关闭");
  });

  it("rejects while paused", () => {
    const decision = selectCandidate(
      [memoryCandidate],
      context({ preferences: { pausedUntil: new Date(NOW.getTime() + 3_600_000) } }),
    );
    expect(decision.accepted).toBe(false);
    expect(decision.reason).toContain("暂停");
  });

  it("rejects inside quiet hours", () => {
    const decision = selectCandidate(
      [memoryCandidate],
      context({ preferences: { quietStart: "11:00", quietEnd: "13:00" } }),
    );
    expect(decision.accepted).toBe(false);
    expect(decision.reason).toContain("静默");
  });

  it("rejects after reaching the daily cap", () => {
    const decision = selectCandidate([memoryCandidate], context({ recentProactiveCount24h: 2 }));
    expect(decision.accepted).toBe(false);
    expect(decision.reason).toContain("上限");
  });

  it("rejects before the minimum gap has elapsed", () => {
    const decision = selectCandidate([memoryCandidate], context({ lastProactiveAt: hoursAgo(11) }));
    expect(decision.accepted).toBe(false);
    expect(decision.reason).toContain("间隔");
  });

  it("rejects when there are no candidates", () => {
    const decision = selectCandidate([], context());
    expect(decision.accepted).toBe(false);
    expect(decision.reason).toContain("没有可用");
  });

  it("rejects candidates below the recommendation threshold", () => {
    const decision = selectCandidate(
      [greetingCandidate],
      context({ relationshipFit: 0, recentProactiveCount24h: 0 }),
    );
    expect(decision.accepted).toBe(false);
    expect(decision.score).toBe(0.3);
    expect(decision.reason).toContain("阈值");
  });

  it("prefers the higher scoring candidate", () => {
    const decision = selectCandidate([greetingCandidate, memoryCandidate], context());
    expect(decision.accepted).toBe(true);
    expect(decision.candidate?.kind).toBe("memory_followup");
  });

  it("explains the preference adjustment when dislikes lower an accepted score", () => {
    const decision = selectCandidate(
      [memoryCandidate],
      context({ kindDislikes: { memory_followup: 1 } }),
    );
    expect(decision.accepted).toBe(true);
    expect(decision.score).toBe(0.75);
    expect(decision.reason).toContain("记忆回访");
    expect(decision.reason).toContain("偏好调整");
    expect(decision.reason).toContain("近 14 天");
  });

  it("rejects with the downweighting reason when dislikes push the score below the threshold", () => {
    const decision = selectCandidate(
      [greetingCandidate],
      context({ kindDislikes: { greeting: 1 } }),
    );
    expect(decision.accepted).toBe(false);
    expect(decision.score).toBe(0.45);
    expect(decision.reason).toContain("近期同类主动消息反馈不佳，已降频");
  });

  it("keeps the generic threshold reason when the score is below it even without dislikes", () => {
    const decision = selectCandidate(
      [greetingCandidate],
      context({ relationshipFit: 0, kindDislikes: { greeting: 1 } }),
    );
    expect(decision.accepted).toBe(false);
    expect(decision.reason).toContain("阈值");
    expect(decision.reason).not.toContain("反馈不佳");
  });

  it("still accepts a high scoring kind when other kinds accumulate dislikes", () => {
    const decision = selectCandidate(
      [greetingCandidate, memoryCandidate],
      context({ kindDislikes: { greeting: 3 } }),
    );
    expect(decision.accepted).toBe(true);
    expect(decision.candidate?.kind).toBe("memory_followup");
    expect(decision.reason).not.toContain("偏好调整");
  });
});
