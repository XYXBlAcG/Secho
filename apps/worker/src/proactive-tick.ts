import { splitChatReply, type ProactiveTriggerKind } from "@secho/contracts";
import {
  buildTriggerCandidates,
  createDefaultProactivePreferences,
  getLocalTime,
  isMemoryFollowupWindow,
  relationshipFit,
  selectCandidate,
  type Clock,
  type IdGenerator,
  type Memory,
  type ProactiveCandidate,
  type ProactiveDecision,
  type ProactiveMemorySignal,
  type ProactivePreferences,
  type ProactiveTrigger,
  type RecentlyActiveConversation,
  type Repositories,
} from "@secho/core";

export const PROACTIVE_TICK_MAX_PAIRS = 20;

const RECENTLY_ACTIVE_LIMIT = 200;
const SKIPPED_AUDIT_WINDOW_MS = 6 * 3_600_000;
const SKIPPED_AUDIT_LOOKBACK = 50;
const DAILY_WINDOW_MS = 24 * 3_600_000;
const FEEDBACK_WINDOW_MS = 14 * 24 * 3_600_000;
const TELEGRAM_SEGMENT_DELAY_MS = 400;

export interface ProactiveMessageGenerator {
  generate(input: {
    ownerId: string;
    characterId: string;
    conversationId: string;
    trigger: ProactiveTrigger;
  }): Promise<{ messageId: string; text: string }>;
}

export interface ProactiveTickDependencies {
  repositories: Repositories;
  proactiveMessages: ProactiveMessageGenerator;
  clock: Clock;
  ids: IdGenerator;
  maxPairs?: number;
}

export interface ProactiveTickError {
  ownerId: string;
  characterId: string;
  message: string;
}

export interface ProactiveTickSummary {
  pairs: number;
  attempted: number;
  sent: number;
  skipped: number;
  failed: number;
  errors: ProactiveTickError[];
}

type ProactivePairResult =
  | { outcome: "skipped" }
  | { outcome: "sent" }
  | { outcome: "failed"; attempted: boolean; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function recentMemorySignal(memories: Memory[], now: Date): ProactiveMemorySignal | null {
  const candidate = memories
    .filter((memory) => isMemoryFollowupWindow(memory.updatedAt, now))
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())[0];
  if (candidate === undefined) return null;
  return {
    memoryId: candidate.id,
    summary: candidate.content,
    sourceMessageAt: candidate.updatedAt,
  };
}

async function loadPreferences(
  repositories: Repositories,
  pair: RecentlyActiveConversation,
  now: Date,
): Promise<ProactivePreferences> {
  return (
    (await repositories.proactivePreferences.find(pair.ownerId, pair.characterId)) ??
    createDefaultProactivePreferences(pair.ownerId, pair.characterId, now)
  );
}

async function recordSkippedAudit(input: {
  repositories: Repositories;
  ids: IdGenerator;
  pair: RecentlyActiveConversation;
  candidate: ProactiveCandidate;
  decision: ProactiveDecision;
  now: Date;
}): Promise<void> {
  const recent = await input.repositories.proactiveTriggers.listByCharacter(
    input.pair.ownerId,
    input.pair.characterId,
    SKIPPED_AUDIT_LOOKBACK,
  );
  const duplicated = recent.some(
    (trigger) =>
      trigger.status === "skipped" &&
      trigger.kind === input.candidate.kind &&
      input.now.getTime() - trigger.createdAt.getTime() <= SKIPPED_AUDIT_WINDOW_MS,
  );
  if (duplicated) return;
  await input.repositories.proactiveTriggers.insert({
    id: input.ids.next(),
    userId: input.pair.ownerId,
    characterId: input.pair.characterId,
    conversationId: input.pair.conversationId,
    kind: input.candidate.kind,
    reason: input.decision.reason,
    score: input.decision.score,
    status: "skipped",
    messageId: null,
    createdAt: input.now,
    decidedAt: input.now,
    sentAt: null,
  });
}

async function deliverTelegramSegments(input: {
  repositories: Repositories;
  ids: IdGenerator;
  ownerId: string;
  text: string;
  now: Date;
}): Promise<void> {
  const links = await input.repositories.telegram.listLinksByUser(input.ownerId);
  const link = links.find((item) => item.status === "active");
  if (link === undefined) return;
  const segments = splitChatReply(input.text, { allowMultiple: true });
  let index = 0;
  for (const segment of segments) {
    const scheduledAt = new Date(input.now.getTime() + index * TELEGRAM_SEGMENT_DELAY_MS);
    await input.repositories.telegramGateway.enqueueOutbound({
      id: input.ids.next(),
      chatId: link.chatId,
      kind: "text",
      text: segment,
      stickerFileId: null,
      replyToMessageId: null,
      status: "pending",
      attempts: 0,
      nextAttemptAt: scheduledAt,
      lastError: null,
      createdAt: scheduledAt,
      sentAt: null,
    });
    index += 1;
  }
}

async function processPair(
  deps: ProactiveTickDependencies,
  pair: RecentlyActiveConversation,
  now: Date,
): Promise<ProactivePairResult> {
  const { repositories } = deps;
  const conversation = await repositories.conversations.findById(pair.conversationId);
  if (conversation === null) return { outcome: "skipped" };
  const path = await repositories.messages.listPathTo(conversation.activeLeafMessageId);
  const reversedPath = [...path].reverse();
  const lastUserMessage = reversedPath.find((message) => message.senderType === "user");
  const lastAssistantMessage = reversedPath.find((message) => message.senderType === "character");
  const preferences = await loadPreferences(repositories, pair, now);
  const relationship = await repositories.relationships.find(pair.ownerId, pair.characterId);
  const memories = await repositories.memory.list({
    userId: pair.ownerId,
    characterId: pair.characterId,
    statuses: ["active"],
    kinds: ["episode", "promise"],
    limit: 50,
  });
  const lastProactiveAt = await repositories.proactiveTriggers.lastSentAt(
    pair.ownerId,
    pair.characterId,
  );
  const recentProactiveCount24h = await repositories.proactiveTriggers.countSentSince(
    pair.ownerId,
    pair.characterId,
    new Date(now.getTime() - DAILY_WINDOW_MS),
  );
  const recentRatings = await repositories.proactiveFeedback.listRecentRatings(
    pair.ownerId,
    pair.characterId,
    new Date(now.getTime() - FEEDBACK_WINDOW_MS),
  );
  const kindDislikes: Partial<Record<ProactiveTriggerKind, number>> = {};
  for (const rating of recentRatings) {
    if (rating.rating !== "dislike") continue;
    kindDislikes[rating.kind] = (kindDislikes[rating.kind] ?? 0) + 1;
  }
  const candidates = buildTriggerCandidates({
    now,
    lastUserMessageAt: lastUserMessage?.createdAt ?? null,
    lastAssistantMessageAt: lastAssistantMessage?.createdAt ?? null,
    recentMemory: recentMemorySignal(memories, now),
    lastProactiveAt,
    localHour: getLocalTime(now, preferences.timezone).localHour,
  });
  const decision = selectCandidate(candidates, {
    now,
    preferences,
    lastProactiveAt,
    relationshipFit: relationshipFit(relationship),
    recentProactiveCount24h,
    kindDislikes,
    hasUnansweredUserMessage:
      lastUserMessage !== undefined &&
      (lastAssistantMessage === undefined ||
        lastUserMessage.createdAt.getTime() > lastAssistantMessage.createdAt.getTime()),
  });
  if (!decision.accepted) {
    const candidate = candidates[0];
    if (candidate !== undefined)
      await recordSkippedAudit({
        repositories,
        ids: deps.ids,
        pair,
        candidate,
        decision,
        now,
      });
    return { outcome: "skipped" };
  }
  const accepted = decision.candidate;
  if (accepted === null) return { outcome: "skipped" };
  const trigger = await repositories.proactiveTriggers.insert({
    id: deps.ids.next(),
    userId: pair.ownerId,
    characterId: pair.characterId,
    conversationId: pair.conversationId,
    kind: accepted.kind,
    reason: decision.reason,
    score: decision.score,
    status: "pending",
    messageId: null,
    createdAt: now,
    decidedAt: null,
    sentAt: null,
  });
  try {
    const generated = await deps.proactiveMessages.generate({
      ownerId: pair.ownerId,
      characterId: pair.characterId,
      conversationId: pair.conversationId,
      trigger,
    });
    await repositories.proactiveTriggers.updateMessageId(trigger.id, generated.messageId);
    await deliverTelegramSegments({
      repositories,
      ids: deps.ids,
      ownerId: pair.ownerId,
      text: generated.text,
      now,
    });
    await repositories.proactiveTriggers.markStatus(trigger.id, "sent", now);
    return { outcome: "sent" };
  } catch (error) {
    const message = errorMessage(error);
    try {
      await repositories.proactiveTriggers.markStatus(trigger.id, "failed", now);
    } catch (markError) {
      return {
        outcome: "failed",
        attempted: true,
        message: `${message}；标记失败：${errorMessage(markError)}`,
      };
    }
    return { outcome: "failed", attempted: true, message };
  }
}

export async function runProactiveTick(
  deps: ProactiveTickDependencies,
): Promise<ProactiveTickSummary> {
  const now = deps.clock.now();
  const discovered =
    await deps.repositories.conversations.listRecentlyActive(RECENTLY_ACTIVE_LIMIT);
  const pairs = discovered.slice(0, deps.maxPairs ?? PROACTIVE_TICK_MAX_PAIRS);
  const summary: ProactiveTickSummary = {
    pairs: pairs.length,
    attempted: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    errors: [],
  };
  for (const pair of pairs) {
    try {
      const result = await processPair(deps, pair, now);
      if (result.outcome === "sent") {
        summary.attempted += 1;
        summary.sent += 1;
      } else if (result.outcome === "skipped") {
        summary.skipped += 1;
      } else {
        if (result.attempted) summary.attempted += 1;
        summary.failed += 1;
        summary.errors.push({
          ownerId: pair.ownerId,
          characterId: pair.characterId,
          message: result.message,
        });
      }
    } catch (error) {
      summary.failed += 1;
      summary.errors.push({
        ownerId: pair.ownerId,
        characterId: pair.characterId,
        message: errorMessage(error),
      });
    }
  }
  return summary;
}
