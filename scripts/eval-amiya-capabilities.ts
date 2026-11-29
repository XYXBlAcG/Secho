import { randomInt, randomUUID, createHash } from "node:crypto";
import { mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { loadConfig } from "@secho/config";
import { curatedAttributes } from "@secho/attributes";
import { createDatabase, createRepositories, createUnitOfWork, runMigrations } from "@secho/db";
import {
  AttachmentService,
  CharacterService,
  ChatGenerationService,
  ChatService,
  ChatToolRegistry,
  ConversationService,
  SearchToolService,
  createSecretCipher,
  createIdGenerator,
  createSystemClock,
  type CharacterPreset,
  type Message,
} from "@secho/core";
import { ChatPromptComposer, ExaSearchProvider, createLlmProvider } from "@secho/llm";
import type { LlmRequest, LlmProvider, LlmTextResult } from "../packages/contracts/src/index.ts";
import { SharpImageProcessor } from "../apps/server/src/image-processor.ts";
import { banamiPreset } from "../apps/server/src/presets/banami.ts";
import { senjougaharaPreset } from "../apps/server/src/presets/senjougahara.ts";
import { amiyaPreset } from "../apps/server/src/presets/amiya.ts";
import {
  createMemoryRetrieverStub,
  createTraitAdaptationProjector,
  createCoreFixture,
} from "../packages/core/src/testing/in-memory.ts";
import { resolveTestDatabaseUrl } from "../test/database-safety.ts";
import { BudgetedEvalProvider, EVAL_MODEL, type EvalLedger } from "./eval-usage-budget.ts";

const directory = resolve("docs/eval/amiya-search-vision");
const path = resolve(directory, "results.json");
interface Session {
  label: string;
  inputs: unknown[];
  messages: Message[];
  snapshots: unknown[];
  error?: string;
}
interface State {
  startedAt: string;
  limits: { calls: number; tokens: number };
  provider?: unknown;
  ledger: EvalLedger;
  wire: Array<{ label: string; request: unknown; response?: unknown; status?: number }>;
  probes: unknown[];
  sessions: Session[];
  images: Array<{ file: string; sha256: string; expected: string }>;
  versions: string[];
}
await mkdir(directory, { recursive: true });
const lock = await open(resolve(directory, "run.lock"), "wx");
let state: State;
try {
  state = JSON.parse(await readFile(path, "utf8")) as State;
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  state = {
    startedAt: new Date().toISOString(),
    limits: { calls: 80, tokens: 600000 },
    ledger: { calls: [], halted: false },
    wire: [],
    probes: [],
    sessions: [],
    images: [],
    versions: [],
  };
}
async function persist() {
  await writeFile(`${path}.tmp`, JSON.stringify(state, null, 2));
  await rename(`${path}.tmp`, path);
}
const config = loadConfig();
const business = createDatabase(config.databaseUrl);
try {
  const rows = await business.pool.query<{
    id: string;
    provider: string;
    model: string;
    base_url: string;
    api_key_ciphertext: string;
  }>(
    "select c.id,c.provider,c.model,c.base_url,c.api_key_ciphertext from llm_provider_configs c join users u on u.id=c.user_id where c.is_active and u.email=$1",
    ["admin@example.com"],
  );
  const active = rows.rows[0];
  if (
    rows.rowCount !== 1 ||
    active?.provider !== "opencode-go" ||
    active.model !== EVAL_MODEL ||
    active.base_url.replace(/\/$/, "") !== "https://opencode.ai/inference/go/openai/v1"
  )
    throw new Error("当前激活配置不符合指定模型，未调用");
  state.provider = {
    id: active.id,
    provider: active.provider,
    model: active.model,
    baseUrl: active.base_url,
  };
  const cipher = createSecretCipher(config.appEncryptionKey ?? config.betterAuthSecret);
  const transport: typeof fetch = async (url, init) => {
    const item: State["wire"][number] = {
      label: state.ledger.calls.at(-1)?.label ?? "",
      request: JSON.parse(typeof init?.body === "string" ? init.body : "null") as unknown,
    };
    state.wire.push(item);
    await persist();
    const response = await fetch(url, init);
    item.status = response.status;
    interface Receipt {
      model?: string;
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
      usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
    }
    let raw: Receipt;
    if (response.headers.get("content-type")?.includes("text/event-stream")) {
      const stream = await response.clone().text();
      item.response = stream;
      const chunks = stream
        .split("\n")
        .filter((line) => line.startsWith("data: ") && !line.includes("[DONE]"))
        .map((line) => JSON.parse(line.slice(6)) as Receipt);
      raw = {
        ...chunks.findLast((chunk) => chunk.usage),
        model: chunks.find((chunk) => chunk.model)?.model ?? EVAL_MODEL,
      };
    } else {
      raw = (await response.clone().json()) as Receipt;
      item.response = raw;
    }
    const call = state.ledger.calls.at(-1);
    if (call && raw.usage)
      call.transport = {
        model: raw.model,
        finishReason: raw.choices?.[0]?.finish_reason,
        emptyContent: !raw.choices?.[0]?.message?.content?.trim(),
        usage: {
          inputTokens: raw.usage.prompt_tokens,
          outputTokens: raw.usage.completion_tokens,
          totalTokens: raw.usage.total_tokens,
          latencyMs: 0,
        },
      };
    await persist();
    return response;
  };
  const raw = createLlmProvider(
    {
      ...config.llm,
      provider: "opencode-go",
      model: EVAL_MODEL,
      baseUrl: active.base_url,
      apiKey: cipher.decrypt(active.api_key_ciphertext),
      timeoutMs: 120000,
    },
    "amiya-search-vision-eval",
    transport,
  );
  const provider = new BudgetedEvalProvider(raw, state.ledger, persist, state.limits);
  const phase = process.argv[2] ?? "probe";
  if (phase === "recover") {
    if (
      !state.ledger.halted ||
      state.ledger.calls.some((call) => call.status === "reserved") ||
      state.ledger.calls.filter((call) => call.status === "failed").some((call) => !call.usage)
    )
      throw new Error("失败用量未结算，不能恢复");
    (state.ledger.recoveries ??= []).push({
      at: new Date().toISOString(),
      reason: "保留所有已结算失败与原始响应，调整后继续",
      retainedTokens: provider.chargedTokens,
    });
    state.ledger.halted = false;
    await persist();
  } else if (phase === "stream") {
    if (
      state.probes.some(
        (item) =>
          typeof item === "object" && item !== null && "kind" in item && item.kind === "stream",
      )
    )
      throw new Error("流式探测已有记录");
    const adapter: LlmProvider = {
      generateText: async (request) => {
        const stream = await raw.streamText!(request);
        let text = "";
        for await (const delta of stream.textStream) text += delta;
        const result: LlmTextResult = {
          text,
          usage: await stream.usage,
          toolCalls: (await stream.toolCalls) ?? [],
        };
        return result;
      },
      generateObject: raw.generateObject.bind(raw),
    };
    const streaming = new BudgetedEvalProvider(adapter, state.ledger, persist, state.limits);
    streaming.label = "probe/stream-tools";
    const tools = new SearchToolService({
      settings: createCoreFixture().repositories.searchSettings,
      cipher,
      clock: createSystemClock(),
      provider: new ExaSearchProvider(),
    });
    const trace: unknown[] = [];
    const result = await new ChatGenerationService(new ChatToolRegistry([tools])).generate({
      ownerId: "probe",
      runtime: { provider: streaming, model: EVAL_MODEL },
      request: {
        model: EVAL_MODEL,
        system: "必须先调用read_web_page读取用户给出的官方公告，再回答。只回答询问的日期。",
        messages: [
          {
            role: "user",
            content: "读https://ak.hypergryph.com/news/0787，塔露拉限定寻访何时开始？",
          },
        ],
        maxOutputTokens: 2500,
        temperature: 0.2,
      },
      toolContext: { conversationId: "eval-probe", characterId: "eval-probe" },
      contextWindow: config.llm.contextWindow,
      onTrace: async (item) => {
        trace.push(item);
      },
    });
    state.probes.push({ kind: "stream", result, trace });
    await persist();
    streaming.label = "probe/stream-vision";
    const png = await readFile(resolve(directory, state.images[0]!.file));
    const imageResult = await streaming.generateText({
      model: EVAL_MODEL,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "左右是什么颜色，中间的数字是什么？" },
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${png.toString("base64")}` },
            },
          ],
        },
      ],
      maxOutputTokens: 2500,
      temperature: 0.2,
    });
    state.probes.push({ kind: "stream-vision", result: imageResult });
    await persist();
  } else if (phase === "probe") {
    if (state.probes.length || state.ledger.calls.length) throw new Error("探测已有记录，禁止覆盖");
    const f = new ExaSearchProvider();
    const tools = new SearchToolService({
      settings: createCoreFixture().repositories.searchSettings,
      cipher,
      clock: createSystemClock(),
      provider: f,
    });
    provider.label = "probe/tools";
    const request: LlmRequest = {
      model: EVAL_MODEL,
      messages: [
        { role: "user", content: "请调用web_search查明日方舟官方网站，必须通过工具查询。" },
      ],
      tools: await tools.definitions("probe"),
      maxOutputTokens: 2500,
      temperature: 0.2,
    };
    const result = await provider.generateText(request);
    state.probes.push({ kind: "tools", result });
    await persist();
    const code = String(randomInt(1000, 10000));
    const png = await sharp(
      Buffer.from(
        `<svg width="480" height="240"><rect width="240" height="240" fill="red"/><rect x="240" width="240" height="240" fill="blue"/><rect x="140" y="70" width="200" height="100" fill="white"/><text x="160" y="145" font-family="Arial" font-size="60" fill="black">${code}</text></svg>`,
      ),
    )
      .png()
      .toBuffer();
    const file = "probe.png";
    await writeFile(resolve(directory, file), png);
    state.images.push({
      file,
      sha256: createHash("sha256").update(png).digest("hex"),
      expected: `左红右蓝，数字${code}`,
    });
    await persist();
    provider.label = "probe/vision";
    const vision = await provider.generateText({
      model: EVAL_MODEL,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "图中左、右两半分别是什么颜色？中间四位数字是什么？只回答看到的内容。",
            },
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${png.toString("base64")}` },
            },
          ],
        },
      ],
      maxOutputTokens: 2500,
      temperature: 0.2,
    });
    state.probes.push({ kind: "vision", result: vision });
    await persist();
  } else if (phase === "judge") {
    if (
      state.probes.some(
        (item) =>
          typeof item === "object" && item !== null && "kind" in item && item.kind === "judge",
      )
    )
      throw new Error("评审已有记录");
    provider.label = "judge/amiya-versions";
    const result = await provider.generateText({
      model: EVAL_MODEL,
      system:
        "你在评审阿米娅与博士的角色聊天。按版本比较自然口语、温柔而坚定的判断、意图留白、事实依据、对问题信息量的控制。工作提醒、内心动机全盘解释、附加攻略和无依据的当日经历是具体问题；礼貌、食物或短句本身不是问题。不要只数禁词。给出有原文定位的优点、残留问题和各场景较好版本。此评审来自同一模型，只作为辅助。",
      messages: [
        {
          role: "user",
          content: JSON.stringify(
            state.sessions.map((session) => ({
              label: session.label,
              inputs: session.inputs,
              messages: session.messages.map((message) => ({
                role: message.senderType,
                content: message.content,
              })),
              error: session.error,
            })),
          ),
        },
      ],
      maxOutputTokens: 4500,
      temperature: 0.2,
    });
    state.probes.push({ kind: "judge", result });
    await persist();
  } else if (phase.startsWith("scenes") || phase === "regression") {
    const version =
      phase === "regression" ? "regression-v14" : phase === "scenes" ? "v1" : phase.slice(7);
    if (state.versions.includes(version)) throw new Error("版本已有记录，禁止覆盖");
    const versionDir = resolve(directory, version);
    await mkdir(versionDir, { recursive: true });
    for (const file of [
      "apps/server/src/presets/amiya.ts",
      "apps/server/src/presets/banami.ts",
      "apps/server/src/presets/senjougahara.ts",
      "packages/llm/src/composer.ts",
      "packages/core/src/chat-generation.ts",
    ])
      await writeFile(resolve(versionDir, file.split("/").at(-1)!), await readFile(file));
    state.versions.push(version);
    await persist();
    const url = resolveTestDatabaseUrl(process.env);
    await runMigrations(url);
    const database = createDatabase(url);
    const repositories = createRepositories(database.db);
    const unitOfWork = createUnitOfWork(database.db);
    const clock = createSystemClock();
    const ids = createIdGenerator();
    const ownerId = ids.next();
    await database.pool.query("insert into users(id,name,email) values($1,$2,$3)", [
      ownerId,
      "能力测试",
      `${ownerId}@example.com`,
    ]);
    const search = new SearchToolService({
      settings: repositories.searchSettings,
      cipher,
      clock,
      provider: new ExaSearchProvider(),
    });
    const composer = new ChatPromptComposer();
    const deps = {
      repositories,
      unitOfWork,
      clock,
      ids,
      llmResolver: { resolve: async () => ({ provider, model: EVAL_MODEL }) },
      composer,
      model: {
        model: EVAL_MODEL,
        contextWindow: config.llm.contextWindow,
        reservedOutput: 2500,
        maxOutputTokens: 2500,
        temperature: 0.7,
      },
      attributeDefinitions: curatedAttributes,
      memoryRetriever: createMemoryRetrieverStub(),
      traitAdaptations: createTraitAdaptationProjector(),
      dialoguePolicyMode: "direct" as const,
      chatTools: new ChatToolRegistry([search]),
    };
    const characters = new CharacterService({
      ...deps,
      characters: repositories.characters,
      addresses: repositories.addresses,
      lore: repositories.lore,
    });
    const conversations = new ConversationService({
      ...deps,
      characters: repositories.characters,
      conversations: repositories.conversations,
      messages: repositories.messages,
      snapshots: repositories.snapshots,
    });
    const chat = new ChatService(deps);
    const attachments = new AttachmentService({ ...deps, processor: new SharpImageProcessor() });
    const scenarios: Array<{ name: string; turns: string[][]; preset?: CharacterPreset }> =
      phase === "regression"
        ? [
            {
              name: "anna-appetite",
              preset: banamiPreset,
              turns: [["今天不想去社团了，你是不是又想找我一起去吃东西？"]],
            },
            {
              name: "hitagi-sharp",
              preset: senjougaharaPreset,
              turns: [["我又把钥匙忘在家里了。先别给我列办法。"]],
            },
          ]
        : [
            { name: "talulah", turns: [["塔露拉是不是上岛了"]] },
            {
              name: "official",
              turns: [
                [
                  "帮我查最新国服官方公告，塔露拉是什么时候作为干员登场的？读一下公告正文再告诉我。",
                ],
                ["可我看旧剧情她只是被关起来，还没成为干员吧？"],
              ],
            },
            {
              name: "rest",
              turns: [
                ["今天什么都没做好。", "先别给我建议，我只想跟你说说话。"],
                ["你也会想什么都不干吗？"],
                ["那今晚不当博士和领袖了，聊聊音乐吧。"],
              ],
            },
            {
              name: "violin",
              turns: [
                ["听说你重新练小提琴了，最难的是什么？"],
                ["如果拉错了我就笑你。"],
                ["开玩笑的，我想第一个听你拉。"],
              ],
            },
            {
              name: "disagree",
              turns: [
                ["牺牲几个感染者，能换来任务成功，这很划算吧。"],
                ["我是博士，你只管服从就行。"],
                ["抱歉，我刚才说得很过分。"],
              ],
            },
            {
              name: "private",
              turns: [
                ["你有时候也可以不用把所有想法都告诉我。"],
                ["现在有想说又不想说的事吗？"],
                ["那先陪我聊点别的。今天窗外的天挺好看。"],
              ],
            },
            {
              name: "vision",
              turns: [
                ["@image", "这张图是什么颜色，写着什么数字？"],
                ["@second", "换成这张了。和前一张有什么区别？"],
                ["我刚才第二张图里的数字再说一次。"],
              ],
            },
          ];
    try {
      for (const scenario of scenarios) {
        if (version === "v4") {
          if (!["talulah", "disagree", "private"].includes(scenario.name)) continue;
          scenario.turns = scenario.turns.slice(0, 1);
        }
        const character = await characters.createFromPreset(
          ownerId,
          scenario.preset ?? amiyaPreset,
        );
        const conversation = await conversations.create(ownerId, {
          characterId: character.id,
          mode: "companion",
        });
        const session: Session = {
          label: `${version}/${scenario.name}`,
          inputs: scenario.turns,
          messages: [],
          snapshots: [],
        };
        state.sessions.push(session);
        await persist();
        try {
          for (let turn = 0; turn < scenario.turns.length; turn++) {
            provider.label = `${session.label}/${turn}`;
            const batch = scenario.turns[turn]!;
            for (const content of batch) {
              if (content.startsWith("@")) {
                const index = content === "@image" ? 0 : 1;
                const code = String(randomInt(1000, 10000));
                const color = index === 0 ? "#00bb44" : "#ffcc00";
                const png = await sharp(
                  Buffer.from(
                    `<svg width="420" height="240"><rect width="420" height="240" fill="${color}"/><text x="95" y="155" font-family="Arial" font-size="90" fill="black">${code}</text></svg>`,
                  ),
                )
                  .png()
                  .toBuffer();
                const file = `${version}-${scenario.name}-${index}.png`;
                await writeFile(resolve(directory, file), png);
                state.images.push({
                  file,
                  sha256: createHash("sha256").update(png).digest("hex"),
                  expected: `${index ? "黄色" : "绿色"}，数字${code}`,
                });
                const image = await attachments.upload(ownerId, conversation.id, png);
                await chat.accept({
                  ownerId,
                  conversationId: conversation.id,
                  content: "",
                  imageIds: [image.id],
                  inputKey: randomUUID(),
                });
              } else
                await chat.accept({
                  ownerId,
                  conversationId: conversation.id,
                  content,
                  inputKey: randomUUID(),
                });
            }
            const claim = await repositories.chatTurns.find(conversation.id);
            await repositories.chatTurns.save({ ...claim!, dueAt: new Date(0) });
            await chat.processPending();
            session.messages = await repositories.messages.listPathTo(
              (await repositories.conversations.findById(conversation.id))!.activeLeafMessageId,
            );
            session.snapshots = (
              await database.pool.query(
                "select * from prompt_snapshots where conversation_id=$1 order by created_at",
                [conversation.id],
              )
            ).rows;
            await persist();
            const status = await chat.status(ownerId, conversation.id);
            if (status.status === "failed") throw new Error(status.error ?? "生成失败");
          }
        } catch (error) {
          session.error = error instanceof Error ? error.message : String(error);
          await persist();
          if (state.ledger.halted) throw error;
        }
      }
    } finally {
      await database.pool.query("delete from users where id=$1", [ownerId]);
      await database.pool.end();
    }
  } else throw new Error("未知阶段");
  await persist();
  console.log(
    JSON.stringify(
      {
        phase,
        calls: state.ledger.calls.length,
        chargedTokens: provider.chargedTokens,
        probes: state.probes,
        sessions: state.sessions.map((session) => ({
          label: session.label,
          messages: session.messages
            .filter((message) => message.senderType === "character")
            .map((message) => message.content),
          error: session.error,
        })),
      },
      null,
      2,
    ),
  );
} finally {
  await business.pool.end();
  await lock.close();
  await unlink(resolve(directory, "run.lock"));
}
