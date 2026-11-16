import {
  buildTriggerCandidates,
  dailyCap,
  getLocalTime,
  isWithinQuietHours,
  minGapHours,
  relationshipFit,
  scoreCandidate,
  selectCandidate,
  type ProactiveCandidate,
  type ProactiveMemorySignal,
  type ProactivePreferencesWindow,
  type RelationshipState,
} from "@secho/core";
import type { ProactiveTriggerKind } from "../packages/contracts/src/index.ts";
import {
  PROACTIVE_POLICY_EVAL_REPORT,
  escapeTableCell,
  renderAssertionTable,
  writeEvalReportSection,
  type EvalAssertion,
} from "./eval-report.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const TICK_MS = 15 * MINUTE_MS;
const TICKS_PER_DAY = DAY_MS / TICK_MS;
const SIM_DAYS = 7;
const TOTAL_TICKS = TICKS_PER_DAY * SIM_DAYS;
const MAX_TOTAL_SENDS = 14;
const SIM_START = new Date("2026-11-16T00:00:00.000Z");
const USER_SILENT_SINCE = new Date(SIM_START.getTime() - 3 * DAY_MS);
const MEMORY_SOURCE_AT = new Date(SIM_START.getTime() - 36 * HOUR_MS);
const QUIET_MARKER = "静默时段";
const DISLIKE_REASON_MARKER = "近期同类主动消息反馈不佳，已降频";
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const RELATIONSHIP: RelationshipState = {
  userId: "sim-user",
  characterId: "sim-character",
  familiarity: 70,
  trust: 80,
  affection: 60,
  tension: 20,
  stage: "close",
  intent: "friend",
  interactionCount: 40,
  lastInteractionAt: USER_SILENT_SINCE,
  createdAt: new Date(SIM_START.getTime() - 60 * DAY_MS),
  updatedAt: USER_SILENT_SINCE,
};
const RELATIONSHIP_FIT = relationshipFit(RELATIONSHIP);
const PREFERENCES: ProactivePreferencesWindow = {
  enabled: true,
  frequency: "normal",
  quietStart: "23:00",
  quietEnd: "08:00",
  timezone: "UTC",
  pausedUntil: null,
};
const MEMORY: ProactiveMemorySignal = {
  memoryId: "sim-memory",
  summary: "用户提过周末要参加考试",
  sourceMessageAt: MEMORY_SOURCE_AT,
};

interface PauseWindow {
  from: Date;
  until: Date;
}

interface SimulationConfig {
  enabled: boolean;
  pausedWindow: PauseWindow | null;
  kindDislikes: Partial<Record<ProactiveTriggerKind, number>>;
  engagedUser: boolean;
}

interface SentRecord {
  at: Date;
  kind: ProactiveTriggerKind;
  score: number;
  reason: string;
}

interface DecisionRecord {
  at: Date;
  accepted: boolean;
  reason: string;
}

interface DayRecord {
  localDate: string;
  sends: SentRecord[];
  quietSkips: number;
  otherSkips: number;
}

interface SimulationResult {
  config: SimulationConfig;
  decisions: DecisionRecord[];
  sends: SentRecord[];
  days: DayRecord[];
  lastProactiveKind: ProactiveTriggerKind | null;
}

function scenario(overrides: Partial<SimulationConfig>): SimulationConfig {
  return {
    enabled: true,
    pausedWindow: null,
    kindDislikes: {},
    engagedUser: false,
    ...overrides,
  };
}

function pausedUntilAt(now: Date, window: PauseWindow | null): Date | null {
  if (window === null) return null;
  return now >= window.from && now < window.until ? window.until : null;
}

function runSimulation(config: SimulationConfig): SimulationResult {
  const decisions: DecisionRecord[] = [];
  const sends: SentRecord[] = [];
  const days: DayRecord[] = [];
  for (let day = 0; day < SIM_DAYS; day += 1) {
    const at = new Date(SIM_START.getTime() + day * DAY_MS);
    days.push({
      localDate: getLocalTime(at, PREFERENCES.timezone).localDate,
      sends: [],
      quietSkips: 0,
      otherSkips: 0,
    });
  }
  let lastSentAt: Date | null = null;
  let lastProactiveKind: ProactiveTriggerKind | null = null;
  for (let tick = 0; tick < TOTAL_TICKS; tick += 1) {
    const now = new Date(SIM_START.getTime() + tick * TICK_MS);
    const preferences: ProactivePreferencesWindow = {
      ...PREFERENCES,
      enabled: config.enabled,
      pausedUntil: pausedUntilAt(now, config.pausedWindow),
    };
    const localTime = getLocalTime(now, preferences.timezone);
    const lastUserMessageAt = config.engagedUser
      ? new Date(now.getTime() - 2 * HOUR_MS)
      : USER_SILENT_SINCE;
    const lastAssistantMessageAt = config.engagedUser
      ? new Date(now.getTime() - HOUR_MS)
      : new Date(USER_SILENT_SINCE.getTime() + 5 * MINUTE_MS);
    const recentProactiveCount24h = sends.filter(
      (send) => send.at.getTime() >= now.getTime() - DAY_MS,
    ).length;
    const candidates = buildTriggerCandidates({
      now,
      lastUserMessageAt,
      lastAssistantMessageAt,
      recentMemory: config.engagedUser ? null : MEMORY,
      lastProactiveAt: lastSentAt,
      localHour: localTime.localHour,
    });
    const decision = selectCandidate(candidates, {
      now,
      preferences,
      lastProactiveAt: lastSentAt,
      relationshipFit: RELATIONSHIP_FIT,
      recentProactiveCount24h,
      hasUnansweredUserMessage: lastUserMessageAt.getTime() > lastAssistantMessageAt.getTime(),
      kindDislikes: config.kindDislikes,
    });
    decisions.push({ at: now, accepted: decision.accepted, reason: decision.reason });
    const day = days.find((item) => item.localDate === localTime.localDate);
    if (day === undefined) continue;
    if (decision.accepted && decision.candidate !== null) {
      const record: SentRecord = {
        at: now,
        kind: decision.candidate.kind,
        score: decision.score,
        reason: decision.reason,
      };
      sends.push(record);
      day.sends.push(record);
      lastSentAt = now;
      lastProactiveKind = decision.candidate.kind;
    } else if (decision.reason.includes(QUIET_MARKER)) {
      day.quietSkips += 1;
    } else {
      day.otherSkips += 1;
    }
  }
  return { config, decisions, sends, days, lastProactiveKind };
}

function minimumSendGapHours(result: SimulationResult): number | null {
  let minimum: number | null = null;
  for (const [index, send] of result.sends.entries()) {
    if (index === 0) continue;
    const previous = result.sends[index - 1];
    if (previous === undefined) continue;
    const gap = (send.at.getTime() - previous.at.getTime()) / HOUR_MS;
    if (minimum === null || gap < minimum) minimum = gap;
  }
  return minimum;
}

function quietSendCount(result: SimulationResult): number {
  return result.sends.filter((send) => isWithinQuietHours(send.at, PREFERENCES)).length;
}

function duplicateSendTicks(result: SimulationResult): number {
  const counts = new Map<number, number>();
  for (const send of result.sends)
    counts.set(send.at.getTime(), (counts.get(send.at.getTime()) ?? 0) + 1);
  let duplicates = 0;
  for (const count of counts.values()) if (count > 1) duplicates += 1;
  return duplicates;
}

function sendsInWindow(result: SimulationResult, window: PauseWindow | null): number {
  if (window === null) return 0;
  return result.sends.filter((send) => send.at >= window.from && send.at < window.until).length;
}

function dislikeRejections(result: SimulationResult): number {
  return result.decisions.filter(
    (decision) => !decision.accepted && decision.reason.includes(DISLIKE_REASON_MARKER),
  ).length;
}

function kindSummary(sends: readonly SentRecord[]): string {
  const counts = new Map<ProactiveTriggerKind, number>();
  for (const send of sends) counts.set(send.kind, (counts.get(send.kind) ?? 0) + 1);
  return [...counts.entries()].map(([kind, count]) => `${kind}×${count}`).join("、");
}

function weekdayLabel(localDate: string): string {
  const parsed = new Date(`${localDate}T00:00:00.000Z`);
  return WEEKDAYS[parsed.getUTCDay()] ?? localDate;
}

function assertion(
  item: string,
  expectation: string,
  actual: string,
  passed: boolean,
): EvalAssertion {
  return { item, expectation, actual, passed };
}

function renderTimeline(baseline: SimulationResult): string {
  const rows = baseline.days.map(
    (day) =>
      `| ${day.localDate} | ${weekdayLabel(day.localDate)} | ${day.sends.length} | ${kindSummary(day.sends) || "—"} | ${day.quietSkips} | ${day.otherSkips} |`,
  );
  const quietTotal = baseline.days.reduce((total, day) => total + day.quietSkips, 0);
  const otherTotal = baseline.days.reduce((total, day) => total + day.otherSkips, 0);
  return [
    "| 日期 | 星期 | 发送次数 | 发送 kind | 静默跳过 | 其他跳过 |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
    `| 合计 | 7 天 | ${baseline.sends.length} | ${kindSummary(baseline.sends)} | ${quietTotal} | ${otherTotal} |`,
  ].join("\n");
}

function renderFeedback(
  engagedBaseline: SimulationResult,
  engagedDisliked: SimulationResult,
): string {
  const greetingCandidate: ProactiveCandidate = {
    kind: "greeting",
    reason: "仿真问候",
    baseScore: 0.6,
  };
  const baseContext = {
    relationshipFit: RELATIONSHIP_FIT,
    recentProactiveCount24h: 0,
    hasUnansweredUserMessage: false,
  };
  const baseScore = scoreCandidate(greetingCandidate, baseContext);
  const dislikedScore = scoreCandidate(greetingCandidate, {
    ...baseContext,
    kindDislikes: { greeting: 2 },
  });
  const acceptedDecision = engagedBaseline.decisions.find((decision) => decision.accepted);
  const sampleReason =
    engagedDisliked.decisions.find((decision) => decision.reason.includes(DISLIKE_REASON_MARKER))
      ?.reason ?? "无";
  return [
    `- 注入：\`kindDislikes = { greeting: 2 }\`；greeting 评分 0.6 × (0.5 + 0.5 × ${RELATIONSHIP_FIT.toFixed(2)}) = ${baseScore.toFixed(3)}，减 0.15 × 2 = 0.30 后为 ${dislikedScore.toFixed(3)} < 阈值 0.5。`,
    "",
    "| 场景 | greeting 发送数 | 反馈降频拒绝 | 示例原因 |",
    "| --- | --- | --- | --- |",
    `| 近期互动（无 dislike） | ${engagedBaseline.sends.length} | 0 | ${escapeTableCell(acceptedDecision?.reason ?? "—")} |`,
    `| 近期互动 + greeting dislike=2 | ${engagedDisliked.sends.length} | ${dislikeRejections(engagedDisliked)} | ${escapeTableCell(sampleReason)} |`,
    "",
    `- 注入后 greeting 发送数 ${engagedBaseline.sends.length} → ${engagedDisliked.sends.length}，拒绝原因出现「${DISLIKE_REASON_MARKER}」，反馈降频生效。`,
  ].join("\n");
}

async function writeReport(state: {
  assertions: EvalAssertion[];
  baseline: SimulationResult;
  paused: SimulationResult;
  disabled: SimulationResult;
  engagedBaseline: SimulationResult;
  engagedDisliked: SimulationResult;
  maxDailySends: number;
  minGap: number | null;
  quietTotal: number;
  duplicateTicks: number;
  emptyReasons: number;
  totalDecisions: number;
  pausedWindow: PauseWindow;
}): Promise<void> {
  await writeEvalReportSection(
    PROACTIVE_POLICY_EVAL_REPORT,
    "method",
    [
      `- 运行时间：${new Date().toISOString()}`,
      "- 运行方式：`pnpm eval:proactive-policy`，纯确定性仿真：不连接数据库、不调用模型，直接调用 [buildTriggerCandidates / selectCandidate](../../packages/core/src/proactive-policy.ts)，反馈口径与 worker 的 14 天聚合一致（[proactive-tick.ts](../../apps/worker/src/proactive-tick.ts)）。",
      `- 时间轴：${SIM_START.toISOString()}（周一 00:00 UTC）起，15 分钟一步 × ${TOTAL_TICKS} tick = ${SIM_DAYS} 天。`,
      `- 默认偏好：enabled=true、frequency=normal（日上限 ${dailyCap("normal")} 条、最小间隔 ${minGapHours("normal")} 小时）、静默 23:00–08:00、时区 UTC、未暂停。`,
      `- 关系与用户：relationshipFit=${RELATIONSHIP_FIT.toFixed(2)}（trust 80 / familiarity 70）；记忆来源消息 36 小时前（memory_followup 窗口 1–3 天）；最后用户消息 3 天前且已回复（≥48 小时沉默，reconnect 候选可用）；用户不回复主动消息，发送只更新 lastSentAt、日计数与 lastProactiveKind。`,
      `- 场景：基准 ${TOTAL_TICKS} tick；暂停窗口（周三 00:00–周四 00:00 UTC）；关闭（enabled=false）；反馈对照（用户保持近期互动、无记忆，候选只剩 greeting，对比 greeting dislike=2）。`,
    ].join("\n"),
  );
  await writeEvalReportSection(
    PROACTIVE_POLICY_EVAL_REPORT,
    "timeline",
    renderTimeline(state.baseline),
  );
  await writeEvalReportSection(
    PROACTIVE_POLICY_EVAL_REPORT,
    "feedback",
    renderFeedback(state.engagedBaseline, state.engagedDisliked),
  );
  await writeEvalReportSection(
    PROACTIVE_POLICY_EVAL_REPORT,
    "assertions",
    renderAssertionTable(state.assertions),
  );
  await writeEvalReportSection(
    PROACTIVE_POLICY_EVAL_REPORT,
    "limits",
    [
      "- 仿真只覆盖纯策略函数；worker 的仓储读取、真实生成、Outbox 投递与数据库行为由 [tick 单测](../../apps/worker/src/proactive-tick.test.ts)、[Proactive Postgres 集成](../../packages/db/src/proactive-repository.integration.test.ts) 与 [真实 E2E](./2026-11-16-proactive-e2e.md) 覆盖。",
      "- 固定 UTC 时区与 normal 频率；low/high 频率、跨时区与 DST 由策略单测覆盖映射与静默边界，不在本仿真重复。",
      "- relationshipFit 固定 0.76；用户行为只有「完全沉默」与「持续近期互动」两种合成画像，不代表真实用户分布。",
      "- dislike 为注入值，只验证反馈降频的评分与拒绝语义，不代表真实反馈分布或打扰率。",
      "- 断言基于注入后的确定性结果；策略阈值、候选 baseScore 或频率参数变化会同步改变时间线与断言，需要按失败项重新评审。",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const pausedWindow: PauseWindow = {
    from: new Date(SIM_START.getTime() + 2 * DAY_MS),
    until: new Date(SIM_START.getTime() + 3 * DAY_MS),
  };
  const baseline = runSimulation(scenario({}));
  const paused = runSimulation(scenario({ pausedWindow }));
  const disabled = runSimulation(scenario({ enabled: false }));
  const engagedBaseline = runSimulation(scenario({ engagedUser: true }));
  const engagedDisliked = runSimulation(
    scenario({ engagedUser: true, kindDislikes: { greeting: 2 } }),
  );
  const results = [baseline, paused, disabled, engagedBaseline, engagedDisliked];

  const maxDailySends = Math.max(...baseline.days.map((day) => day.sends.length));
  const minGap = minimumSendGapHours(baseline);
  const quietTotal = results.reduce((total, result) => total + quietSendCount(result), 0);
  const duplicateTicks = results.reduce((total, result) => total + duplicateSendTicks(result), 0);
  const totalDecisions = results.reduce((total, result) => total + result.decisions.length, 0);
  const emptyReasons = results.reduce(
    (total, result) =>
      total + result.decisions.filter((decision) => decision.reason.trim().length === 0).length,
    0,
  );
  const pausedWindowSends = sendsInWindow(paused, pausedWindow);
  const baselinePausedWindowSends = sendsInWindow(baseline, pausedWindow);
  const dislikedRejections = dislikeRejections(engagedDisliked);
  const baselineKinds = new Set(baseline.sends.map((send) => send.kind));
  const requiredGap = minGapHours(PREFERENCES.frequency);
  const requiredCap = dailyCap(PREFERENCES.frequency);

  const assertions: EvalAssertion[] = [
    assertion(
      "日发送上限",
      `每天发送 ≤ ${requiredCap} 条（normal 频率）`,
      `最多 ${maxDailySends} 条/天`,
      baseline.days.every((day) => day.sends.length <= requiredCap),
    ),
    assertion(
      "最小发送间隔",
      `相邻发送间隔 ≥ ${requiredGap} 小时`,
      `${minGap?.toFixed(1) ?? "无"} 小时`,
      minGap !== null && minGap >= requiredGap,
    ),
    assertion(
      "静默时段不发送",
      "23:00–08:00（UTC）0 发送",
      `全部场景静默内发送 ${quietTotal} 条`,
      quietTotal === 0,
    ),
    assertion(
      "7 天总发送量",
      `> 0 且 ≤ ${MAX_TOTAL_SENDS} 条`,
      `基准发送 ${baseline.sends.length} 条（${kindSummary(baseline.sends)}）`,
      baseline.sends.length > 0 && baseline.sends.length <= MAX_TOTAL_SENDS,
    ),
    assertion(
      "同一 tick 不重复发送",
      "每个 tick 最多 1 条",
      `重复 tick ${duplicateTicks} 个`,
      duplicateTicks === 0,
    ),
    assertion(
      "候选覆盖",
      "基准出现 memory_followup 与 reconnect",
      `覆盖 ${[...baselineKinds].join("、")}`,
      baselineKinds.has("memory_followup") && baselineKinds.has("reconnect"),
    ),
    assertion(
      "暂停窗口抑制",
      "暂停窗口内 0 发送",
      `暂停窗口内 ${pausedWindowSends} 条（基准同窗口 ${baselinePausedWindowSends} 条）`,
      pausedWindowSends === 0,
    ),
    assertion(
      "关闭后不发送",
      "enabled=false 全天 0 发送且理由为已关闭",
      `发送 ${disabled.sends.length} 条，理由「${disabled.decisions[0]?.reason ?? "无"}」`,
      disabled.sends.length === 0 &&
        disabled.decisions.every((decision) => decision.reason === "主动消息已关闭"),
    ),
    assertion(
      "反馈降频（greeting dislike=2）",
      "greeting 发送数下降且拒绝原因含反馈降频",
      `greeting ${engagedBaseline.sends.length} → ${engagedDisliked.sends.length} 条，降频拒绝 ${dislikedRejections} 次`,
      engagedBaseline.sends.length > 0 &&
        engagedDisliked.sends.length < engagedBaseline.sends.length &&
        dislikedRejections > 0,
    ),
    assertion(
      "决策原因可读",
      "接受与拒绝都带非空中文 reason",
      `检查 ${totalDecisions} 条决策，空原因 ${emptyReasons} 条`,
      totalDecisions === results.length * TOTAL_TICKS && emptyReasons === 0,
    ),
  ];

  await writeReport({
    assertions,
    baseline,
    paused,
    disabled,
    engagedBaseline,
    engagedDisliked,
    maxDailySends,
    minGap,
    quietTotal,
    duplicateTicks,
    emptyReasons,
    totalDecisions,
    pausedWindow,
  });

  const failed = assertions.filter((row) => !row.passed);
  console.log(`断言通过：${assertions.length - failed.length}/${assertions.length}`);
  console.log(
    `基准 7 天发送：${baseline.sends.length} 条（${kindSummary(baseline.sends)}），最小间隔 ${minGap?.toFixed(1) ?? "—"} 小时`,
  );
  console.log(
    `反馈对照：greeting ${engagedBaseline.sends.length} → ${engagedDisliked.sends.length} 条，降频拒绝 ${dislikedRejections} 次`,
  );
  for (const row of failed)
    console.error(`失败：${row.item}（期望 ${row.expectation}，实际 ${row.actual}）`);
  console.log(`报告：${PROACTIVE_POLICY_EVAL_REPORT.path}`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

try {
  await main();
} catch (error) {
  console.error("主动消息策略仿真失败：", error);
  process.exitCode = 1;
}
