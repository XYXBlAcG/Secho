import { describe, expect, it } from "vitest";
import {
  proactiveFeedbackInputSchema,
  proactiveFeedbackSchema,
  proactivePreferencesSchema,
  proactiveQuietTimeSchema,
  proactiveTimeZoneSchema,
  proactiveTriggerListSchema,
  proactiveTriggerSchema,
  updateProactivePreferencesInputSchema,
} from "./proactive.ts";

const CHARACTER_ID = "00000000-0000-4000-8000-000000000001";
const MESSAGE_ID = "00000000-0000-4000-8000-000000000002";
const TRIGGER_ID = "00000000-0000-4000-8000-000000000003";

describe("proactiveQuietTimeSchema", () => {
  it.each(["00:00", "08:00", "23:59"])("accepts %s", (value) => {
    expect(proactiveQuietTimeSchema.safeParse(value).success).toBe(true);
  });

  it.each(["8:00", "24:00", "23:60", "23:00:00", "", "晚上"])("rejects %s", (value) => {
    expect(proactiveQuietTimeSchema.safeParse(value).success).toBe(false);
  });
});

describe("proactiveTimeZoneSchema", () => {
  it.each(["UTC", "Asia/Shanghai", "America/New_York"])("accepts %s", (value) => {
    expect(proactiveTimeZoneSchema.safeParse(value).success).toBe(true);
  });

  it.each(["Mars/Olympus", "not a timezone", "x".repeat(65)])("rejects %s", (value) => {
    expect(proactiveTimeZoneSchema.safeParse(value).success).toBe(false);
  });
});

describe("proactivePreferencesSchema", () => {
  it("parses preferences with a nullable pause", () => {
    const parsed = proactivePreferencesSchema.parse({
      characterId: CHARACTER_ID,
      enabled: true,
      frequency: "normal",
      quietStart: "23:00",
      quietEnd: "08:00",
      timezone: "UTC",
      pausedUntil: null,
      updatedAt: "2026-11-16T00:00:00.000Z",
    });
    expect(parsed.frequency).toBe("normal");
    expect(parsed.pausedUntil).toBeNull();
  });

  it("rejects an unknown frequency", () => {
    const result = proactivePreferencesSchema.safeParse({
      characterId: CHARACTER_ID,
      enabled: true,
      frequency: "extreme",
      quietStart: "23:00",
      quietEnd: "08:00",
      timezone: "UTC",
      pausedUntil: null,
      updatedAt: "2026-11-16T00:00:00.000Z",
    });
    expect(result.success).toBe(false);
  });
});

describe("updateProactivePreferencesInputSchema", () => {
  it("accepts a partial update", () => {
    const parsed = updateProactivePreferencesInputSchema.parse({ frequency: "high" });
    expect(parsed).toEqual({ frequency: "high" });
  });

  it("accepts clearing a pause", () => {
    expect(updateProactivePreferencesInputSchema.parse({ pausedUntil: null })).toEqual({
      pausedUntil: null,
    });
  });

  it("rejects invalid quiet hours and timezones", () => {
    expect(updateProactivePreferencesInputSchema.safeParse({ quietStart: "25:00" }).success).toBe(
      false,
    );
    expect(
      updateProactivePreferencesInputSchema.safeParse({ timezone: "Mars/Olympus" }).success,
    ).toBe(false);
  });
});

describe("proactiveTriggerSchema", () => {
  const trigger = {
    id: TRIGGER_ID,
    characterId: CHARACTER_ID,
    kind: "memory_followup",
    reason: "记忆回访：用户提过周末考试",
    score: 0.875,
    status: "pending",
    messageId: null,
    createdAt: "2026-11-16T00:00:00.000Z",
    sentAt: null,
  };

  it("parses a trigger and list", () => {
    expect(proactiveTriggerSchema.parse(trigger).kind).toBe("memory_followup");
    expect(proactiveTriggerListSchema.parse([trigger])).toHaveLength(1);
  });

  it("rejects a score outside 0..1 and unknown status", () => {
    expect(proactiveTriggerSchema.safeParse({ ...trigger, score: 1.5 }).success).toBe(false);
    expect(proactiveTriggerSchema.safeParse({ ...trigger, status: "queued" }).success).toBe(false);
  });
});

describe("proactiveFeedbackInputSchema", () => {
  it("parses a rating with a note", () => {
    expect(proactiveFeedbackInputSchema.parse({ rating: "like", note: "正好想聊" })).toEqual({
      rating: "like",
      note: "正好想聊",
    });
  });

  it("rejects an unknown rating and an overlong note", () => {
    expect(proactiveFeedbackInputSchema.safeParse({ rating: "love" }).success).toBe(false);
    expect(
      proactiveFeedbackInputSchema.safeParse({ rating: "dislike", note: "字".repeat(201) }).success,
    ).toBe(false);
  });
});

describe("proactiveFeedbackSchema", () => {
  it("parses a feedback record", () => {
    const parsed = proactiveFeedbackSchema.parse({
      id: TRIGGER_ID,
      characterId: CHARACTER_ID,
      messageId: MESSAGE_ID,
      triggerId: TRIGGER_ID,
      rating: "dislike",
      note: null,
      createdAt: "2026-11-16T00:00:00.000Z",
    });
    expect(parsed.triggerId).toBe(TRIGGER_ID);
  });
});
