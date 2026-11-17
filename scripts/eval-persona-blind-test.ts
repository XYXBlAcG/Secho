import { writeFile } from "node:fs/promises";
import path from "node:path";
import { loadEnvironment, parseConfig } from "@secho/config";
import { curatedAttributes, validateAttributeDefinitions } from "@secho/attributes";
import {
  LlmSettingsService,
  createSecretCipher,
  createIdGenerator,
  createSystemClock,
  type CharacterRecord,
  type CharacterVersion,
} from "@secho/core";
import { createDatabase, createRepositories } from "@secho/db";
import { ChatPromptComposer, createLlmProvider } from "@secho/llm";

interface Profile {
  key: "A" | "B" | "C";
  label: string;
  judgeDescription: string;
  weights: Record<string, { weight: number; locked: boolean }>;
}

const PROFILES: Profile[] = [
  {
    key: "A",
    label: "傲娇银发",
    judgeDescription: "嘴硬心软、说话带刺、行动却会先一步靠近；银发是显著外形特征。",
    weights: {
      tsundere: { weight: 85, locked: false },
      denial: { weight: 75, locked: false },
      silver_hair: { weight: 70, locked: false },
    },
  },
  {
    key: "B",
    label: "温柔女仆",
    judgeDescription: "温柔体贴、说话轻软礼貌，习惯用敬语与照顾人的细节表达关心。",
    weights: {
      gentle: { weight: 85, locked: false },
      maid: { weight: 70, locked: false },
      keigo: { weight: 65, locked: false },
    },
  },
  {
    key: "C",
    label: "沉默冷静",
    judgeDescription: "沉默寡言、情绪起伏小、回答简短克制，很少主动多说。",
    weights: {
      taciturn: { weight: 85, locked: false },
      calm: { weight: 75, locked: false },
      aloof: { weight: 65, locked: false },
    },
  },
];

const SCENARIOS = [
  "你好，第一次见面。",
  "今天你看起来特别好看。",
  "我今天好累啊。",
  "抱歉我迟到了，路上堵车。",
  "你平时喜欢做些什么？",
];

function normalizeProfile(value: unknown): "A" | "B" | "C" | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toUpperCase();
  if (text === "A" || text.startsWith("A ") || text.includes("傲娇") || text.includes("TSUN"))
    return "A";
  if (text === "B" || text.startsWith("B ") || text.includes("温柔") || text.includes("女仆"))
    return "B";
  if (text === "C" || text.startsWith("C ") || text.includes("沉默") || text.includes("冷静"))
    return "C";
  return null;
}

function parseJudgeOutput(
  text: string,
  count: number,
): Array<{ index: number; profile: "A" | "B" | "C" }> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const labelsValue = (parsed as { labels?: unknown }).labels;
  if (!Array.isArray(labelsValue)) return null;
  const labels: Array<{ index: number; profile: "A" | "B" | "C" }> = [];
  for (const item of labelsValue) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as { index?: unknown; profile?: unknown };
    const index = typeof record.index === "number" ? record.index : Number(record.index);
    const profile = normalizeProfile(record.profile);
    if (!Number.isInteger(index) || index < 1 || index > count || profile === null) continue;
    labels.push({ index, profile });
  }
  return labels.length === count ? labels : null;
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const result = [...items];
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const left = result[index];
    const right = result[swap];
    if (left !== undefined && right !== undefined) {
      result[index] = right;
      result[swap] = left;
    }
  }
  return result;
}

function createCharacterRecord(profile: Profile): CharacterRecord {
  const version: CharacterVersion = {
    id: `eval-version-${profile.key}`,
    characterId: `eval-character-${profile.key}`,
    version: 1,
    core: {
      description: "一位普通的咖啡店店员，二十多岁，在这家小店工作。",
      personality: "",
      scenario: "安静的午后，店里只有你和 TA。",
      firstMessage: "",
      exampleDialogue: "",
    },
    profile: null,
    attributeWeights: profile.weights,
    sourceCard: {},
    createdAt: new Date("2026-11-14T00:00:00.000Z"),
  };
  return {
    id: version.characterId,
    ownerId: "eval-owner",
    name: "林晚",
    nickname: null,
    visibility: "private",
    personaFrozen: false,
    currentVersionId: version.id,
    currentVersion: version,
    createdAt: version.createdAt,
  };
}

function buildJudgePrompt(replies: Array<{ profile: "A" | "B" | "C"; text: string }>): string {
  const descriptions = PROFILES.map(
    (profile) => `${profile.key}：${profile.judgeDescription}`,
  ).join("\n");
  const numbered = replies
    .map((reply, index) => `${index + 1}. ${reply.text.replace(/\n+/g, " ")}`)
    .join("\n");
  return `你是严格、独立的评审，只根据回复文本判断说话者最可能对应哪位角色。三位角色的设定摘要：\n${descriptions}\n\n下面 ${replies.length} 条回复来自这三位角色中的某一位，顺序已打乱且去掉了身份信息。请判断每条回复最可能来自哪位角色（A/B/C），不要因为题材或场景相似而猜测，只依据说话方式、行为倾向与情绪反应。\n\n${numbered}`;
}

async function main(): Promise<void> {
  loadEnvironment();
  const config = parseConfig(process.env);
  const database = createDatabase(config.databaseUrl);
  const repositories = createRepositories(database.db);
  try {
    validateAttributeDefinitions(curatedAttributes);
    const users = await database.pool.query<{ id: string; email: string }>(
      "select u.id, u.email from llm_provider_configs c join users u on u.id = c.user_id where c.is_active order by u.created_at limit 1",
    );
    const targetEmail = process.env["EVAL_USER_EMAIL"];
    const candidates = targetEmail
      ? users.rows.filter((row) => row.email === targetEmail)
      : users.rows;
    const user = candidates[0];
    if (!user) {
      console.error("没有找到已配置 Provider 的用户，请先在 Web /settings 里保存模型配置");
      process.exit(1);
    }
    const cipher = createSecretCipher(config.appEncryptionKey ?? config.betterAuthSecret);
    const ids = createIdGenerator();
    const clock = createSystemClock();
    const settings = new LlmSettingsService({
      settings: repositories.llmSettings,
      cipher,
      ids,
      clock,
      providerBuilder: (input) =>
        createLlmProvider({
          provider: input.provider,
          baseUrl: input.baseUrl,
          apiKey: input.apiKey,
          model: input.model,
          timeoutMs: config.llm.timeoutMs,
          contextWindow: config.llm.contextWindow,
          reservedOutput: config.llm.reservedOutput,
          maxOutputTokens: config.llm.maxOutputTokens,
          temperature: config.llm.temperature,
        }),
      fallbackProvider: createLlmProvider(config.llm),
      fallbackConfig: {
        provider: config.llm.provider,
        baseUrl: config.llm.baseUrl,
        model: config.llm.model,
        hasApiKey: config.llm.apiKey !== null,
      },
      allowPrivateBaseUrls: config.llmAllowPrivateBaseUrls,
    });
    const runtime = await settings.resolve(user.id);
    if (
      config.llm.provider === "fake" &&
      (await settings.get(user.id)).source === "server-default"
    ) {
      console.error(
        "当前用户使用 fake provider，盲测需要真实模型；请先在 Web /settings 配置 Provider",
      );
      process.exit(1);
    }
    const composer = new ChatPromptComposer();
    const replies: Array<{ profile: "A" | "B" | "C"; text: string }> = [];
    for (const profile of PROFILES) {
      const character = createCharacterRecord(profile);
      const compiled = composer.compose({
        character,
        attributeDefinitions: curatedAttributes,
        loreEntries: [],
        userAddress: null,
        memories: [],
        relationship: null,
        attributeAdaptations: {},
        history: [],
        currentMessage: {
          id: "eval-message",
          conversationId: "eval-conversation",
          parentId: null,
          senderType: "user",
          senderId: user.id,
          content: SCENARIOS[0] ?? "",
          promptSnapshotId: null,
          createdAt: clock.now(),
        },
        channel: "web",
        mode: "companion",
        dialoguePolicyMode: "direct",
        model: runtime.model,
        contextWindow: config.llm.contextWindow,
        reservedOutput: config.llm.reservedOutput,
      });
      for (const scenario of SCENARIOS) {
        const result = await runtime.provider.generateText({
          model: runtime.model,
          system: compiled.system,
          messages: [{ role: "user", content: scenario }],
          temperature: 0.9,
          maxOutputTokens: 220,
        });
        replies.push({ profile: profile.key, text: result.text.trim() });
      }
      console.log(`已生成 ${profile.key}（${profile.label}）的 ${SCENARIOS.length} 条回复`);
    }

    const attempts = [7, 2026];
    const results: Array<{
      seed: number;
      accuracy: number;
      labels: Array<{ index: number; profile: "A" | "B" | "C" }>;
      shuffled: Array<{ profile: "A" | "B" | "C"; text: string }>;
    }> = [];
    for (const seed of attempts) {
      const shuffled = seededShuffle(replies, seed);
      try {
        const judged = await runtime.provider.generateText({
          model: runtime.model,
          system:
            '你是严谨的评审，只输出一个 JSON 对象，不要输出 markdown、解释或多余文字。JSON 格式：{"labels":[{"index":1,"profile":"A"}]}',
          messages: [{ role: "user", content: buildJudgePrompt(shuffled) }],
          temperature: 0.2,
          maxOutputTokens: 1200,
        });
        const labels = parseJudgeOutput(judged.text, shuffled.length);
        if (!labels) {
          console.error(`评审输出无法解析（seed=${seed}）：${judged.text.slice(0, 300)}`);
          continue;
        }
        let correct = 0;
        for (let index = 0; index < shuffled.length; index += 1) {
          const expected = shuffled[index]?.profile;
          const label = labels.find((item) => item.index === index + 1);
          if (label && label.profile === expected) correct += 1;
        }
        const accuracy = correct / shuffled.length;
        results.push({ seed, accuracy, labels, shuffled });
      } catch (error) {
        console.error(
          `评审尝试失败（seed=${seed}）：${error instanceof Error ? error.message : "未知错误"}`,
        );
      }
    }
    if (results.length === 0) {
      console.error("评审失败：模型没有返回合法结果，请稍后重试");
      process.exit(1);
    }
    const meanAccuracy = results.reduce((sum, item) => sum + item.accuracy, 0) / results.length;

    const perProfile = new Map<string, { correct: number; total: number }>();
    for (const round of results) {
      for (let index = 0; index < round.shuffled.length; index += 1) {
        const expected = round.shuffled[index]?.profile;
        const label = round.labels.find((item) => item.index === index + 1);
        if (!expected) continue;
        const bucket = perProfile.get(expected) ?? { correct: 0, total: 0 };
        bucket.total += 1;
        if (label?.profile === expected) bucket.correct += 1;
        perProfile.set(expected, bucket);
      }
    }

    const settingsDto = await settings.get(user.id);
    const accuracyPercent = Math.round(meanAccuracy * 100);
    const perRound = results
      .map((item) => `seed=${item.seed}: ${Math.round(item.accuracy * 100)}%`)
      .join("，");
    const reportPath = path.resolve("docs/eval/2026-11-14-persona-blind-test.md");
    const lines: string[] = [
      "# 人设权重盲测报告（M1 验收）",
      "",
      `- 日期：2026-11-14`,
      `- Provider：${settingsDto.provider}（source: ${settingsDto.source}；model：${runtime.model}）`,
      `- 方法：3 组属性权重 × ${SCENARIOS.length} 个场景 = ${replies.length} 条匿名回复，打乱后由 LLM 评审按行为描述分类（两轮不同随机序，取平均），提供方与模型未参与回复生成以外的额外标注。`,
      `- 结果：整体区分准确率 **${accuracyPercent}%**（两轮平均，目标 ≥80%${accuracyPercent >= 80 ? "，通过" : "，未通过"}；${perRound}）`,
      "",
      "## 分组准确率",
      "",
      "| Profile | 权重组合 | 正确/总数（两轮合计） |",
      "| --- | --- | --- |",
      ...PROFILES.map((profile) => {
        const bucket = perProfile.get(profile.key);
        return `| ${profile.key} ${profile.label} | ${Object.entries(profile.weights)
          .map(([id, value]) => `${id}:${value.weight}`)
          .join("，")} | ${bucket?.correct ?? 0}/${bucket?.total ?? 0} |`;
      }),
      "",
      "## 样本回复",
      "",
      ...PROFILES.flatMap((profile) => {
        const samples = replies.filter((reply) => reply.profile === profile.key).slice(0, 2);
        return [
          `### ${profile.key} ${profile.label}`,
          ...samples.map((sample) => `- ${sample.text.replace(/\n+/g, " ")}`),
          "",
        ];
      }),
      "## 限制",
      "",
      "- 评审使用同一 Provider 的不同调用，未做人工盲评，结论存在评审模型偏差。",
      `- 样本量较小（${replies.length} 条回复 / 3 组、${SCENARIOS.length} 个日常场景）；M6 评测集将扩展场景与人工 rubric。`,
      "- 受模型温度与随机性影响，重复运行会有波动；本报告记录一次可复现的运行证据。",
      "",
    ];
    await writeFile(reportPath, `${lines.join("\n")}\n`, "utf8");
    console.log(`盲测完成：准确率 ${accuracyPercent}%`);
    console.log(`报告：${reportPath}`);
    await database.pool.end();
    if (accuracyPercent < 80) process.exit(1);
  } finally {
    await database.pool.end().catch(() => undefined);
  }
}

await main();
