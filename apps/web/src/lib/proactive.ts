import {
  updateProactivePreferencesInputSchema,
  type ProactiveFeedbackRating,
  type ProactiveFrequency,
  type ProactivePreferencesDto,
  type ProactiveTriggerDto,
  type ProactiveTriggerKind,
  type ProactiveTriggerStatus,
  type UpdateProactivePreferencesInput,
} from "@secho/contracts";
import { formatDateTime } from "./time.ts";

export const PROACTIVE_FREQUENCY_LABELS: Record<ProactiveFrequency, string> = {
  low: "少",
  normal: "正常",
  high: "多",
};

export const PROACTIVE_FREQUENCY_ORDER: readonly ProactiveFrequency[] = ["low", "normal", "high"];

export const PROACTIVE_TRIGGER_KIND_LABELS: Record<ProactiveTriggerKind, string> = {
  greeting: "问候",
  reconnect: "重新联系",
  memory_followup: "记忆跟进",
};

export const PROACTIVE_TRIGGER_STATUS_LABELS: Record<ProactiveTriggerStatus, string> = {
  pending: "待发",
  sent: "已发送",
  skipped: "已跳过",
  failed: "失败",
};

export const PROACTIVE_TRIGGER_LIST_LIMIT = 10;

export function sortProactiveTriggers(
  triggers: readonly ProactiveTriggerDto[],
): ProactiveTriggerDto[] {
  return [...triggers].sort((left, right) => {
    const byCreatedAt = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    if (byCreatedAt !== 0) return byCreatedAt;
    return right.id.localeCompare(left.id);
  });
}

export type ProactivePauseState = "none" | "paused" | "expired";

export function proactivePauseState(pausedUntil: string | null, now: number): ProactivePauseState {
  if (pausedUntil === null) return "none";
  return Date.parse(pausedUntil) > now ? "paused" : "expired";
}

export function proactivePauseLabel(pausedUntil: string | null, now: number): string {
  if (pausedUntil === null) return "未暂停";
  if (Date.parse(pausedUntil) <= now) return "已过期";
  return `已暂停至 ${formatDateTime(pausedUntil)}`;
}

export function quietHoursLabel(quietStart: string, quietEnd: string): string {
  return `${quietStart}–${quietEnd}`;
}

export interface ProactivePreferencesFormValues {
  enabled: boolean;
  frequency: ProactiveFrequency;
  quietStart: string;
  quietEnd: string;
}

export function proactiveFormFromPreferences(
  preferences: ProactivePreferencesDto,
): ProactivePreferencesFormValues {
  return {
    enabled: preferences.enabled,
    frequency: preferences.frequency,
    quietStart: preferences.quietStart,
    quietEnd: preferences.quietEnd,
  };
}

export function toUpdateProactivePreferencesInput(
  values: ProactivePreferencesFormValues,
): UpdateProactivePreferencesInput {
  return {
    enabled: values.enabled,
    frequency: values.frequency,
    quietStart: values.quietStart,
    quietEnd: values.quietEnd,
  };
}

export function validateProactivePreferencesForm(
  values: ProactivePreferencesFormValues,
): string | null {
  const parsed = updateProactivePreferencesInputSchema.safeParse(
    toUpdateProactivePreferencesInput(values),
  );
  if (parsed.success) return null;
  return parsed.error.issues[0]?.message ?? "设置格式不正确";
}

export type ProactiveFeedbackState =
  | { status: "idle" }
  | { status: "submitting"; rating: ProactiveFeedbackRating }
  | { status: "recorded"; rating: ProactiveFeedbackRating }
  | { status: "failed"; rating: ProactiveFeedbackRating; message: string };

export type ProactiveFeedbackEvent =
  | { type: "submit"; rating: ProactiveFeedbackRating }
  | { type: "recorded" }
  | { type: "failed"; message: string };

export const IDLE_PROACTIVE_FEEDBACK: ProactiveFeedbackState = { status: "idle" };

export function transitionProactiveFeedback(
  state: ProactiveFeedbackState,
  event: ProactiveFeedbackEvent,
): ProactiveFeedbackState {
  if (event.type === "submit") {
    if (state.status === "submitting" || state.status === "recorded") return state;
    return { status: "submitting", rating: event.rating };
  }
  if (state.status !== "submitting") return state;
  if (event.type === "recorded") return { status: "recorded", rating: state.rating };
  return { status: "failed", rating: state.rating, message: event.message };
}
