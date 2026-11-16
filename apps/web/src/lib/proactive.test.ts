import type { ProactivePreferencesDto, ProactiveTriggerDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  IDLE_PROACTIVE_FEEDBACK,
  PROACTIVE_FREQUENCY_LABELS,
  PROACTIVE_TRIGGER_KIND_LABELS,
  PROACTIVE_TRIGGER_STATUS_LABELS,
  proactiveFormFromPreferences,
  proactivePauseLabel,
  proactivePauseState,
  quietHoursLabel,
  sortProactiveTriggers,
  toUpdateProactivePreferencesInput,
  transitionProactiveFeedback,
  validateProactivePreferencesForm,
  type ProactiveFeedbackState,
} from "./proactive.ts";

const CHARACTER_ID = "00000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-11-16T02:00:00.000Z");

function preferences(overrides: Partial<ProactivePreferencesDto> = {}): ProactivePreferencesDto {
  return {
    characterId: CHARACTER_ID,
    enabled: true,
    frequency: "normal",
    quietStart: "23:00",
    quietEnd: "08:00",
    timezone: "UTC",
    pausedUntil: null,
    updatedAt: "2026-11-16T01:00:00.000Z",
    ...overrides,
  };
}

function trigger(
  id: string,
  createdAt: string,
  overrides: Partial<ProactiveTriggerDto> = {},
): ProactiveTriggerDto {
  return {
    id,
    characterId: CHARACTER_ID,
    kind: "greeting",
    reason: "晚上好",
    score: 0.6,
    status: "sent",
    messageId: null,
    createdAt,
    sentAt: null,
    ...overrides,
  };
}

describe("中文映射", () => {
  it("频率映射覆盖 low/normal/high", () => {
    expect(PROACTIVE_FREQUENCY_LABELS).toEqual({ low: "少", normal: "正常", high: "多" });
  });

  it("触发类型映射覆盖三种类型", () => {
    expect(PROACTIVE_TRIGGER_KIND_LABELS).toEqual({
      greeting: "问候",
      reconnect: "重新联系",
      memory_followup: "记忆跟进",
    });
  });

  it("触发状态映射覆盖四种状态", () => {
    expect(PROACTIVE_TRIGGER_STATUS_LABELS).toEqual({
      pending: "待发",
      sent: "已发送",
      skipped: "已跳过",
      failed: "失败",
    });
  });
});

describe("暂停状态", () => {
  it("未设置暂停时为 none", () => {
    expect(proactivePauseState(null, NOW)).toBe("none");
    expect(proactivePauseLabel(null, NOW)).toBe("未暂停");
  });

  it("结束时间晚于当前时间为已暂停", () => {
    const pausedUntil = new Date(NOW + 24 * 60 * 60 * 1000).toISOString();
    expect(proactivePauseState(pausedUntil, NOW)).toBe("paused");
    expect(proactivePauseLabel(pausedUntil, NOW)).toContain("已暂停至");
  });

  it("结束时间已到或已过为已过期", () => {
    expect(proactivePauseState(new Date(NOW).toISOString(), NOW)).toBe("expired");
    expect(proactivePauseState(new Date(NOW - 1).toISOString(), NOW)).toBe("expired");
    expect(proactivePauseLabel(new Date(NOW - 1).toISOString(), NOW)).toBe("已过期");
  });
});

describe("审计列表", () => {
  it("按 createdAt 倒序且不修改入参", () => {
    const triggers = [
      trigger("00000000-0000-4000-8000-000000000011", "2026-11-15T10:00:00.000Z"),
      trigger("00000000-0000-4000-8000-000000000012", "2026-11-16T10:00:00.000Z"),
      trigger("00000000-0000-4000-8000-000000000013", "2026-11-14T10:00:00.000Z"),
    ];
    expect(sortProactiveTriggers(triggers).map((item) => item.id)).toEqual([
      "00000000-0000-4000-8000-000000000012",
      "00000000-0000-4000-8000-000000000011",
      "00000000-0000-4000-8000-000000000013",
    ]);
    expect(triggers.map((item) => item.id)).toEqual([
      "00000000-0000-4000-8000-000000000011",
      "00000000-0000-4000-8000-000000000012",
      "00000000-0000-4000-8000-000000000013",
    ]);
  });

  it("同一时间按 id 稳定倒序", () => {
    const createdAt = "2026-11-16T10:00:00.000Z";
    const triggers = [
      trigger("00000000-0000-4000-8000-000000000011", createdAt),
      trigger("00000000-0000-4000-8000-000000000012", createdAt),
    ];
    expect(sortProactiveTriggers(triggers).map((item) => item.id)).toEqual([
      "00000000-0000-4000-8000-000000000012",
      "00000000-0000-4000-8000-000000000011",
    ]);
  });
});

describe("静默时间格式化", () => {
  it("输出开始到结束的时间段", () => {
    expect(quietHoursLabel("23:00", "08:00")).toBe("23:00–08:00");
    expect(quietHoursLabel("00:30", "06:15")).toBe("00:30–06:15");
  });
});

describe("偏好表单", () => {
  it("从偏好生成表单值", () => {
    expect(proactiveFormFromPreferences(preferences({ frequency: "high" }))).toEqual({
      enabled: true,
      frequency: "high",
      quietStart: "23:00",
      quietEnd: "08:00",
    });
  });

  it("生成更新输入", () => {
    expect(
      toUpdateProactivePreferencesInput({
        enabled: false,
        frequency: "low",
        quietStart: "22:30",
        quietEnd: "07:30",
      }),
    ).toEqual({
      enabled: false,
      frequency: "low",
      quietStart: "22:30",
      quietEnd: "07:30",
    });
  });

  it("合法表单通过契约校验", () => {
    expect(
      validateProactivePreferencesForm({
        enabled: true,
        frequency: "normal",
        quietStart: "23:00",
        quietEnd: "08:00",
      }),
    ).toBeNull();
  });

  it("非法时间返回契约错误信息", () => {
    expect(
      validateProactivePreferencesForm({
        enabled: true,
        frequency: "normal",
        quietStart: "24:00",
        quietEnd: "08:00",
      }),
    ).toBe("静默时间格式应为 HH:mm");
  });
});

describe("反馈状态机", () => {
  const idle: ProactiveFeedbackState = IDLE_PROACTIVE_FEEDBACK;

  it("提交后进入记录中并保留评分", () => {
    expect(transitionProactiveFeedback(idle, { type: "submit", rating: "like" })).toEqual({
      status: "submitting",
      rating: "like",
    });
  });

  it("成功后进入已记录，且为终态", () => {
    const submitting = transitionProactiveFeedback(idle, { type: "submit", rating: "dislike" });
    const recorded = transitionProactiveFeedback(submitting, { type: "recorded" });
    expect(recorded).toEqual({ status: "recorded", rating: "dislike" });
    expect(transitionProactiveFeedback(recorded, { type: "submit", rating: "like" })).toBe(
      recorded,
    );
    expect(transitionProactiveFeedback(recorded, { type: "failed", message: "x" })).toBe(recorded);
  });

  it("记录中忽略重复提交", () => {
    const submitting = transitionProactiveFeedback(idle, { type: "submit", rating: "like" });
    expect(transitionProactiveFeedback(submitting, { type: "submit", rating: "dislike" })).toBe(
      submitting,
    );
  });

  it("失败后保留评分与错误，并可重试", () => {
    const submitting = transitionProactiveFeedback(idle, { type: "submit", rating: "like" });
    const failed = transitionProactiveFeedback(submitting, { type: "failed", message: "网络异常" });
    expect(failed).toEqual({ status: "failed", rating: "like", message: "网络异常" });
    expect(transitionProactiveFeedback(failed, { type: "submit", rating: "dislike" })).toEqual({
      status: "submitting",
      rating: "dislike",
    });
  });

  it("非记录中状态忽略成功与失败事件", () => {
    expect(transitionProactiveFeedback(idle, { type: "recorded" })).toBe(idle);
    expect(transitionProactiveFeedback(idle, { type: "failed", message: "x" })).toBe(idle);
  });
});
