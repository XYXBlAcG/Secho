import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { loadEnvironment, parseConfig } from "@secho/config";
import { createDatabase } from "@secho/db";
import {
  MEMORY_PERSONA_EVAL_REPORT,
  escapeTableCell,
  renderAssertionTable,
  writeEvalReportSection,
  type EvalAssertion,
} from "./eval-report.ts";

const API = "http://localhost:3000";
const ORIGIN = "http://localhost:5173";
const ADMIN_EMAIL = "admin@example.com";
const START_TIMEOUT_MS = 30000;
const EXTRACTION_TIMEOUT_MS = 180000;
const POLL_INTERVAL_MS = 5000;
const BATCH_A = [
  "你好，我叫阿岚，是一名后端程序员。",
  "我喜欢你温柔一点，也希望你偶尔毒舌一点。",
  "我养了一只叫团子的橘猫。",
  "再说一次：我喜欢你温柔一点，也希望你偶尔毒舌一点。",
  "我不吃香菜。",
  "下周五我要参加一个重要的面试。",
];
const BATCH_B = [
  "以后对我说话可以温柔一点吗？我更喜欢被温柔对待。",
  "其实你偶尔毒舌一点我也很喜欢，不用完全改掉。",
  "我最近在学吉他，每天练半小时。",
  "我家猫团子最近有点挑食。",
  "我特别喜欢晚上喝热牛奶。",
  "我确实更希望你温柔一点，这是我的明确偏好。",
];

interface PersonaAdaptation {
  attributeId: string;
  attributeName: string;
  baseWeight: number;
  effectiveWeight: number;
  offset: number;
  locked: boolean;
}

interface TraitTimelineEntry {
  id: string;
  attributeId: string;
  attributeName: string;
  beforeWeight: number;
  afterWeight: number;
  delta: number;
  reason: string;
  approvedBy: string;
  createdAt: string;
}

interface PersonaState {
  characterId: string;
  baseVersion: number;
  adaptations: PersonaAdaptation[];
  timeline: TraitTimelineEntry[];
  updatedAt: string | null;
}

interface RelationshipState {
  stage: string;
  intent: string;
  familiarity: number;
  trust: number;
  affection: number;
  tension: number;
  interactionCount: number;
  lastInteractionAt: string | null;
  updatedAt: string;
}

interface Memory {
  id: string;
  kind: string;
  content: string;
  importance: number;
  sensitivity: string;
}

interface Character {
  id: string;
  name: string;
}

interface Conversation {
  id: string;
  characterId: string;
}

interface ManagedProcess {
  name: string;
  child: ChildProcess;
  logs: string[];
}

interface RealSignalEvidence {
  provider: string;
  model: string;
  sentMessages: string[];
  waitSeconds: number;
  persona: PersonaState | null;
  relationship: RelationshipState | null;
  memories: Memory[];
  rolledBack: PersonaState | null;
  notes: string[];
}

interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH";
  cookie?: string;
  body?: unknown;
}

async function apiJson<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${API}${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(
      `${options.method ?? "GET"} ${path} -> ${response.status}: ${text.slice(0, 500)}`,
    );
  return (text.length > 0 ? JSON.parse(text) : null) as T;
}

async function apiReachable(): Promise<boolean> {
  try {
    const response = await fetch(`${API}/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function signUp(email: string): Promise<string> {
  const response = await fetch(`${API}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ name: "真实信号评测", email, password: "password12345" }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`注册失败 ${response.status}: ${text.slice(0, 500)}`);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .join("; ");
  if (cookie.length === 0) throw new Error("注册成功但未返回会话 Cookie");
  return cookie;
}

async function sendChatMessage(
  cookie: string,
  conversationId: string,
  content: string,
): Promise<void> {
  const response = await fetch(`${API}/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie },
    body: JSON.stringify({ content }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`发送消息失败 ${response.status}: ${text.slice(0, 500)}`);
  const events = text
    .split("\n\n")
    .filter((frame) => frame.startsWith("data:"))
    .map((frame) => JSON.parse(frame.slice(5).trim()) as Record<string, unknown>);
  if (!events.some((event) => event["type"] === "message.done")) {
    const failure = events.find((event) => event["type"] === "error");
    throw new Error(`消息未完成：${JSON.stringify(failure ?? events.at(-1) ?? "没有收到事件")}`);
  }
}

function startProcess(name: string, entry: string, cwd: string): ManagedProcess {
  const child = spawn(process.execPath, [entry], {
    cwd,
    env: { ...process.env, PORT: "3000" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const managed: ManagedProcess = { name, child, logs: [] };
  const append = (chunk: Buffer): void => {
    managed.logs.push(chunk.toString("utf8"));
    if (managed.logs.length > 500) managed.logs.splice(0, managed.logs.length - 500);
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  return managed;
}

function processLog(managed: ManagedProcess | null): string {
  return managed === null ? "" : managed.logs.join("");
}

async function waitFor(input: {
  label: string;
  timeoutMs: number;
  predicate: () => Promise<boolean> | boolean;
  logs: () => string;
  exited: () => boolean;
}): Promise<void> {
  const deadline = Date.now() + input.timeoutMs;
  while (Date.now() < deadline) {
    if (await input.predicate()) return;
    if (input.exited())
      throw new Error(`${input.label} 失败：进程提前退出\n${input.logs().slice(-3000)}`);
    await sleep(500);
  }
  throw new Error(`${input.label} 超时\n${input.logs().slice(-3000)}`);
}

async function stopProcess(managed: ManagedProcess | null): Promise<void> {
  if (managed === null) return;
  const { child } = managed;
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

async function waitForTimeline(
  cookie: string,
  characterId: string,
  timeoutMs: number,
): Promise<PersonaState> {
  const startedAt = Date.now();
  let state = await apiJson<PersonaState>(`/api/characters/${characterId}/persona-state`, {
    cookie,
  });
  while (state.timeline.length === 0 && Date.now() - startedAt < timeoutMs) {
    await sleep(POLL_INTERVAL_MS);
    state = await apiJson<PersonaState>(`/api/characters/${characterId}/persona-state`, {
      cookie,
    });
    console.log(
      `等待人格时间线：${state.timeline.length} 条，已等待 ${Math.round((Date.now() - startedAt) / 1000)} 秒`,
    );
  }
  return state;
}

function renderTimelineTable(entries: TraitTimelineEntry[]): string[] {
  if (entries.length === 0) return ["（无时间线条目）"];
  return [
    "| 属性 | before → after | delta | 原因 | 批准 |",
    "| --- | --- | --- | --- | --- |",
    ...entries.map(
      (entry) =>
        `| ${escapeTableCell(entry.attributeName)}（${escapeTableCell(entry.attributeId)}） | ${entry.beforeWeight} → ${entry.afterWeight} | ${entry.delta > 0 ? "+" : ""}${entry.delta} | ${escapeTableCell(entry.reason)} | ${entry.approvedBy} |`,
    ),
  ];
}

async function main(): Promise<void> {
  loadEnvironment();
  const config = parseConfig(process.env);
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const database = createDatabase(config.databaseUrl);
  const startedAt = new Date();
  const evidence: RealSignalEvidence = {
    provider: "未知",
    model: "未知",
    sentMessages: [],
    waitSeconds: 0,
    persona: null,
    relationship: null,
    memories: [],
    rolledBack: null,
    notes: [],
  };
  const assertions: EvalAssertion[] = [];
  let server: ManagedProcess | null = null;
  let worker: ManagedProcess | null = null;
  let userId: string | null = null;
  let conversationId: string | null = null;
  let exitCode = 0;
  try {
    if (await apiReachable())
      throw new Error("端口 3000 已有服务在运行；真实信号 E2E 需要独占本地 API 与 worker");
    server = startProcess("server", "apps/server/src/main.ts", repoRoot);
    await waitFor({
      label: "API 启动",
      timeoutMs: START_TIMEOUT_MS,
      predicate: () => apiReachable(),
      logs: () => processLog(server),
      exited: () => (server?.child.exitCode ?? null) !== null,
    });
    worker = startProcess("worker", "apps/worker/src/main.ts", repoRoot);
    await waitFor({
      label: "worker 启动",
      timeoutMs: START_TIMEOUT_MS,
      predicate: () => processLog(worker).includes("worker 已启动"),
      logs: () => processLog(worker),
      exited: () => (worker?.child.exitCode ?? null) !== null,
    });
    console.log("server 与 worker 已启动");
    const email = `real-signals-${Date.now()}@example.com`;
    const cookie = await signUp(email);
    const userRows = await database.pool.query<{ id: string }>(
      "select id from users where email = $1",
      [email],
    );
    userId = userRows.rows[0]?.id ?? null;
    if (userId === null) throw new Error("注册成功后未在数据库中找到用户");
    const copied = await database.pool.query(
      `insert into llm_provider_configs (id, user_id, name, provider, base_url, model, api_key_ciphertext, api_key_hint, is_active, created_at, updated_at)
       select gen_random_uuid(), $1, '默认配置', provider, base_url, model, api_key_ciphertext, api_key_hint, true, now(), now()
       from llm_provider_configs c join users u on u.id = c.user_id
       where u.email = $2 and c.is_active`,
      [userId, ADMIN_EMAIL],
    );
    if (copied.rowCount === 0)
      throw new Error(`未找到 ${ADMIN_EMAIL} 的模型 Provider 配置，真实信号 E2E 无法运行`);
    const providerRows = await database.pool.query<{
      provider: string;
      base_url: string | null;
      model: string;
    }>(
      "select provider, base_url, model from llm_provider_configs where user_id = $1 and is_active",
      [userId],
    );
    const provider = providerRows.rows[0];
    if (!provider || provider.provider === "fake")
      throw new Error("复制的模型 Provider 配置无效（fake 或缺失）");
    evidence.provider = `${provider.provider}（base_url: ${provider.base_url ?? "默认"}）`;
    evidence.model = provider.model;
    console.log(`临时用户 ${email}，Provider ${evidence.provider}，模型 ${evidence.model}`);
    const character = await apiJson<Character>("/api/characters", {
      method: "POST",
      cookie,
      body: {
        name: "真实信号测试角色",
        core: {
          description: "一位嘴硬心软的搭档，会记住对方说过的话。",
          personality: "",
          scenario: "",
          firstMessage: "",
          exampleDialogue: "",
        },
        attributeWeights: {
          tsundere: { weight: 40, locked: false },
          gentle: { weight: 50, locked: false },
        },
      },
    });
    const conversation = await apiJson<Conversation>("/api/conversations", {
      method: "POST",
      cookie,
      body: { characterId: character.id },
    });
    conversationId = conversation.id;
    console.log(`角色 ${character.id}，会话 ${conversation.id}`);
    for (const content of BATCH_A) {
      await sendChatMessage(cookie, conversation.id, content);
      evidence.sentMessages.push(content);
      console.log(`已发送：${content}`);
    }
    let waitStartedAt = Date.now();
    let personaState = await waitForTimeline(cookie, character.id, EXTRACTION_TIMEOUT_MS);
    evidence.waitSeconds = Math.round((Date.now() - waitStartedAt) / 1000);
    if (personaState.timeline.length === 0) {
      evidence.notes.push(
        `首批 ${BATCH_A.length} 条消息后 ${evidence.waitSeconds} 秒未产生人格时间线，追加 ${BATCH_B.length} 条消息`,
      );
      for (const content of BATCH_B) {
        await sendChatMessage(cookie, conversation.id, content);
        evidence.sentMessages.push(content);
        console.log(`已发送：${content}`);
      }
      waitStartedAt = Date.now();
      personaState = await waitForTimeline(cookie, character.id, EXTRACTION_TIMEOUT_MS);
      evidence.waitSeconds += Math.round((Date.now() - waitStartedAt) / 1000);
    }
    evidence.persona = personaState;
    evidence.relationship = await apiJson<RelationshipState>(
      `/api/relationships?characterId=${character.id}`,
      { cookie },
    );
    evidence.memories = await apiJson<Memory[]>(`/api/memories?characterId=${character.id}`, {
      cookie,
    });
    const relationship = evidence.relationship;
    assertions.push({
      item: "关系互动",
      expectation: "relationship.interactionCount > 0",
      actual: `interactionCount=${relationship.interactionCount}，stage=${relationship.stage}`,
      passed: relationship.interactionCount > 0,
    });
    assertions.push({
      item: "人格时间线",
      expectation: "至少 1 条真实模型信号产生的时间线",
      actual: `${personaState.timeline.length} 条（抽取等待 ${evidence.waitSeconds} 秒）`,
      passed: personaState.timeline.length >= 1,
    });
    const maxAbsOffset = personaState.adaptations.reduce(
      (max, adaptation) => Math.max(max, Math.abs(adaptation.offset)),
      0,
    );
    assertions.push({
      item: "人格偏移有界",
      expectation: "所有 adaptations |offset| ≤ 25",
      actual: `最大 |offset|=${maxAbsOffset}（adaptations ${personaState.adaptations.length} 条）`,
      passed: personaState.adaptations.every((adaptation) => Math.abs(adaptation.offset) <= 25),
    });
    const nonzeroAdaptations = personaState.adaptations.filter(
      (adaptation) => adaptation.offset !== 0,
    );
    assertions.push({
      item: "抽取生效",
      expectation: "存在非零人格偏移（真实信号已落到适应层）",
      actual: `非零偏移 ${nonzeroAdaptations.length} 个：${nonzeroAdaptations
        .map(
          (adaptation) =>
            `${adaptation.attributeId}${adaptation.offset > 0 ? "+" : ""}${adaptation.offset}`,
        )
        .join("，")}`,
      passed: nonzeroAdaptations.length > 0,
    });
    if (personaState.timeline.length > 0) {
      const rolledBack = await apiJson<PersonaState>(
        `/api/characters/${character.id}/persona-rollback`,
        { method: "POST", cookie, body: {} },
      );
      evidence.rolledBack = rolledBack;
      assertions.push({
        item: "回滚",
        expectation: "POST persona-rollback 全部回滚后 adaptations 为空",
        actual: `adaptations=${rolledBack.adaptations.length} 条，时间线 ${personaState.timeline.length} → ${rolledBack.timeline.length} 条`,
        passed: rolledBack.adaptations.length === 0,
      });
    }
    const failed = assertions.filter((row) => !row.passed);
    const reportLines = [
      "## 真实模型信号 E2E",
      "",
      `- 日期：${startedAt.toISOString()}（耗时约 ${Math.round((Date.now() - startedAt.getTime()) / 1000)} 秒）`,
      `- Provider：${evidence.provider}；模型：${evidence.model}（Provider 配置行复制自 \`${ADMIN_EMAIL}\`，未写入明文密钥）`,
      `- 链路：临时注册用户（Origin \`${ORIGIN}\`）→ 脚本内后台启动 server(:3000) 与 worker → 发送 ${evidence.sentMessages.length} 条消息（含明确偏好与事实，偏好出现 2 次以上）→ worker 异步抽取 → 读取 persona-state / relationships / memories → POST persona-rollback 全部回滚。`,
      `- 等待：worker 抽取轮询间隔 ${POLL_INTERVAL_MS / 1000} 秒，累计等待 ${evidence.waitSeconds} 秒（单批上限 ${EXTRACTION_TIMEOUT_MS / 1000} 秒）。`,
      ...(evidence.notes.length > 0 ? [`- 追加轮次：${evidence.notes.join("；")}`] : []),
      "",
      "### 断言",
      "",
      renderAssertionTable(assertions),
      "",
      "### 真实模型输出证据",
      "",
      "#### 人格时间线",
      "",
      ...renderTimelineTable(personaState.timeline),
      "",
      "#### 关系指标",
      "",
      `stage=${relationship.stage}，familiarity=${relationship.familiarity}，trust=${relationship.trust}，affection=${relationship.affection}，tension=${relationship.tension}，interactionCount=${relationship.interactionCount}，lastInteractionAt=${relationship.lastInteractionAt ?? "null"}`,
      "",
      "#### 抽取的记忆",
      "",
      ...(evidence.memories.length === 0
        ? ["（本次运行未抽取到记忆）"]
        : evidence.memories.slice(0, 10).map((memory) => `- [${memory.kind}] ${memory.content}`)),
      "",
      `回滚后：adaptations=${evidence.rolledBack?.adaptations.length ?? "未执行"} 条，时间线 ${personaState.timeline.length} → ${evidence.rolledBack?.timeline.length ?? "未执行"} 条。`,
      "",
      "### 限制",
      "",
      "- 真实模型输出有随机性：时间线条数与偏移强度取决于本次模型返回，复跑可能不同；本报告记录一次可复现的运行证据。",
      "- 单角色、单次运行；30 天衰减与每日 reflection / 每周画像审阅不在本 E2E 覆盖范围。",
      "- 失败时不做重试补偿，按实际等待窗口判定；超时原因与进程日志会写入报告。",
      "- 适应层允许对基础权重为 0 的属性产生偏移（真实模型可能选择未配置的属性）；该行为是否符合预期待确认。",
      "- 评测结束后删除临时用户（级联角色、会话、记忆、关系、人格账本、Provider 配置）、相关 outbox 与 pg-boss 任务，并停止 server / worker。",
    ];
    const reportPath = await writeEvalReportSection(
      MEMORY_PERSONA_EVAL_REPORT,
      "real-signals",
      reportLines.join("\n"),
    );
    console.log(
      `真实 E2E：时间线 ${personaState.timeline.length} 条，关系 interactionCount=${relationship.interactionCount}，记忆 ${evidence.memories.length} 条，回滚后 adaptations=${evidence.rolledBack?.adaptations.length ?? "未执行"}`,
    );
    for (const row of failed)
      console.error(`失败：${row.item}（期望 ${row.expectation}，实际 ${row.actual}）`);
    console.log(`报告：${reportPath}`);
    if (failed.length > 0) exitCode = 1;
  } catch (error) {
    exitCode = 1;
    const message = error instanceof Error ? error.message : String(error);
    console.error("真实信号 E2E 失败：", error);
    const logText = `${processLog(server)}\n${processLog(worker)}`;
    const failureLines = [
      "## 真实模型信号 E2E",
      "",
      `- 日期：${startedAt.toISOString()}`,
      `- Provider：${evidence.provider}；模型：${evidence.model}`,
      "- 结果：**未通过**（不伪造时间线与偏移证据）",
      `- 原因：${message.split("\n")[0]}`,
      `- 已发送消息：${evidence.sentMessages.length} 条`,
      evidence.relationship === null
        ? "- 关系指标：未读取"
        : `- 关系指标（部分证据）：stage=${evidence.relationship.stage}，interactionCount=${evidence.relationship.interactionCount}，familiarity=${evidence.relationship.familiarity}，trust=${evidence.relationship.trust}`,
      evidence.persona === null
        ? "- 人格时间线：未产生"
        : `- 人格时间线：${evidence.persona.timeline.length} 条`,
      ...(evidence.notes.length > 0 ? [`- 追加轮次：${evidence.notes.join("；")}`] : []),
      "",
      "### 进程日志（末尾）",
      "",
      "```text",
      logText.slice(-6000).trim().length === 0 ? "（无进程日志）" : logText.slice(-6000).trim(),
      "```",
      "",
      "- 清理：已停止 server / worker，并删除临时用户与相关 outbox / pg-boss 任务。",
      "- 限制：真实模型信号依赖 Provider 可用性与 worker 抽取时延；失败原因见上。",
    ];
    await writeEvalReportSection(
      MEMORY_PERSONA_EVAL_REPORT,
      "real-signals",
      failureLines.join("\n"),
    ).catch((reportError: unknown) => console.error("写入失败报告失败：", reportError));
  } finally {
    await stopProcess(worker);
    await stopProcess(server);
    if (conversationId !== null) {
      await database.pool
        .query("delete from pgboss.job where data->>'conversationId' = $1", [conversationId])
        .catch((error: unknown) => console.error("清理 pg-boss 任务失败：", error));
      await database.pool
        .query("delete from outbox where payload->>'conversationId' = $1", [conversationId])
        .catch((error: unknown) => console.error("清理 outbox 失败：", error));
    }
    if (userId !== null) {
      await database.pool
        .query("delete from users where id = $1", [userId])
        .catch((error: unknown) => console.error("清理临时用户失败：", error));
    }
    await database.pool.end().catch(() => undefined);
  }
  process.exitCode = exitCode;
}

await main();
