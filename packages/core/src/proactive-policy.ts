import type { ProactiveFrequency, ProactiveTriggerKind } from "@secho/contracts";

export const PROACTIVE_SCORE_THRESHOLD = 0.5;

const DISLIKE_PENALTY_STEP = 0.15;
const DISLIKE_PENALTY_MAX_COUNT = 3;
const DISLIKE_WINDOW_LABEL = "近 14 天";
const DAILY_CAP: Record<ProactiveFrequency, number> = { low: 1, normal: 2, high: 3 };
const MIN_GAP_HOURS: Record<ProactiveFrequency, number> = { low: 24, normal: 12, high: 6 };
const CANDIDATE_PRIORITY: Record<ProactiveTriggerKind, number> = {
  memory_followup: 0,
  reconnect: 1,
  greeting: 2,
};

export interface LocalTime {
  localDate: string;
  localHour: number;
  localMinute: number;
}

export interface ProactivePreferencesWindow {
  enabled: boolean;
  frequency: ProactiveFrequency;
  quietStart: string;
  quietEnd: string;
  timezone: string;
  pausedUntil: Date | null;
}

export interface ProactiveMemorySignal {
  memoryId: string;
  summary: string;
  sourceMessageAt: Date;
}

export interface ProactiveCandidate {
  kind: ProactiveTriggerKind;
  reason: string;
  baseScore: number;
  sourceMemoryId?: string;
}

export interface BuildTriggerCandidatesInput {
  now: Date;
  lastUserMessageAt: Date | null;
  lastAssistantMessageAt: Date | null;
  recentMemory: ProactiveMemorySignal | null;
  lastProactiveAt: Date | null;
  localHour: number;
}

export interface ScoreContext {
  relationshipFit: number;
  recentProactiveCount24h: number;
  hasUnansweredUserMessage: boolean;
  kindDislikes?: Partial<Record<ProactiveTriggerKind, number>>;
}

export interface CandidateSelectionContext extends ScoreContext {
  now: Date;
  preferences: ProactivePreferencesWindow;
  lastProactiveAt: Date | null;
}

export interface ProactiveDecision {
  accepted: boolean;
  candidate: ProactiveCandidate | null;
  score: number;
  reason: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundScore(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function hoursBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / 3_600_000;
}

function quietMinutes(value: string): number {
  const [hour, minute] = value.split(":");
  return Number(hour) * 60 + Number(minute);
}

export function kindDislikeAdjustment(
  kind: ProactiveTriggerKind,
  kindDislikes: Partial<Record<ProactiveTriggerKind, number>> | undefined,
): { penalty: number; count: number } {
  const count = Math.min(Math.max(0, kindDislikes?.[kind] ?? 0), DISLIKE_PENALTY_MAX_COUNT);
  return { penalty: roundScore(DISLIKE_PENALTY_STEP * count), count };
}

export function getLocalTime(now: Date, timeZone: string): LocalTime {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    localDate: `${read("year")}-${read("month")}-${read("day")}`,
    localHour: Number(read("hour")),
    localMinute: Number(read("minute")),
  };
}

export function isWithinQuietHours(now: Date, preferences: ProactivePreferencesWindow): boolean {
  const start = quietMinutes(preferences.quietStart);
  const end = quietMinutes(preferences.quietEnd);
  if (start === end) return false;
  const { localHour, localMinute } = getLocalTime(now, preferences.timezone);
  const current = localHour * 60 + localMinute;
  if (start < end) return current >= start && current < end;
  return current >= start || current < end;
}

export function isPaused(now: Date, preferences: ProactivePreferencesWindow): boolean {
  return preferences.pausedUntil !== null && now.getTime() < preferences.pausedUntil.getTime();
}

export function dailyCap(frequency: ProactiveFrequency): number {
  return DAILY_CAP[frequency];
}

export function minGapHours(frequency: ProactiveFrequency): number {
  return MIN_GAP_HOURS[frequency];
}

function isGreetingHour(localHour: number): boolean {
  return (localHour >= 8 && localHour <= 10) || (localHour >= 21 && localHour <= 22);
}

export function isMemoryFollowupWindow(sourceMessageAt: Date, now: Date): boolean {
  const age = hoursBetween(sourceMessageAt, now);
  return age >= 24 && age <= 72;
}

export function buildTriggerCandidates(input: BuildTriggerCandidatesInput): ProactiveCandidate[] {
  const candidates: ProactiveCandidate[] = [];
  if (input.recentMemory !== null) {
    if (isMemoryFollowupWindow(input.recentMemory.sourceMessageAt, input.now)) {
      candidates.push({
        kind: "memory_followup",
        reason: `记忆回访：${input.recentMemory.summary}`,
        baseScore: 0.9,
        sourceMemoryId: input.recentMemory.memoryId,
      });
    }
  }
  if (input.lastUserMessageAt !== null) {
    const silentHours = hoursBetween(input.lastUserMessageAt, input.now);
    const answered =
      input.lastAssistantMessageAt !== null &&
      input.lastAssistantMessageAt.getTime() >= input.lastUserMessageAt.getTime();
    if (silentHours >= 48 && answered) {
      candidates.push({
        kind: "reconnect",
        reason: `用户已经 ${Math.floor(silentHours / 24)} 天没有发消息了`,
        baseScore: 0.75,
      });
    }
  }
  const greetingGapOk =
    input.lastProactiveAt === null || hoursBetween(input.lastProactiveAt, input.now) >= 24;
  if (isGreetingHour(input.localHour) && greetingGapOk) {
    const label = input.localHour <= 10 ? "早间" : "晚间";
    candidates.push({
      kind: "greeting",
      reason: `${label}问候（本地时间 ${input.localHour} 点）`,
      baseScore: 0.6,
    });
  }
  return candidates;
}

export function scoreCandidate(candidate: ProactiveCandidate, context: ScoreContext): number {
  const fit = clamp(context.relationshipFit, 0, 1);
  const recent = Math.max(0, context.recentProactiveCount24h);
  const penalty = 0.2 * recent + (context.hasUnansweredUserMessage ? 0.3 : 0);
  const dislike = kindDislikeAdjustment(candidate.kind, context.kindDislikes);
  return roundScore(
    clamp(candidate.baseScore * (0.5 + 0.5 * fit) - penalty - dislike.penalty, 0, 1),
  );
}

function reject(reason: string, score = 0): ProactiveDecision {
  return { accepted: false, candidate: null, score, reason };
}

export function selectCandidate(
  candidates: readonly ProactiveCandidate[],
  context: CandidateSelectionContext,
): ProactiveDecision {
  const { now, preferences } = context;
  if (!preferences.enabled) return reject("主动消息已关闭");
  if (isPaused(now, preferences))
    return reject(`主动消息已暂停至 ${preferences.pausedUntil?.toISOString() ?? ""}`);
  if (isWithinQuietHours(now, preferences))
    return reject(`当前处于静默时段 ${preferences.quietStart}-${preferences.quietEnd}`);
  const cap = dailyCap(preferences.frequency);
  if (context.recentProactiveCount24h >= cap)
    return reject(
      `24 小时内已发送 ${context.recentProactiveCount24h} 条，达到 ${preferences.frequency} 频率上限 ${cap} 条`,
    );
  if (context.lastProactiveAt !== null) {
    const gap = hoursBetween(context.lastProactiveAt, now);
    const required = minGapHours(preferences.frequency);
    if (gap < required)
      return reject(`距上次主动消息 ${gap.toFixed(1)} 小时，未达到最小间隔 ${required} 小时`);
  }
  if (candidates.length === 0) return reject("当前没有可用的主动触发");
  const scored = candidates.map((candidate, index) => ({
    candidate,
    index,
    score: scoreCandidate(candidate, context),
  }));
  scored.sort(
    (left, right) =>
      right.score - left.score ||
      CANDIDATE_PRIORITY[left.candidate.kind] - CANDIDATE_PRIORITY[right.candidate.kind] ||
      left.index - right.index,
  );
  const best = scored[0];
  if (best === undefined) return reject("当前没有可用的主动触发");
  const dislike = kindDislikeAdjustment(best.candidate.kind, context.kindDislikes);
  if (best.score < PROACTIVE_SCORE_THRESHOLD) {
    if (dislike.penalty > 0 && best.score + dislike.penalty >= PROACTIVE_SCORE_THRESHOLD)
      return reject(
        `近期同类主动消息反馈不佳，已降频（候选 ${best.candidate.kind} 评分 ${best.score.toFixed(3)} 低于推荐阈值 ${PROACTIVE_SCORE_THRESHOLD}）`,
        best.score,
      );
    return reject(
      `候选 ${best.candidate.kind} 评分 ${best.score.toFixed(3)} 低于推荐阈值 ${PROACTIVE_SCORE_THRESHOLD}`,
      best.score,
    );
  }
  const fit = clamp(context.relationshipFit, 0, 1);
  const dislikeNote =
    dislike.penalty > 0
      ? `；偏好调整：${DISLIKE_WINDOW_LABEL}同类 dislike ${dislike.count} 次，评分减 ${dislike.penalty.toFixed(2)}`
      : "";
  return {
    accepted: true,
    candidate: best.candidate,
    score: best.score,
    reason: `${best.candidate.reason}；评分 ${best.score.toFixed(3)}（关系亲和 ${fit.toFixed(2)}，24 小时内已发 ${context.recentProactiveCount24h} 条）${dislikeNote}`,
  };
}
