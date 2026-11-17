import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { loadConfig } from "@secho/config";
import { EvalService } from "@secho/core";
import type { EvalCaseImport, EvalSampleImport } from "@secho/core";
import { createDatabase, createRepositories } from "@secho/db";
import { characterPresets } from "../apps/server/src/presets/index.ts";

interface DialogueTurn {
  user: string;
  raw?: string;
  publicText?: string;
  display?: string;
  silent?: boolean;
  originStage?: string;
}

interface DialogueSession {
  stage: string;
  character: string;
  scenario: string;
  channel: string;
  turns: DialogueTurn[];
}

interface AmiyaMessage {
  senderType: string;
  content: string;
}

interface AmiyaSession {
  label: string;
  messages: AmiyaMessage[];
  snapshots?: Array<{ template_version?: string }>;
}

const stageLabels: Record<string, string> = {
  baseline: "基线",
  candidate: "候选",
  "turns-before": "调整前",
  "turns-refined": "调整后",
};

function delivered(turn: DialogueTurn): string {
  return turn.publicText ?? turn.display ?? (turn.silent ? "" : (turn.raw ?? ""));
}

function buildCasesForStagePair(
  sessions: readonly DialogueSession[],
  stageA: string,
  stageB: string,
  dataset: string,
): EvalCaseImport[] {
  const index = new Map<string, DialogueSession>();
  for (const session of sessions)
    index.set(`${session.stage}|${session.character}|${session.scenario}`, session);
  const cases: EvalCaseImport[] = [];
  for (const sessionA of sessions) {
    if (sessionA.stage !== stageA) continue;
    const sessionB = index.get(`${stageB}|${sessionA.character}|${sessionA.scenario}`);
    if (sessionB === undefined) continue;
    const preset = characterPresets.find((item) => item.id === sessionA.character);
    const count = Math.min(sessionA.turns.length, sessionB.turns.length);
    for (let turnIndex = 0; turnIndex < count; turnIndex += 1) {
      const turnA = sessionA.turns[turnIndex];
      const turnB = sessionB.turns[turnIndex];
      if (turnA === undefined || turnB === undefined) continue;
      const prehistory: EvalCaseImport["prehistory"] = [];
      for (let previous = 0; previous < turnIndex; previous += 1) {
        const turn = sessionA.turns[previous];
        if (turn === undefined) continue;
        prehistory.push({ speaker: "user", text: turn.user });
        const reply = delivered(turn);
        if (reply.length > 0) prehistory.push({ speaker: "character", text: reply });
      }
      const samples: [EvalSampleImport, EvalSampleImport] = [
        {
          slot: "A",
          variantLabel: stageLabels[stageA] ?? stageA,
          variantConfig: {
            dataset,
            stage: stageA,
            channel: sessionA.channel,
            promptHash: (turnA as { promptHash?: string }).promptHash ?? null,
          },
          deliveredText: delivered(turnA),
          rawText: turnA.raw ?? "",
        },
        {
          slot: "B",
          variantLabel: stageLabels[stageB] ?? stageB,
          variantConfig: {
            dataset,
            stage: stageB,
            channel: sessionB.channel,
            promptHash: (turnB as { promptHash?: string }).promptHash ?? null,
          },
          deliveredText: delivered(turnB),
          rawText: turnB.raw ?? "",
        },
      ];
      cases.push({
        caseKey: `${dataset}/${stageA}-${stageB}/${sessionA.character}/${sessionA.scenario}/${turnIndex + 1}`,
        characterName: preset?.name ?? sessionA.character,
        counterpartName: preset?.profile?.counterpart?.name ?? null,
        mode: "companion",
        relationship: preset?.profile?.counterpart?.address ?? null,
        prehistory,
        userMessages: [turnA.user],
        acceptableStrategies: [],
        factConstraints: [],
        scoringAnchor: null,
        samples,
      });
    }
  }
  return cases;
}

export function buildCharacterDialogueCases(data: {
  sessions: DialogueSession[];
}): EvalCaseImport[] {
  const dataset = "character-dialogue";
  return [
    ...buildCasesForStagePair(data.sessions, "baseline", "candidate", dataset),
    ...buildCasesForStagePair(data.sessions, "turns-before", "turns-refined", dataset),
  ];
}

export function buildAmiyaCases(data: { sessions: AmiyaSession[] }): EvalCaseImport[] {
  const groups = new Map<string, AmiyaSession[]>();
  for (const session of data.sessions) {
    const version = session.label.slice(0, session.label.indexOf("/"));
    const scenario = session.label.slice(session.label.indexOf("/") + 1);
    if (version.length === 0 || scenario.length === 0) continue;
    const list = groups.get(scenario) ?? [];
    list.push(session);
    groups.set(scenario, list);
  }
  const cases: EvalCaseImport[] = [];
  for (const [scenario, sessions] of groups) {
    const sorted = [...sessions].sort((left, right) =>
      left.label.localeCompare(right.label, "en", { numeric: true }),
    );
    const [first, second] = sorted;
    if (first === undefined || second === undefined) continue;
    const buildSample = (session: AmiyaSession, slot: "A" | "B"): EvalSampleImport | null => {
      const messages = session.messages;
      const lastCharacter = messages.findLastIndex((message) => message.senderType === "character");
      if (lastCharacter < 0) return null;
      const context = messages.slice(0, lastCharacter);
      const userMessages = context
        .filter((message) => message.senderType === "user")
        .map((message) => message.content);
      const prehistory: EvalCaseImport["prehistory"] = [];
      for (const message of messages.slice(0, lastCharacter)) {
        if (message.senderType !== "user" && message.senderType !== "character") continue;
        prehistory.push({
          speaker: message.senderType === "user" ? "user" : "character",
          text: message.content,
        });
      }
      const reply = messages[lastCharacter];
      if (reply === undefined) return null;
      return {
        slot,
        variantLabel: session.label.slice(0, session.label.indexOf("/")),
        variantConfig: {
          dataset: "amiya-search-vision",
          label: session.label,
          templateVersion: session.snapshots?.[0]?.template_version ?? null,
          userMessages,
        },
        deliveredText: reply.content,
        rawText: reply.content,
      };
    };
    const sampleA = buildSample(first, "A");
    const sampleB = buildSample(second, "B");
    if (sampleA === null || sampleB === null) continue;
    cases.push({
      caseKey: `amiya-search-vision/${scenario}`,
      characterName: "阿米娅",
      counterpartName: "博士",
      mode: "companion",
      relationship: "博士",
      prehistory: [],
      userMessages: (sampleA.variantConfig.userMessages as string[] | undefined) ?? [],
      acceptableStrategies: [],
      factConstraints: [],
      scoringAnchor: null,
      samples: [sampleA, sampleB],
    });
  }
  return cases;
}

function sourceHash(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 32);
}

async function ownerIdByEmail(
  database: ReturnType<typeof createDatabase>,
  email: string,
): Promise<string> {
  const rows = await database.pool.query<{ id: string }>(
    "select id from users where lower(email) = lower($1)",
    [email],
  );
  const row = rows.rows[0];
  if (!row) throw new Error(`找不到用户 ${email}，请先在 Web 注册或改用 --email=`);
  return row.id;
}

async function main(): Promise<void> {
  const requested = process.argv
    .find((argument) => argument.startsWith("--dataset="))
    ?.split("=")[1];
  const email =
    process.argv
      .find((argument) => argument.startsWith("--email="))
      ?.split("=")
      .slice(1)
      .join("=") ?? "admin@example.com";
  const dataset = requested ?? "all";
  const config = loadConfig();
  const database = createDatabase(config.databaseUrl);
  try {
    const repositories = createRepositories(database.db);
    const service = new EvalService({
      eval: repositories.eval,
      ids: { next: () => crypto.randomUUID() },
      clock: { now: () => new Date() },
    });
    const ownerId = await ownerIdByEmail(database, email);
    const imports: Array<{
      title: string;
      file: string;
      dataset: string;
      cases: EvalCaseImport[];
    }> = [];
    if (dataset === "all" || dataset === "character-dialogue") {
      const file = "docs/eval/character-dialogue/results.json";
      const content = await readFile(file, "utf8");
      const data = JSON.parse(content) as { sessions: DialogueSession[] };
      imports.push({
        title: "旧样本：双角色语言（调整前/后）",
        file,
        dataset: "character-dialogue",
        cases: buildCharacterDialogueCases(data),
      });
    }
    if (dataset === "all" || dataset === "amiya") {
      const file = "docs/eval/amiya-search-vision/results.json";
      const content = await readFile(file, "utf8");
      const data = JSON.parse(content) as { sessions: AmiyaSession[] };
      imports.push({
        title: "旧样本：阿米娅联网与读图版本",
        file,
        dataset: "amiya-search-vision",
        cases: buildAmiyaCases(data),
      });
    }
    for (const item of imports) {
      const content = await readFile(item.file, "utf8");
      const result = await service.importDataset(ownerId, {
        title: item.title,
        sourceHash: sourceHash(content),
        dataset: { kind: item.dataset, file: item.file },
        model: null,
        cases: item.cases,
      });
      console.log(
        `${item.title}：题目 ${item.cases.length}，导入 ${result.created}，运行 ${result.run.id}`,
      );
    }
  } finally {
    await database.pool.end();
  }
}

if (process.argv[1]?.endsWith("eval-import.ts") === true) {
  await main();
}
