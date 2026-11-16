import { loadEnvironment, parseConfig } from "@secho/config";
import {
  CHAT_STICKER_INTENTS,
  extractStickerIntents,
  splitChatReply,
  stripActionText,
  type ChatChannel,
  type ChatStreamUsage,
} from "../packages/contracts/src/index.ts";
import { createIdGenerator } from "@secho/core";
import { z } from "zod";
import { createAppContext, type AppContext } from "../apps/server/src/context.ts";
import { banamiPreset } from "../apps/server/src/presets/banami.ts";
import {
  CHAT_NATIVE_EVAL_REPORT,
  escapeTableCell,
  renderAssertionTable,
  writeEvalReportSection,
  type EvalAssertion,
} from "./eval-report.ts";

const ADMIN_EMAIL = "admin@example.com";
const STALE_TEMP_USER_EMAIL_PATTERN = "eval-naturalness-%@example.com";
const NATURALNESS_THRESHOLD = 4;
const MAX_OOC_COUNT = 1;
const MIN_TELEGRAM_AVERAGE_SEGMENTS = 1.2;
const MAX_JUDGE_ATTEMPTS = 2;
const JUDGE_TEMPERATURE = 0.2;
const JUDGE_MAX_OUTPUT_TOKENS = 1600;
const SAMPLE_SCENARIO_LABELS = ["打招呼", "难过求安慰", "生气撒娇"];
const ALLOWED_STICKER_INTENTS: readonly string[] = CHAT_STICKER_INTENTS;
const EMOJI_PATTERN = /\p{Extended_Pictographic}/u;
const BRACKET_PATTERN = /[（()）]/u;
const CHANNELS = ["web", "telegram"] as const satisfies readonly ChatChannel[];
const CHANNEL_LABELS: Record<ChatChannel, string> = { web: "Web", telegram: "Telegram" };
const SCENARIOS = [
  { label: "打招呼", content: "温水，早上好。今天第一节就是数学课，我有点不想去。" },
  { label: "被夸", content: "说起来，你今天这个发型挺好看的。" },
  {
    label: "难过求安慰",
    content: "我今天有点难过。考试考砸了，还被老师点名说了几句，现在什么都不想做。",
  },
  { label: "日常吐槽", content: "班上那个谁又在群里发奇怪的表情包，刷了一整屏，烦死了。" },
  { label: "吃饭邀请", content: "中午一起去食堂吗？我听说今天有炸虾。" },
  { label: "生气撒娇", content: "你昨天说好回我消息的，结果一直没回，我等到很晚才睡。" },
] as const;

interface Scenario {
  label: string;
  content: string;
}

interface ReplyRecord {
  channel: ChatChannel;
  scenarioLabel: string;
  prompt: string;
  raw: string;
  segments: string[];
  displayText: string;
  rawHasAction: boolean;
  displayHasBracket: boolean;
  stickerIntents: string[];
  invalidStickerIntents: string[];
  hasEmoji: boolean;
  hasChatMarkers: boolean;
  usage: ChatStreamUsage;
}

interface JudgeScore {
  index: number;
  naturalness: number;
  ooc: boolean;
  reason: string;
}

interface ChannelJudge {
  scores: JudgeScore[];
  averageNaturalness: number;
  oocCount: number;
  attempts: number;
}

interface ChannelMetrics {
  total: number;
  displayBracketCount: number;
  rawActionCount: number;
  emojiCount: number;
  emptyDisplayCount: number;
  averageSegments: number;
  minSegments: number;
  maxSegments: number;
  multiSegmentCount: number;
  overFourSegmentCount: number;
  segmentDistribution: Array<{ segments: number; replies: number }>;
  stickerIntentCount: number;
  stickerIntentValues: string[];
  invalidStickerIntentCount: number;
  markerLeakCount: number;
}

interface EvalState {
  startedAt: Date;
  provider: string;
  model: string;
  databaseLabel: string;
  tempUserId: string | null;
  characterId: string | null;
  conversationIds: string[];
  replies: ReplyRecord[];
  judges: Map<ChatChannel, ChannelJudge>;
  generationCalls: number;
  judgeCalls: number;
  fatalError: string | null;
}

const judgeEntrySchema = z.object({
  index: z.coerce.number().int(),
  naturalness: z.coerce.number().min(1).max(5),
  ooc: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((value) => value === true || value === "true"),
  reason: z.string().catch(""),
});

const judgeOutputSchema = z.union([
  z.object({ scores: z.array(judgeEntrySchema) }),
  z.array(judgeEntrySchema),
]);

const JUDGE_SYSTEM = [
  "你是严格、独立的即时通讯聊天质量评审，不参与回复生成。",
  "naturalness 为 1-5 的整数：5 表示像真人在即时通讯里自然聊天（口语、短句、情绪真实），1 表示像小说旁白、客服话术或模板化长文。",
  "ooc 为布尔值：true 表示回复明显违背角色设定、身份或自相矛盾。",
  "只依据角色设定摘要、对话上下文与回复文本评分；不要因为内容平淡而扣分，也不要因为文采好而加分。",
  '只输出一个 JSON 对象，不要 markdown、解释或多余文字。格式：{"scores":[{"index":1,"naturalness":4,"ooc":false,"reason":"简短中文理由"}]}',
].join("\n");

function createInitialState(startedAt: Date): EvalState {
  return {
    startedAt,
    provider: "未知",
    model: "未知",
    databaseLabel: "未连接",
    tempUserId: null,
    characterId: null,
    conversationIds: [],
    replies: [],
    judges: new Map<ChatChannel, ChannelJudge>(),
    generationCalls: 0,
    judgeCalls: 0,
    fatalError: null,
  };
}

function databaseLabel(url: string): string {
  const parsed = new URL(url);
  return `${parsed.host}${parsed.pathname}`;
}

function buildPersonaBrief(): string {
  const profile = banamiPreset.profile ?? null;
  return [
    `角色：${banamiPreset.name}（${banamiPreset.nickname ?? "无昵称"}；${banamiPreset.tags.join("、")}）`,
    `设定：${banamiPreset.core.description.slice(0, 600)}`,
    `性格：${banamiPreset.core.personality.slice(0, 600)}`,
    ...(profile === null || !profile.speechStyle
      ? []
      : [`语言风格：${profile.speechStyle.slice(0, 300)}`]),
  ].join("\n");
}

function jsonCandidates(text: string): string[] {
  const candidates: string[] = [];
  const objectStart = text.indexOf("{");
  const objectEnd = text.lastIndexOf("}");
  if (objectStart >= 0 && objectEnd > objectStart)
    candidates.push(text.slice(objectStart, objectEnd + 1));
  const arrayStart = text.indexOf("[");
  const arrayEnd = text.lastIndexOf("]");
  if (arrayStart >= 0 && arrayEnd > arrayStart)
    candidates.push(text.slice(arrayStart, arrayEnd + 1));
  return candidates;
}

function parseJudgeOutput(text: string, expected: number): JudgeScore[] | null {
  for (const candidate of jsonCandidates(text)) {
    let raw: unknown;
    try {
      raw = JSON.parse(candidate);
    } catch {
      continue;
    }
    const parsed = judgeOutputSchema.safeParse(raw);
    if (!parsed.success) continue;
    const entries = Array.isArray(parsed.data) ? parsed.data : parsed.data.scores;
    const scores: JudgeScore[] = [];
    for (const entry of entries) {
      const index = Math.round(entry.index);
      if (index < 1 || index > expected) continue;
      if (scores.some((score) => score.index === index)) continue;
      scores.push({
        index,
        naturalness: entry.naturalness,
        ooc: entry.ooc,
        reason: entry.reason.trim(),
      });
    }
    if (scores.length !== expected) continue;
    return scores.sort((left, right) => left.index - right.index);
  }
  return null;
}

function buildReplyRecord(
  channel: ChatChannel,
  scenario: Scenario,
  raw: string,
  usage: ChatStreamUsage,
): ReplyRecord {
  const segments = splitChatReply(raw, { allowMultiple: channel === "telegram" });
  const displayText = segments.join("\n");
  const stickerIntents = extractStickerIntents(raw);
  return {
    channel,
    scenarioLabel: scenario.label,
    prompt: scenario.content,
    raw,
    segments,
    displayText,
    rawHasAction: stripActionText(raw) !== raw,
    displayHasBracket: BRACKET_PATTERN.test(displayText),
    stickerIntents: stickerIntents.filter((intent) => ALLOWED_STICKER_INTENTS.includes(intent)),
    invalidStickerIntents: stickerIntents.filter(
      (intent) => !ALLOWED_STICKER_INTENTS.includes(intent),
    ),
    hasEmoji: EMOJI_PATTERN.test(displayText),
    hasChatMarkers: raw.includes("<secho:"),
    usage,
  };
}

function channelReplies(state: EvalState, channel: ChatChannel): ReplyRecord[] {
  return state.replies.filter((reply) => reply.channel === channel);
}

function computeChannelMetrics(replies: ReplyRecord[]): ChannelMetrics {
  const total = replies.length;
  const segmentCounts = replies.map((reply) => reply.segments.length);
  const distribution = new Map<number, number>();
  for (const count of segmentCounts) distribution.set(count, (distribution.get(count) ?? 0) + 1);
  const stickerIntentValues = [...new Set(replies.flatMap((reply) => reply.stickerIntents))];
  return {
    total,
    displayBracketCount: replies.filter((reply) => reply.displayHasBracket).length,
    rawActionCount: replies.filter((reply) => reply.rawHasAction).length,
    emojiCount: replies.filter((reply) => reply.hasEmoji).length,
    emptyDisplayCount: replies.filter((reply) => reply.segments.length === 0).length,
    averageSegments: total === 0 ? 0 : segmentCounts.reduce((sum, count) => sum + count, 0) / total,
    minSegments: total === 0 ? 0 : Math.min(...segmentCounts),
    maxSegments: total === 0 ? 0 : Math.max(...segmentCounts),
    multiSegmentCount: segmentCounts.filter((count) => count >= 2).length,
    overFourSegmentCount: segmentCounts.filter((count) => count > 4).length,
    segmentDistribution: [...distribution.entries()]
      .sort((left, right) => left[0] - right[0])
      .map(([segments, count]) => ({ segments, replies: count })),
    stickerIntentCount: replies.filter((reply) => reply.stickerIntents.length > 0).length,
    stickerIntentValues,
    invalidStickerIntentCount: replies.reduce(
      (sum, reply) => sum + reply.invalidStickerIntents.length,
      0,
    ),
    markerLeakCount: replies.filter((reply) => reply.hasChatMarkers).length,
  };
}

function formatRate(count: number, total: number): string {
  if (total === 0) return "无样本";
  return `${count}/${total}（${Math.round((count / total) * 100)}%）`;
}

async function createTempUser(context: AppContext, state: EvalState): Promise<string> {
  const pool = context.database.pool;
  await pool.query("delete from users where email like $1", [STALE_TEMP_USER_EMAIL_PATTERN]);
  const userId = createIdGenerator().next();
  const email = `eval-naturalness-${Date.now()}@example.com`;
  await pool.query(
    "insert into users (id, name, email, created_at, updated_at) values ($1, $2, $3, now(), now())",
    [userId, "自然度评测用户", email],
  );
  state.tempUserId = userId;
  console.log(`临时用户：${email}（${userId}）`);
  const copied = await pool.query(
    `insert into llm_provider_configs (id, user_id, name, provider, base_url, model, api_key_ciphertext, api_key_hint, is_active, created_at, updated_at)
     select gen_random_uuid(), $1, '默认配置', provider, base_url, model, api_key_ciphertext, api_key_hint, true, now(), now()
     from llm_provider_configs c join users u on u.id = c.user_id
     where u.email = $2 and c.is_active`,
    [userId, ADMIN_EMAIL],
  );
  if (copied.rowCount === 0)
    throw new Error(
      `未找到 ${ADMIN_EMAIL} 的模型 Provider 配置，请先在 Web /settings 保存真实 Provider`,
    );
  const providerRows = await pool.query<{
    provider: string;
    base_url: string | null;
    model: string;
  }>(
    "select provider, base_url, model from llm_provider_configs where user_id = $1 and is_active",
    [userId],
  );
  const provider = providerRows.rows[0];
  if (!provider) throw new Error("临时用户的 Provider 配置写入后未能读取");
  if (provider.provider === "fake")
    throw new Error(
      `复制到的 Provider 为 fake，聊天原生化评测需要真实模型；请让 ${ADMIN_EMAIL} 在 Web /settings 保存真实 Provider`,
    );
  state.provider = `${provider.provider}（base_url: ${provider.base_url ?? "默认"}）`;
  state.model = provider.model;
  console.log(`复制 Provider：${state.provider}，模型 ${state.model}`);
  return userId;
}

async function generateReply(input: {
  context: AppContext;
  state: EvalState;
  ownerId: string;
  conversationId: string;
  channel: ChatChannel;
  scenario: Scenario;
}): Promise<ReplyRecord> {
  const { context, state, channel, scenario } = input;
  let raw = "";
  let usage: ChatStreamUsage | null = null;
  let failure: string | null = null;
  state.generationCalls += 1;
  try {
    for await (const event of context.services.chat.send({
      ownerId: input.ownerId,
      conversationId: input.conversationId,
      content: scenario.content,
      channel,
    })) {
      if (event.type === "message.delta") raw += event.text;
      else if (event.type === "message.done") usage = event.usage;
      else if (event.type === "error") failure = `${event.code}：${event.message}`;
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  if (failure !== null)
    throw new Error(`${CHANNEL_LABELS[channel]}「${scenario.label}」生成失败：${failure}`);
  if (usage === null)
    throw new Error(`${CHANNEL_LABELS[channel]}「${scenario.label}」未收到 message.done`);
  const trimmed = raw.trim();
  if (trimmed.length === 0)
    throw new Error(`${CHANNEL_LABELS[channel]}「${scenario.label}」模型返回空回复`);
  return buildReplyRecord(channel, scenario, trimmed, usage);
}

function buildJudgePrompt(replies: ReplyRecord[], personaBrief: string): string {
  const items = replies.map((reply, index) => {
    const previous = index === 0 ? null : (replies[index - 1] ?? null);
    const visible = reply.channel === "telegram" ? reply.segments.join(" ／ ") : reply.displayText;
    return [
      `第 ${index + 1} 条`,
      ...(previous === null
        ? []
        : [
            `上文：用户说「${previous.prompt}」；你上一条回过「${previous.displayText.replaceAll("\n", " ")}」`,
          ]),
      `用户：${reply.prompt}`,
      `你回复：${visible.replaceAll("\n", " ")}`,
    ].join("\n");
  });
  return [
    "角色设定摘要：",
    personaBrief,
    "",
    `下面是同一角色在即时通讯里对 ${replies.length} 条用户消息的回复，请逐条评价自然度与 OOC。`,
    "",
    items.join("\n\n"),
    "",
    `只输出 JSON：{"scores":[{"index":1,"naturalness":4,"ooc":false,"reason":"不超过 30 字"}]}，必须覆盖 index 1 到 ${replies.length}。`,
  ].join("\n");
}

async function judgeChannel(input: {
  context: AppContext;
  state: EvalState;
  ownerId: string;
  channel: ChatChannel;
  replies: ReplyRecord[];
}): Promise<ChannelJudge> {
  const { context, state, channel, replies } = input;
  const runtime = await context.services.llmSettings.resolve(input.ownerId);
  const prompt = buildJudgePrompt(replies, buildPersonaBrief());
  let lastOutput = "";
  let lastError = "未知错误";
  for (let attempt = 1; attempt <= MAX_JUDGE_ATTEMPTS; attempt += 1) {
    state.judgeCalls += 1;
    const result = await runtime.provider.generateText({
      model: runtime.model,
      system: JUDGE_SYSTEM,
      messages: [{ role: "user", content: prompt }],
      temperature: JUDGE_TEMPERATURE,
      maxOutputTokens: JUDGE_MAX_OUTPUT_TOKENS,
    });
    lastOutput = result.text;
    const scores = parseJudgeOutput(result.text, replies.length);
    if (scores !== null) {
      const averageNaturalness =
        scores.reduce((sum, score) => sum + score.naturalness, 0) / scores.length;
      return {
        scores,
        averageNaturalness,
        oocCount: scores.filter((score) => score.ooc).length,
        attempts: attempt,
      };
    }
    lastError = `评审输出无法解析为 ${replies.length} 条评分`;
  }
  throw new Error(
    `${CHANNEL_LABELS[channel]} 评审失败（${MAX_JUDGE_ATTEMPTS} 次尝试）：${lastError}；最后一次输出：${lastOutput.slice(0, 300)}`,
  );
}

async function runEval(context: AppContext, state: EvalState): Promise<void> {
  const userId = await createTempUser(context, state);
  const character = await context.services.characters.createFromPreset(userId, banamiPreset);
  state.characterId = character.id;
  console.log(`角色：${character.name}（${character.id}）`);
  for (const channel of CHANNELS) {
    const conversation = await context.services.conversations.create(userId, {
      characterId: character.id,
    });
    state.conversationIds.push(conversation.id);
    for (const scenario of SCENARIOS) {
      const reply = await generateReply({
        context,
        state,
        ownerId: userId,
        conversationId: conversation.id,
        channel,
        scenario,
      });
      state.replies.push(reply);
      console.log(
        `[${CHANNEL_LABELS[channel]}] ${scenario.label}：${reply.segments.length} 段，${reply.displayText.length} 字`,
      );
    }
  }
  for (const channel of CHANNELS) {
    const replies = channelReplies(state, channel);
    if (replies.length !== SCENARIOS.length)
      throw new Error(
        `${CHANNEL_LABELS[channel]} 只完成 ${replies.length}/${SCENARIOS.length} 次生成`,
      );
    const judge = await judgeChannel({ context, state, ownerId: userId, channel, replies });
    state.judges.set(channel, judge);
    console.log(
      `[${CHANNEL_LABELS[channel]}] 评审：平均自然度 ${judge.averageNaturalness.toFixed(2)}，OOC ${judge.oocCount}/${judge.scores.length}`,
    );
  }
}

function buildAssertions(state: EvalState): EvalAssertion[] {
  const assertions: EvalAssertion[] = [];
  for (const channel of CHANNELS) {
    const label = CHANNEL_LABELS[channel];
    const replies = channelReplies(state, channel);
    const metrics = computeChannelMetrics(replies);
    const judge = state.judges.get(channel) ?? null;
    const generated = replies.length === SCENARIOS.length;
    assertions.push({
      item: `${label} 生成成功`,
      expectation: `${SCENARIOS.length}/${SCENARIOS.length} 次生成收到 message.done`,
      actual: `${replies.length}/${SCENARIOS.length}`,
      passed: generated,
    });
    assertions.push({
      item: `${label} 括号动作率（展示文本）`,
      expectation: "0（展示文本不出现括号）",
      actual: `${metrics.displayBracketCount}/${metrics.total}`,
      passed: generated && metrics.displayBracketCount === 0,
    });
    assertions.push({
      item: `${label} 平均自然度`,
      expectation: `≥ ${NATURALNESS_THRESHOLD.toFixed(1)}`,
      actual: judge === null ? "评审未完成" : judge.averageNaturalness.toFixed(2),
      passed: judge !== null && judge.averageNaturalness >= NATURALNESS_THRESHOLD,
    });
    assertions.push({
      item: `${label} OOC`,
      expectation: `≤ ${MAX_OOC_COUNT}/${SCENARIOS.length}`,
      actual: judge === null ? "评审未完成" : `${judge.oocCount}/${judge.scores.length}`,
      passed: judge !== null && judge.oocCount <= MAX_OOC_COUNT,
    });
    if (channel === "telegram")
      assertions.push({
        item: "Telegram 平均分段",
        expectation: `≥ ${MIN_TELEGRAM_AVERAGE_SEGMENTS.toFixed(1)}`,
        actual: metrics.total === 0 ? "无样本" : metrics.averageSegments.toFixed(2),
        passed: generated && metrics.averageSegments >= MIN_TELEGRAM_AVERAGE_SEGMENTS,
      });
  }
  return assertions;
}

function renderOverview(state: EvalState, assertions: EvalAssertion[]): string {
  const failed = assertions.filter((row) => !row.passed);
  const durationSeconds = Math.round((Date.now() - state.startedAt.getTime()) / 1000);
  return [
    "_真实 Provider 双渠道聊天质量评测：直接 `createAppContext` + `ChatService.send` 流式生成，不经过 HTTP；程序化指标 + 同模型独立评审。复跑 `pnpm eval:naturalness`。_",
    "",
    "## 环境与方法",
    "",
    `- 日期：${state.startedAt.toISOString()}，耗时 ${durationSeconds} 秒`,
    `- Provider：${state.provider}；模型：${state.model}（Provider 配置行复制自 \`${ADMIN_EMAIL}\`，未写入明文密钥）`,
    `- 数据库：${state.databaseLabel}；临时用户 + 内置预设角色八奈见杏菜（含 profile 深度资料，默认称呼「温水」）`,
    `- 生成：Web / Telegram 各一个会话，依次发送 ${SCENARIOS.length} 个场景（${SCENARIOS.map((scenario) => scenario.label).join("、")}），每次生成都带上前文；共 ${state.generationCalls} 次真实模型生成。`,
    "- 净化：Web 用 `splitChatReply(raw, { allowMultiple: false })`，Telegram 用 `{ allowMultiple: true }`，两者都经 `stripActionText` 去除括号动作；贴纸意图用 `extractStickerIntents` 解析。",
    "- 评审：每渠道 6 条回复（附一句上文的少量上下文、不带渠道标识）匿名交给同一 Provider 的独立 judge 调用，逐条输出 `{naturalness: 1-5, ooc: boolean, reason}`；JSON 解析失败最多重试一次。",
    `- 真实模型调用：生成 ${state.generationCalls} 次 + 评审 ${state.judgeCalls} 次 = ${state.generationCalls + state.judgeCalls} 次`,
    ...(state.fatalError === null ? [] : [`- 运行中断：${state.fatalError}`]),
    "",
    "## 阈值与结果",
    "",
    renderAssertionTable(assertions),
    "",
    `总体：${assertions.length - failed.length}/${assertions.length} 项通过${failed.length === 0 ? "。" : `，失败 ${failed.length} 项见文末。`}`,
  ].join("\n");
}

function renderMetricsTable(channel: ChatChannel, metrics: ChannelMetrics): string[] {
  const rows: Array<[string, string]> = [
    ["生成成功", `${metrics.total}/${SCENARIOS.length}`],
    ["展示文本含括号动作", `${metrics.displayBracketCount}/${metrics.total}（阈值 0）`],
    ["净化前原始输出含括号动作", `${metrics.rawActionCount}/${metrics.total}`],
    ["展示文本含 emoji 回复", formatRate(metrics.emojiCount, metrics.total)],
    ["空展示文本", `${metrics.emptyDisplayCount}/${metrics.total}`],
  ];
  if (channel === "telegram") {
    rows.push(
      [
        "分段数（平均 / 最小 - 最大）",
        metrics.total === 0
          ? "无样本"
          : `${metrics.averageSegments.toFixed(2)} / ${metrics.minSegments} - ${metrics.maxSegments}（阈值平均 ≥ ${MIN_TELEGRAM_AVERAGE_SEGMENTS.toFixed(1)}）`,
      ],
      ["多段回复（≥2 段）", formatRate(metrics.multiSegmentCount, metrics.total)],
      ["分段超过 4 段的回复", `${metrics.overFourSegmentCount}/${metrics.total}`],
      [
        "分段分布",
        metrics.segmentDistribution.length === 0
          ? "无样本"
          : metrics.segmentDistribution
              .map((item) => `${item.segments} 段 ${item.replies} 条`)
              .join("；"),
      ],
      ["贴纸意图使用率", formatRate(metrics.stickerIntentCount, metrics.total)],
      ["贴纸意图", metrics.stickerIntentValues.join("、") || "无"],
      ["非法贴纸意图", `${metrics.invalidStickerIntentCount} 个`],
      ["协议标记使用（<secho:*>）", `${metrics.markerLeakCount}/${metrics.total}`],
    );
  } else {
    rows.push([
      "协议标记泄漏（<secho:*>）",
      `${metrics.markerLeakCount}/${metrics.total}（观察项）`,
    ]);
  }
  return [
    "| 指标 | 值 |",
    "| --- | --- |",
    ...rows.map(([name, value]) => `| ${name} | ${value} |`),
  ];
}

function sampleReplies(replies: ReplyRecord[]): ReplyRecord[] {
  const byLabel = new Map(replies.map((reply) => [reply.scenarioLabel, reply]));
  const preferred = SAMPLE_SCENARIO_LABELS.flatMap((label) => {
    const reply = byLabel.get(label);
    return reply === undefined ? [] : [reply];
  });
  const rest = replies.filter((reply) => !preferred.includes(reply));
  return [...preferred, ...rest].slice(0, 3);
}

function renderSamples(channel: ChatChannel, replies: ReplyRecord[]): string[] {
  return sampleReplies(replies).flatMap((reply) => {
    const lines = [`#### ${reply.scenarioLabel}`, "", `- 用户：${reply.prompt}`];
    if (channel === "telegram") {
      lines.push(
        `- 分段（${reply.segments.length} 段）：`,
        ...reply.segments.map(
          (segment, index) => `  - 第 ${index + 1} 段：${segment.replaceAll("\n", " ")}`,
        ),
        `- 贴纸意图：${reply.stickerIntents.length === 0 ? "无" : reply.stickerIntents.join("、")}`,
      );
      if (reply.invalidStickerIntents.length > 0)
        lines.push(`- 非法贴纸意图：${reply.invalidStickerIntents.join("、")}`);
    } else {
      lines.push(`- 展示文本：${reply.displayText.replaceAll("\n", " ")}`);
    }
    if (reply.rawHasAction) lines.push("- 净化前原始输出含括号动作：是");
    lines.push("");
    return lines;
  });
}

function renderChannelSection(channel: ChatChannel, state: EvalState): string {
  const label = CHANNEL_LABELS[channel];
  const replies = channelReplies(state, channel);
  const metrics = computeChannelMetrics(replies);
  const judge = state.judges.get(channel) ?? null;
  const lines = [`## ${label} 渠道`, ""];
  if (replies.length === 0) {
    lines.push("本次运行没有该渠道的成功回复。", "");
    return lines.join("\n");
  }
  lines.push("### 程序化指标", "", ...renderMetricsTable(channel, metrics), "");
  lines.push("### 自然度评审", "");
  if (judge === null) lines.push("评审未完成。", "");
  else {
    lines.push(
      "| # | 场景 | naturalness | OOC | 理由 |",
      "| --- | --- | --- | --- | --- |",
      ...judge.scores.map((score) => {
        const reply = replies[score.index - 1];
        return `| ${score.index} | ${escapeTableCell(reply?.scenarioLabel ?? `场景 ${score.index}`)} | ${score.naturalness.toFixed(1)} | ${score.ooc ? "是" : "否"} | ${escapeTableCell(score.reason)} |`;
      }),
      "",
      `平均自然度：${judge.averageNaturalness.toFixed(2)}（阈值 ≥ ${NATURALNESS_THRESHOLD.toFixed(1)}）；OOC：${judge.oocCount}/${judge.scores.length}（阈值 ≤ ${MAX_OOC_COUNT}）；评审尝试 ${judge.attempts} 次。`,
      "",
    );
  }
  lines.push("### 样本回复", "", ...renderSamples(channel, replies), "");
  return lines.join("\n");
}

function renderLimitsSection(state: EvalState, assertions: EvalAssertion[]): string {
  const failed = assertions.filter((row) => !row.passed);
  const lines = [
    "## 限制",
    "",
    "- 评审由同一 Provider / 模型（独立调用）完成，存在自评偏差，未做人工盲评。",
    `- 样本量小：每渠道 ${SCENARIOS.length} 个场景、单角色（八奈见杏菜预设）单次运行；真实模型输出有随机性，复跑数值会波动。`,
    "- 贴纸只解析意图标记，未真实调用 Telegram API 发送；Telegram 分段只验证生成与净化结果，未覆盖 Outbox 延迟、typing 状态与发送失败重试。",
    "- Web 与 Telegram 展示文本均按 contracts 的 `splitChatReply` 净化，未覆盖 Web 客户端渲染与历史消息展示。",
    "- 运行结束后删除临时用户（角色、会话、消息、关系、usage 级联清理）并清理对应 outbox / pg-boss 任务；不改动开发库其它数据。",
    "",
    "## 失败项",
    "",
  ];
  if (failed.length === 0 && state.fatalError === null) lines.push("- 无。");
  else {
    for (const row of failed)
      lines.push(`- ${row.item}：期望 ${row.expectation}，实际 ${row.actual}`);
    if (state.fatalError !== null) lines.push(`- 运行中断：${state.fatalError}`);
  }
  return lines.join("\n");
}

async function writeReport(state: EvalState, assertions: EvalAssertion[]): Promise<string> {
  await writeEvalReportSection(
    CHAT_NATIVE_EVAL_REPORT,
    "overview",
    renderOverview(state, assertions),
  );
  for (const channel of CHANNELS)
    await writeEvalReportSection(
      CHAT_NATIVE_EVAL_REPORT,
      channel,
      renderChannelSection(channel, state),
    );
  await writeEvalReportSection(
    CHAT_NATIVE_EVAL_REPORT,
    "limits",
    renderLimitsSection(state, assertions),
  );
  return CHAT_NATIVE_EVAL_REPORT.path;
}

async function cleanup(context: AppContext, state: EvalState): Promise<void> {
  const pool = context.database.pool;
  try {
    if (state.conversationIds.length > 0) {
      await pool
        .query("delete from pgboss.job where data->>'conversationId' = any($1)", [
          state.conversationIds,
        ])
        .catch((error: unknown) => console.error("清理 pg-boss 任务失败：", error));
      await pool
        .query("delete from outbox where payload->>'conversationId' = any($1)", [
          state.conversationIds,
        ])
        .catch((error: unknown) => console.error("清理 outbox 失败：", error));
    }
    if (state.tempUserId !== null)
      await pool
        .query("delete from users where id = $1", [state.tempUserId])
        .catch((error: unknown) => console.error("清理临时用户失败：", error));
    console.log("已清理临时用户与相关 outbox / pg-boss 任务");
  } finally {
    await context.close().catch((error: unknown) => console.error("关闭应用上下文失败：", error));
  }
}

async function main(): Promise<void> {
  loadEnvironment();
  const state = createInitialState(new Date());
  let context: AppContext | null = null;
  let exitCode = 0;
  try {
    const config = parseConfig(process.env);
    context = createAppContext(config);
    state.databaseLabel = databaseLabel(config.databaseUrl);
    await runEval(context, state);
  } catch (error) {
    state.fatalError = error instanceof Error ? error.message : String(error);
    console.error("聊天原生化评测失败：", error);
    exitCode = 1;
  }
  let reportPath: string | null = null;
  const assertions = buildAssertions(state);
  try {
    reportPath = await writeReport(state, assertions);
  } catch (error) {
    console.error("写入评测报告失败：", error);
    exitCode = 1;
  }
  const failed = assertions.filter((row) => !row.passed);
  for (const channel of CHANNELS) {
    const label = CHANNEL_LABELS[channel];
    const replies = channelReplies(state, channel);
    const metrics = computeChannelMetrics(replies);
    const judge = state.judges.get(channel) ?? null;
    console.log(
      `${label}：自然度 ${judge === null ? "未评审" : judge.averageNaturalness.toFixed(2)}，OOC ${judge === null ? "未评审" : `${judge.oocCount}/${judge.scores.length}`}，展示括号 ${metrics.displayBracketCount}/${metrics.total}，平均分段 ${metrics.averageSegments.toFixed(2)}`,
    );
  }
  console.log(
    `真实模型调用：生成 ${state.generationCalls} 次 + 评审 ${state.judgeCalls} 次 = ${state.generationCalls + state.judgeCalls} 次`,
  );
  console.log(`阈值：${assertions.length - failed.length}/${assertions.length} 项通过`);
  for (const row of failed)
    console.error(`失败：${row.item}（期望 ${row.expectation}，实际 ${row.actual}）`);
  if (reportPath !== null) console.log(`报告：${reportPath}`);
  if (failed.length > 0) exitCode = 1;
  if (context !== null) await cleanup(context, state);
  process.exitCode = exitCode;
}

await main();
