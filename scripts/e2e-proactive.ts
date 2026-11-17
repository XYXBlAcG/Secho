import { curatedAttributes, validateAttributeDefinitions } from "@secho/attributes";
import { loadEnvironment, parseConfig } from "@secho/config";
import type { CharacterCore, LlmProvider, LlmRequest } from "../packages/contracts/src/index.ts";
import type {
  ConversationRepository,
  LlmProviderResolver,
  LlmSettingsService,
  MemoryDraft,
  Repositories,
} from "@secho/core";
import {
  PersonaEvolutionService,
  ProactiveMessageService,
  createIdGenerator,
  createSecretCipher,
  createSystemClock,
  getLocalTime,
} from "@secho/core";
import { createDatabase, createRepositories, createUnitOfWork } from "@secho/db";
import type { DatabaseHandle } from "@secho/db";
import { ChatPromptComposer, createEmbeddingProvider, createLlmSettingsRuntime } from "@secho/llm";
import type { ZodType } from "zod";
import { createMemoryRetriever } from "../packages/memory/src/retriever.ts";
import { runProactiveTick } from "../apps/worker/src/proactive-tick.ts";
import type { ProactiveTickSummary } from "../apps/worker/src/proactive-tick.ts";
import {
  PROACTIVE_EVAL_REPORT,
  escapeTableCell,
  renderAssertionTable,
  writeEvalReportSection,
  type EvalAssertion,
} from "./eval-report.ts";

const ADMIN_EMAIL = "admin@example.com";
const TEMP_EMAIL_PATTERN = "e2e-proactive-%@example.com";
const MAX_MODEL_CALLS = 6;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const QUOTE = /[\u300c\u300d"\u201c\u201d]/u;
const BRACKET = /[\uFF08\uFF09()]/u;
const RECENT_ACTIVE_LIMIT = 200;

const characterCore: CharacterCore = {
  description: "住在安静小镇书店二楼的女孩，喜欢在傍晚整理书架。",
  personality: "说话轻声细语，习惯先听别人说，偶尔会有一点小固执。",
  scenario: "下班后的书店，窗边有一盏暖黄的灯。",
  firstMessage: "",
  exampleDialogue: "",
};

interface ProviderConfig {
  provider: string;
  baseUrl: string | null;
  model: string;
}

interface Seed {
  ownerId: string;
  characterId: string;
  conversationId: string;
  lastReplyMessageId: string;
}

interface EvalState {
  provider: ProviderConfig | null;
  databaseLabel: string;
  modelCalls: number;
  assertions: EvalAssertion[];
  evidence: {
    triggerKind: string;
    triggerReason: string;
    triggerScore: number;
    sampleMessage: string;
    activeHistoryMessages: number;
    quietStart: string;
    quietEnd: string;
    skippedReasons: string[];
    summaries: ProactiveTickSummary[];
  };
  fatalError: string | null;
}

function databaseLabel(url: string): string {
  const parsed = new URL(url);
  return `${parsed.host}${parsed.pathname}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertion(
  item: string,
  expectation: string,
  actual: string,
  passed: boolean,
): EvalAssertion {
  return { item, expectation, actual, passed };
}

async function createTempUser(database: DatabaseHandle, ids: ReturnType<typeof createIdGenerator>) {
  const pool = database.pool;
  await pool.query("delete from users where email like $1", [TEMP_EMAIL_PATTERN]);
  const userId = ids.next();
  const email = `e2e-proactive-${Date.now()}@example.com`;
  await pool.query(
    "insert into users (id, name, email, created_at, updated_at) values ($1, $2, $3, now(), now())",
    [userId, "主动消息 E2E 用户", email],
  );
  return { userId, email };
}

async function copyProvider(database: DatabaseHandle, userId: string): Promise<ProviderConfig> {
  const pool = database.pool;
  const copied = await pool.query(
    `insert into llm_provider_configs (id, user_id, name, provider, base_url, model, api_key_ciphertext, api_key_hint, is_active, created_at, updated_at)
     select gen_random_uuid(), $1, '默认配置', provider, base_url, model, api_key_ciphertext, api_key_hint, true, now(), now()
     from llm_provider_configs
     where user_id = (select id from users where email = $2) and is_active`,
    [userId, ADMIN_EMAIL],
  );
  if (copied.rowCount === 0)
    throw new Error(
      `未找到 ${ADMIN_EMAIL} 的模型 Provider 配置，请先在 Web /settings 保存真实 Provider`,
    );
  const rows = await pool.query<ProviderConfig>(
    'select provider, base_url as "baseUrl", model from llm_provider_configs where user_id = $1 and is_active',
    [userId],
  );
  const provider = rows.rows[0];
  if (provider === undefined) throw new Error("临时用户的 Provider 配置写入后未能读取");
  if (provider.provider === "fake")
    throw new Error(
      `复制到的 Provider 为 fake，主动消息 E2E 需要真实模型；请让 ${ADMIN_EMAIL} 在 Web /settings 保存真实 Provider`,
    );
  return provider;
}

async function seedScenario(
  repositories: Repositories,
  ids: ReturnType<typeof createIdGenerator>,
  ownerId: string,
  now: Date,
): Promise<Seed> {
  const character = await repositories.characters.createWithVersion({
    id: ids.next(),
    ownerId,
    name: "晚晴",
    nickname: null,
    personaFrozen: false,
    versionId: ids.next(),
    core: characterCore,
    profile: null,
    attributeWeights: {
      gentle: { weight: 60, locked: false },
      tsundere: { weight: 30, locked: false },
    },
    sourceCard: {},
    loreEntries: [],
    createdAt: new Date(now.getTime() - 30 * DAY_MS),
  });
  const conversation = await repositories.conversations.create({
    id: ids.next(),
    ownerId,
    characterId: character.id,
    characterVersionId: character.currentVersionId,
    mode: "companion",
    title: null,
    createdAt: new Date(now.getTime() - 30 * DAY_MS),
  });
  const lastUserAt = new Date(now.getTime() - 3 * DAY_MS);
  const lastReplyAt = new Date(lastUserAt.getTime() + 2 * 60 * 1000);
  const lastUserMessageId = ids.next();
  await repositories.messages.insert({
    id: lastUserMessageId,
    conversationId: conversation.id,
    parentId: null,
    senderType: "user",
    senderId: ownerId,
    content: "最近工作好忙，可能没空回你，等忙完再聊。",
    promptSnapshotId: null,
    proactiveTriggerId: null,
    createdAt: lastUserAt,
  });
  const lastReplyMessageId = ids.next();
  await repositories.messages.insert({
    id: lastReplyMessageId,
    conversationId: conversation.id,
    parentId: lastUserMessageId,
    senderType: "character",
    senderId: character.id,
    content: "那你先忙，别太累，记得吃饭。",
    promptSnapshotId: null,
    proactiveTriggerId: null,
    createdAt: lastReplyAt,
  });
  await repositories.conversations.setActiveLeaf(conversation.id, lastReplyMessageId);
  const memory: MemoryDraft = {
    id: ids.next(),
    userId: ownerId,
    characterId: character.id,
    conversationId: null,
    realm: "companion",
    scope: "character_user",
    kind: "episode",
    content: "用户提到最近在准备一场重要考试，压力有点大。",
    importance: 6,
    confidence: 0.85,
    sensitivity: "normal",
    sourceMessageIds: [lastUserMessageId],
    extractorVersion: "e2e-proactive",
    dedupeKey: `e2e-proactive-${conversation.id}`,
    embedding: null,
    createdAt: new Date(now.getTime() - 2 * DAY_MS),
    updatedAt: new Date(now.getTime() - 2 * DAY_MS),
  };
  await repositories.memory.insert(memory);
  await repositories.relationships.upsert({
    userId: ownerId,
    characterId: character.id,
    familiarity: 55,
    trust: 60,
    affection: 35,
    tension: 5,
    stage: "familiar",
    intent: "friend",
    interactionCount: 20,
    lastInteractionAt: lastReplyAt,
    createdAt: new Date(now.getTime() - 30 * DAY_MS),
    updatedAt: now,
  });
  await repositories.proactivePreferences.upsert({
    userId: ownerId,
    characterId: character.id,
    enabled: true,
    frequency: "high",
    quietStart: "23:00",
    quietEnd: "08:00",
    timezone: "Asia/Shanghai",
    pausedUntil: null,
    createdAt: now,
    updatedAt: now,
  });
  return {
    ownerId,
    characterId: character.id,
    conversationId: conversation.id,
    lastReplyMessageId,
  };
}

function scopePairDiscovery(repositories: Repositories, ownerId: string): Repositories {
  const conversations: ConversationRepository = {
    lock: (id) => repositories.conversations.lock(id),
    create: (input) => repositories.conversations.create(input),
    findById: (id) => repositories.conversations.findById(id),
    listByOwnerWithPreview: (owner) => repositories.conversations.listByOwnerWithPreview(owner),
    listRecentlyActive: async (limit) =>
      (await repositories.conversations.listRecentlyActive(RECENT_ACTIVE_LIMIT))
        .filter((pair) => pair.ownerId === ownerId)
        .slice(0, limit),
    setActiveLeaf: (conversationId, messageId) =>
      repositories.conversations.setActiveLeaf(conversationId, messageId),
    setMemoryCursor: (conversationId, messageId) =>
      repositories.conversations.setMemoryCursor(conversationId, messageId),
  };
  return { ...repositories, conversations };
}

function createCountingResolver(
  settings: LlmSettingsService,
  state: EvalState,
): LlmProviderResolver {
  return {
    resolve: async (ownerId, sessionKey) => {
      const runtime = await settings.resolve(ownerId, sessionKey);
      const provider: LlmProvider = {
        generateText: (request: LlmRequest) => {
          state.modelCalls += 1;
          return runtime.provider.generateText(request);
        },
        generateObject: <T>(request: LlmRequest, schema: ZodType<T>) => {
          state.modelCalls += 1;
          return runtime.provider.generateObject(request, schema);
        },
      };
      return { provider, model: runtime.model };
    },
  };
}

async function resetTriggerAudits(database: DatabaseHandle, userId: string): Promise<void> {
  await database.pool.query("delete from proactive_triggers where user_id = $1", [userId]);
}

async function countConversationMessages(
  database: DatabaseHandle,
  conversationId: string,
): Promise<number> {
  const rows = await database.pool.query<{ total: string }>(
    "select count(*)::text as total from messages where conversation_id = $1",
    [conversationId],
  );
  return Number(rows.rows[0]?.total ?? "0");
}

async function setPreferences(
  repositories: Repositories,
  seed: Seed,
  now: Date,
  input: { enabled: boolean; quietStart: string; quietEnd: string },
): Promise<void> {
  await repositories.proactivePreferences.upsert({
    userId: seed.ownerId,
    characterId: seed.characterId,
    enabled: input.enabled,
    frequency: "high",
    quietStart: input.quietStart,
    quietEnd: input.quietEnd,
    timezone: "Asia/Shanghai",
    pausedUntil: null,
    createdAt: now,
    updatedAt: now,
  });
}

async function runEval(
  state: EvalState,
  database: DatabaseHandle,
  repositories: Repositories,
  ids: ReturnType<typeof createIdGenerator>,
  clock: ReturnType<typeof createSystemClock>,
  proactiveMessages: ProactiveMessageService,
): Promise<void> {
  const now = clock.now();
  const tempUser = await createTempUser(database, ids);
  const provider = await copyProvider(database, tempUser.userId);
  state.provider = provider;
  console.log(
    `临时用户：${tempUser.email}（${tempUser.userId}），Provider：${provider.provider}，模型 ${provider.model}`,
  );
  const seed = await seedScenario(repositories, ids, tempUser.userId, now);
  const scopedRepositories = scopePairDiscovery(repositories, tempUser.userId);
  const tick = (): Promise<ProactiveTickSummary> =>
    runProactiveTick({
      repositories: scopedRepositories,
      proactiveMessages,
      clock,
      ids,
    });

  const firstSummary = await tick();
  state.evidence.summaries.push(firstSummary);
  const triggers = await repositories.proactiveTriggers.listByCharacter(
    seed.ownerId,
    seed.characterId,
    10,
  );
  const sentTrigger = triggers.find((item) => item.status === "sent");
  const proactiveMessage =
    sentTrigger?.messageId === null || sentTrigger?.messageId === undefined
      ? null
      : await repositories.messages.findById(sentTrigger.messageId);
  const conversation = await repositories.conversations.findById(seed.conversationId);
  const history = await repositories.messages.listPathTo(conversation?.activeLeafMessageId ?? null);
  const sampleText = proactiveMessage?.content ?? "";
  state.evidence.triggerKind = sentTrigger?.kind ?? "无";
  state.evidence.triggerReason = sentTrigger?.reason ?? "无";
  state.evidence.triggerScore = sentTrigger?.score ?? 0;
  state.evidence.sampleMessage = sampleText;
  state.evidence.activeHistoryMessages = history.length;

  state.assertions.push(
    assertion(
      "tick 接受候选并生成",
      "attempted=1、sent=1、failed=0",
      `attempted=${firstSummary.attempted}、sent=${firstSummary.sent}、skipped=${firstSummary.skipped}、failed=${firstSummary.failed}`,
      firstSummary.attempted === 1 && firstSummary.sent === 1 && firstSummary.failed === 0,
    ),
    assertion(
      "会话落库主动 assistant 消息",
      "proactive_trigger_id 非空、senderType=character",
      `${proactiveMessage === null ? "未找到消息" : `senderType=${proactiveMessage.senderType}、triggerId=${proactiveMessage.proactiveTriggerId ?? "空"}`}`,
      proactiveMessage !== null &&
        proactiveMessage.senderType === "character" &&
        proactiveMessage.proactiveTriggerId === sentTrigger?.id,
    ),
    assertion(
      "消息为活跃分支末端",
      "parentId=原活跃末端、会话 activeLeaf=新消息",
      `parentId=${proactiveMessage?.parentId ?? "空"}、activeLeaf=${conversation?.activeLeafMessageId ?? "空"}`,
      proactiveMessage?.parentId === seed.lastReplyMessageId &&
        conversation?.activeLeafMessageId === proactiveMessage?.id,
    ),
    assertion(
      "trigger 状态与发送时间",
      "status=sent、sentAt 非空、messageId 关联",
      `${sentTrigger === undefined ? "无触发记录" : `status=${sentTrigger.status}、sentAt=${sentTrigger.sentAt?.toISOString() ?? "空"}、messageId=${sentTrigger.messageId ?? "空"}`}`,
      sentTrigger !== undefined &&
        sentTrigger.status === "sent" &&
        sentTrigger.sentAt !== null &&
        sentTrigger.messageId !== null,
    ),
    assertion(
      "候选原因可解释",
      "trigger.reason 非空且 score≥0.5",
      `kind=${sentTrigger?.kind ?? "无"}、score=${sentTrigger?.score ?? 0}、reason=${sentTrigger?.reason ?? "无"}`,
      (sentTrigger?.reason.length ?? 0) > 0 && (sentTrigger?.score ?? 0) >= 0.5,
    ),
    assertion(
      "消息内容净化",
      "非空、无括号动作、无协议标记、无引号包裹",
      `长度 ${sampleText.length}，括号=${BRACKET.test(sampleText)}，协议=${sampleText.includes("<secho:")}，引号=${QUOTE.test(sampleText)}`,
      sampleText.length > 0 &&
        !BRACKET.test(sampleText) &&
        !sampleText.includes("<secho:") &&
        !QUOTE.test(sampleText),
    ),
  );

  await resetTriggerAudits(database, tempUser.userId);
  await setPreferences(repositories, seed, now, {
    enabled: false,
    quietStart: "23:00",
    quietEnd: "08:00",
  });
  const beforeDisabled = await countConversationMessages(database, seed.conversationId);
  const disabledSummary = await tick();
  state.evidence.summaries.push(disabledSummary);
  const afterDisabled = await countConversationMessages(database, seed.conversationId);
  const disabledTriggers = await repositories.proactiveTriggers.listByCharacter(
    seed.ownerId,
    seed.characterId,
    10,
  );
  const disabledSkipped = disabledTriggers.find((item) => item.status === "skipped");
  state.evidence.skippedReasons.push(disabledSkipped?.reason ?? "无");
  state.assertions.push(
    assertion(
      "关闭后不发送",
      "消息数不变、sent=0",
      `消息 ${beforeDisabled}→${afterDisabled}、sent=${disabledSummary.sent}、attempted=${disabledSummary.attempted}`,
      beforeDisabled === afterDisabled &&
        disabledSummary.sent === 0 &&
        disabledSummary.attempted === 0,
    ),
    assertion(
      "关闭理由写入 skipped 审计",
      "status=skipped、reason 含「关闭」",
      disabledSkipped === undefined
        ? "无 skipped 记录"
        : `status=${disabledSkipped.status}、reason=${disabledSkipped.reason}`,
      disabledSkipped !== undefined &&
        disabledSkipped.status === "skipped" &&
        disabledSkipped.reason.includes("关闭"),
    ),
  );

  await resetTriggerAudits(database, tempUser.userId);
  const local = getLocalTime(clock.now(), "Asia/Shanghai");
  const quietStart = `${String(local.localHour).padStart(2, "0")}:00`;
  const quietEnd = `${String((local.localHour + 1) % 24).padStart(2, "0")}:00`;
  state.evidence.quietStart = quietStart;
  state.evidence.quietEnd = quietEnd;
  await setPreferences(repositories, seed, now, {
    enabled: true,
    quietStart,
    quietEnd,
  });
  const beforeQuiet = await countConversationMessages(database, seed.conversationId);
  const quietSummary = await tick();
  state.evidence.summaries.push(quietSummary);
  const afterQuiet = await countConversationMessages(database, seed.conversationId);
  const quietTriggers = await repositories.proactiveTriggers.listByCharacter(
    seed.ownerId,
    seed.characterId,
    10,
  );
  const quietSkipped = quietTriggers.find((item) => item.status === "skipped");
  state.evidence.skippedReasons.push(quietSkipped?.reason ?? "无");
  state.assertions.push(
    assertion(
      "静默时段不发送",
      "消息数不变、sent=0",
      `消息 ${beforeQuiet}→${afterQuiet}、sent=${quietSummary.sent}`,
      beforeQuiet === afterQuiet && quietSummary.sent === 0,
    ),
    assertion(
      "静默理由写入 skipped 审计",
      `status=skipped、reason 含「静默」（窗口 ${quietStart}-${quietEnd} Asia/Shanghai）`,
      quietSkipped === undefined
        ? "无 skipped 记录"
        : `status=${quietSkipped.status}、reason=${quietSkipped.reason}`,
      quietSkipped !== undefined &&
        quietSkipped.status === "skipped" &&
        quietSkipped.reason.includes("静默"),
    ),
  );

  await resetTriggerAudits(database, tempUser.userId);
  await setPreferences(repositories, seed, now, {
    enabled: true,
    quietStart: "23:00",
    quietEnd: "08:00",
  });
  const recoverySummary = await tick();
  state.evidence.summaries.push(recoverySummary);
  state.assertions.push(
    assertion(
      "解除静默后恢复发送",
      "再次生成 1 条主动消息",
      `sent=${recoverySummary.sent}、attempted=${recoverySummary.attempted}、模型累计 ${state.modelCalls} 次`,
      recoverySummary.sent === 1 && recoverySummary.attempted === 1,
    ),
  );
  state.assertions.push(
    assertion(
      "模型调用次数受限",
      `≤ ${MAX_MODEL_CALLS} 次真实模型调用`,
      `${state.modelCalls} 次`,
      state.modelCalls <= MAX_MODEL_CALLS,
    ),
  );
  console.log(
    `首个样本：kind=${state.evidence.triggerKind}、score=${state.evidence.triggerScore.toFixed(3)}、消息=${sampleText}`,
  );
  console.log(
    `tick 汇总：${state.evidence.summaries.map((summary) => `sent${summary.sent}/skipped${summary.skipped}/failed${summary.failed}`).join(" ")}`,
  );
  console.log(`真实模型调用：${state.modelCalls} 次`);
}

async function writeReport(state: EvalState): Promise<void> {
  const passed = state.assertions.filter((row) => row.passed);
  const providerLabel =
    state.provider === null
      ? "未复制"
      : `${state.provider.provider}（base_url: ${state.provider.baseUrl ?? "默认"}）`;
  await writeEvalReportSection(
    PROACTIVE_EVAL_REPORT,
    "setup",
    [
      `- 运行时间：${new Date().toISOString()}`,
      `- 数据库：${state.databaseLabel}（开发库，脚本自建临时用户并在结束时级联删除）`,
      `- Provider：${providerLabel}，模型 ${state.provider?.model ?? "未复制"}`,
      `- 运行方式：\`pnpm eval:proactive\` 直接调用生产 repositories / ProactiveMessageService / runProactiveTick，不启动 server 与 worker 进程`,
      `- 候选用临时用户的 3 天前会话与 2 天前 episode 记忆构造，命中 memory_followup 优先于 reconnect`,
      `- tick 策略与投递规则见 [docs/dev.md](../../docs/dev.md) 的「主动消息 worker」小节；实现见 [apps/worker/src/proactive-tick.ts](../../apps/worker/src/proactive-tick.ts)`,
      ...(state.fatalError === null ? [] : [`- 运行错误：${state.fatalError}`]),
    ].join("\n"),
  );
  await writeEvalReportSection(
    PROACTIVE_EVAL_REPORT,
    "cases",
    renderAssertionTable(state.assertions),
  );
  await writeEvalReportSection(
    PROACTIVE_EVAL_REPORT,
    "samples",
    [
      `- trigger：kind \`${escapeTableCell(state.evidence.triggerKind)}\`、score ${state.evidence.triggerScore.toFixed(3)}`,
      `- reason：${escapeTableCell(state.evidence.triggerReason)}`,
      `- 主动消息（已净化、会话内唯一一条 assistant）：${escapeTableCell(state.evidence.sampleMessage) || "无"}`,
      `- 消息内容长度：${state.evidence.sampleMessage.length}`,
      `- 生成时活跃分支消息数：${state.evidence.activeHistoryMessages}`,
      `- 静默窗口：${state.evidence.quietStart}-${state.evidence.quietEnd}（Asia/Shanghai）`,
      `- skipped 审计原因：${state.evidence.skippedReasons.map((reason) => escapeTableCell(reason)).join("；") || "无"}`,
      `- tick 汇总：${state.evidence.summaries.map((summary) => `pairs=${summary.pairs} attempted=${summary.attempted} sent=${summary.sent} skipped=${summary.skipped} failed=${summary.failed}`).join("；")}`,
      `- 真实模型调用：${state.modelCalls} 次（上限 ${MAX_MODEL_CALLS}）`,
    ].join("\n"),
  );
  await writeEvalReportSection(
    PROACTIVE_EVAL_REPORT,
    "limits",
    [
      "- 候选发现仅在 E2E 中包装为临时用户范围内，避免触碰开发库中的历史账号会话；生产 `main.ts` 使用全量 `listRecentlyActive(200)`，其余生成、写入、Telegram Outbox 与状态流转均为生产实现。",
      "- 未启动 server 与 worker 进程：pg-boss 定时触发、Web UI 展示、Telegram Bot 实际下发未在本次脚本中验证；Telegram 绑定投递由 [apps/worker/src/proactive-tick.test.ts](../../apps/worker/src/proactive-tick.test.ts) 的 Outbox 分段用例与真实 Postgres Outbox 仓储集成覆盖。",
      "- 只覆盖 low/normal/high 中的 high 频率与默认静默窗口；7 天连续 tick 的长期合规由单测的策略边界与后续产品验收覆盖。",
      "- 真实模型输出存在随机性：断言只检查结构、净化与状态，不评判文案质量；单次运行约 2 次模型调用。",
    ].join("\n"),
  );
  console.log(`断言通过：${passed.length}/${state.assertions.length}`);
  for (const row of state.assertions.filter((item) => !item.passed))
    console.error(`失败：${row.item}（期望 ${row.expectation}，实际 ${row.actual}）`);
  console.log(`报告：${PROACTIVE_EVAL_REPORT.path}`);
}

async function main(): Promise<void> {
  loadEnvironment();
  const config = parseConfig(process.env);
  validateAttributeDefinitions(curatedAttributes);
  const state: EvalState = {
    provider: null,
    databaseLabel: databaseLabel(config.databaseUrl),
    modelCalls: 0,
    assertions: [],
    evidence: {
      triggerKind: "无",
      triggerReason: "无",
      triggerScore: 0,
      sampleMessage: "",
      activeHistoryMessages: 0,
      quietStart: "",
      quietEnd: "",
      skippedReasons: [],
      summaries: [],
    },
    fatalError: null,
  };
  const database = createDatabase(config.databaseUrl);
  let exitCode = 0;
  try {
    const repositories = createRepositories(database.db);
    const ids = createIdGenerator();
    const clock = createSystemClock();
    const cipher = createSecretCipher(config.appEncryptionKey ?? config.betterAuthSecret);
    const llmSettings = createLlmSettingsRuntime({
      llm: config.llm,
      cipher,
      settings: repositories.llmSettings,
      ids,
      clock,
      allowPrivateBaseUrls: config.llmAllowPrivateBaseUrls,
    });
    const embeddingProvider =
      config.embedding === null
        ? null
        : createEmbeddingProvider({
            baseUrl: config.embedding.baseUrl,
            apiKey: config.embedding.apiKey,
            model: config.embedding.model,
            dimensions: config.embedding.dimensions,
            timeoutMs: config.llm.timeoutMs,
          });
    const memoryRetriever = createMemoryRetriever({
      repository: repositories.memory,
      embeddingProvider,
      clock,
    });
    const personaEvolution = new PersonaEvolutionService({
      characters: repositories.characters,
      traits: repositories.traits,
      attributeDefinitions: curatedAttributes,
      clock,
    });
    const proactiveMessages = new ProactiveMessageService({
      unitOfWork: createUnitOfWork(database.db),
      repositories,
      composer: new ChatPromptComposer(),
      attributeDefinitions: curatedAttributes,
      llmResolver: createCountingResolver(llmSettings, state),
      memoryRetriever,
      traitAdaptations: personaEvolution,
      model: {
        model: config.llm.model,
        contextWindow: config.llm.contextWindow,
        reservedOutput: config.llm.reservedOutput,
        maxOutputTokens: config.llm.maxOutputTokens,
        temperature: config.llm.temperature,
      },
      clock,
      ids,
    });
    await runEval(state, database, repositories, ids, clock, proactiveMessages);
  } catch (error) {
    state.fatalError = errorMessage(error);
    console.error("主动消息 E2E 失败：", error);
    exitCode = 1;
  }
  try {
    await writeReport(state);
  } catch (error) {
    console.error("写入 E2E 报告失败：", error);
    exitCode = 1;
  }
  const failed = state.assertions.filter((row) => !row.passed);
  if (failed.length > 0 || state.fatalError !== null) exitCode = 1;
  await database.pool.query("delete from users where email like $1", [TEMP_EMAIL_PATTERN]);
  await database.pool.end();
  process.exitCode = exitCode;
}

await main();
