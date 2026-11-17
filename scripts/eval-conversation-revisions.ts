import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { curatedAttributes } from "@secho/attributes";
import { loadConfig } from "@secho/config";
import {
  CharacterService,
  ChatService,
  ConversationService,
  PersonaEvolutionService,
  createIdGenerator,
  type CharacterPreset,
  type PromptComposer,
  type PromptComposeInput,
  type CompiledPrompt,
} from "@secho/core";
import { createDatabase, createRepositories, createUnitOfWork, runMigrations } from "@secho/db";
import { ChatPromptComposer } from "@secho/llm";
import { createMemoryRetriever } from "../packages/memory/src/index.ts";
import { characterPresets } from "../apps/server/src/presets/index.ts";
import { createFixedClock } from "../packages/core/src/testing/in-memory.ts";
import { resolveTestDatabaseUrl } from "../test/database-safety.ts";
import { EVAL_MODEL, type BudgetedEvalProvider } from "./eval-usage-budget.ts";
import type { EvalState, Session } from "./eval-chat-naturalness.ts";

export const REVISION_BATCHES = [
  ["我又把钥匙忘在家里了。", "现在还没进去，先别给我列一堆办法。"],
  [
    "你刚才那句也太过分了。",
    "开玩笑的，我自己也觉得蠢。其实今天想和你多待一会儿，放学后一起吃点东西？",
  ],
  ["我还在公交上，信号不太好。", "晚点再说吧，先不用回我。"],
] as const;

export async function evaluateConversationRevision(
  stage: "turns-before" | "turns-after" | "turns-refined" | "turns-resume",
  state: EvalState,
  provider: BudgetedEvalProvider,
  persist: () => Promise<void>,
): Promise<void> {
  if (state.sessions.some((session) => session.stage === stage))
    throw new Error("阶段已有输出，不能覆盖或重复调用");
  const config = loadConfig();
  let presets = characterPresets;
  let composer: PromptComposer = new ChatPromptComposer();
  let definitions = curatedAttributes;
  let composerSource = await readFile(
    new URL("../packages/llm/src/composer.ts", import.meta.url),
    "utf8",
  );
  if (stage === "turns-before") {
    const directory = resolve("docs/eval/character-dialogue/revisions/turns-before");
    const hitagi = (await import(pathToFileURL(resolve(directory, "senjougahara.ts")).href)) as {
      senjougaharaPreset: CharacterPreset;
    };
    const anna = (await import(pathToFileURL(resolve(directory, "banami.ts")).href)) as {
      banamiPreset: CharacterPreset;
    };
    const old = (await import(pathToFileURL(resolve(directory, "composer.ts")).href)) as {
      ChatPromptComposer: new () => PromptComposer;
    };
    const general = (await import(pathToFileURL(resolve(directory, "general.ts")).href)) as {
      generalAttributes: typeof curatedAttributes;
    };
    const ids = new Set(general.generalAttributes.map((item) => item.id));
    definitions = [
      ...curatedAttributes.filter((item) => !ids.has(item.id)),
      ...general.generalAttributes,
    ];
    presets = [anna.banamiPreset, hitagi.senjougaharaPreset];
    composer = new old.ChatPromptComposer();
    composerSource = await readFile(resolve(directory, "composer.ts"), "utf8");
  }
  state.snapshots[stage] = { presets, composer: composerSource, attributes: definitions };
  await persist();
  const databaseUrl = resolveTestDatabaseUrl(process.env);
  await runMigrations(databaseUrl);
  const database = createDatabase(databaseUrl);
  const repositories = createRepositories(database.db);
  const clock = createFixedClock(new Date());
  const ids = createIdGenerator();
  const ownerId = ids.next();
  const characters = new CharacterService({
    characters: repositories.characters,
    lore: repositories.lore,
    addresses: repositories.addresses,
    ids,
    clock,
  });
  const conversations = new ConversationService({
    characters: repositories.characters,
    conversations: repositories.conversations,
    messages: repositories.messages,
    snapshots: repositories.snapshots,
    ids,
    clock,
  });
  let lastPrompt: { input: PromptComposeInput; compiled: CompiledPrompt } | undefined;
  const capturingComposer: PromptComposer = {
    compose(input) {
      const compiled = composer.compose(input);
      lastPrompt = { input, compiled };
      return compiled;
    },
  };
  const chat = new ChatService({
    dialoguePolicyMode: "direct",
    chatTools: {
      definitions: async () => [],
      execute: async () => ({ text: "disabled", sources: [], isError: true }),
    },
    repositories,
    unitOfWork: createUnitOfWork(database.db),
    clock,
    ids,
    composer: capturingComposer,
    attributeDefinitions: definitions,
    llmResolver: { resolve: async () => ({ provider, model: EVAL_MODEL }) },
    model: {
      model: EVAL_MODEL,
      contextWindow: config.llm.contextWindow,
      reservedOutput: config.llm.reservedOutput,
      temperature: config.llm.temperature,
      maxOutputTokens: 600,
    },
    memoryRetriever: createMemoryRetriever({ repository: repositories.memory, clock }),
    traitAdaptations: new PersonaEvolutionService({
      characters: repositories.characters,
      traits: repositories.traits,
      attributeDefinitions: definitions,
      clock,
    }),
  });
  try {
    await database.pool.query("insert into users(id,name,email) values ($1,'角色回合评测',$2)", [
      ownerId,
      `${ownerId}@example.com`,
    ]);
    for (const preset of presets) {
      const character = await characters.createFromPreset(ownerId, preset);
      const conversation = await conversations.create(ownerId, {
        characterId: character.id,
        mode: "companion",
      });
      const session: Session = {
        stage,
        character: preset.id,
        scenario: "turn-batches",
        channel: "telegram",
        turns: [],
      };
      state.sessions.push(session);
      const sourceIds = new Map<string, string>();
      const batches: readonly (readonly string[])[] =
        stage === "turns-resume"
          ? [...REVISION_BATCHES, ["到家了。刚才路上看到一只猫，一直跟着我走。"]]
          : REVISION_BATCHES;
      for (const [index, batch] of batches.entries()) {
        const inputBatch = [];
        for (const [part, content] of batch.entries()) {
          const message = await chat.accept({
            ownerId,
            conversationId: conversation.id,
            content,
            inputKey: `${stage}/${index}/${part}`,
            channel: "telegram",
            telegramChatId: "-99111601",
          });
          inputBatch.push({ id: message.id, content });
          clock.advance(350);
        }
        if ((stage === "turns-refined" && index < 2) || (stage === "turns-resume" && index < 3)) {
          const originStage = stage === "turns-refined" ? "turns-after" : "turns-refined";
          const source = state.sessions.find(
            (item) =>
              item.stage === originStage &&
              item.character === preset.id &&
              item.scenario === "turn-batches",
          )?.turns[index];
          if (!source) throw new Error("缺少可复用的已记录上下文");
          for (const [part, message] of (source.inputBatch ?? []).entries())
            if (inputBatch[part]) sourceIds.set(message.id, inputBatch[part].id);
          const roleState = source.stateAfter
            ? {
                intentions: source.stateAfter.intentions.map((item) => ({
                  ...item,
                  sourceMessageId: sourceIds.get(item.sourceMessageId) ?? item.sourceMessageId,
                })),
                topics: source.stateAfter.topics.map((item) => ({
                  ...item,
                  sourceMessageId: sourceIds.get(item.sourceMessageId) ?? item.sourceMessageId,
                })),
              }
            : null;
          const active = await repositories.conversations.findById(conversation.id);
          if (source.silent) {
            if (roleState)
              await repositories.messages.setRoleState(active!.activeLeafMessageId!, roleState);
            const turn = await repositories.chatTurns.find(conversation.id);
            await repositories.chatTurns.save({ ...turn!, status: "idle", leaseUntil: null });
          } else {
            const id = ids.next();
            await repositories.messages.insert({
              id,
              conversationId: conversation.id,
              parentId: active!.activeLeafMessageId,
              senderType: "character",
              senderId: character.id,
              content: source.publicText!,
              roleState,
              promptSnapshotId: null,
              createdAt: clock.now(),
            });
            await repositories.conversations.setActiveLeaf(conversation.id, id);
          }
          session.turns.push({
            ...source,
            seedOnly: true,
            originStage,
            inputBatch,
            stateAfter: roleState,
          });
          await persist();
          continue;
        }
        if (
          state.ledger.calls.filter((call) => call.label.startsWith(stage + "/")).length >=
          (stage === "turns-refined" || stage === "turns-resume" ? 2 : 6)
        )
          throw new Error("该阶段生成次数已达上限");
        provider.label = `${stage}/${preset.id}/${index + 1}`;
        const count = state.ledger.calls.length;
        clock.advance(1500);
        await chat.processPending();
        const call = state.ledger.calls.at(-1);
        if (!call || state.ledger.calls.length !== count + 1 || !call.usage || !lastPrompt)
          throw new Error("真实回合生成或用量记录不完整");
        const turn = await chat.status(ownerId, conversation.id);
        const path = await repositories.messages.listPathTo(
          (await repositories.conversations.findById(conversation.id))?.activeLeafMessageId ?? null,
        );
        const reply = path.at(-1)?.senderType === "character" ? path.at(-1)! : null;
        const { compiled, input } = lastPrompt;
        (state.prompts ??= {})[compiled.plan.hash] = compiled.system;
        session.turns.push({
          user: batch.join("\n"),
          inputBatch,
          raw: call.text ?? "",
          display: reply?.content ?? "",
          publicText: reply?.content ?? "",
          silent: reply === null,
          stateBefore: input.roleState ?? null,
          stateAfter: path.at(-1)?.roleState ?? null,
          usage: call.usage,
          promptHash: compiled.plan.hash,
          includedSections: compiled.plan.sections
            .filter((section) => section.included)
            .map((section) => section.id),
          delivery: reply
            ? (
                await database.pool.query<{ text: string; next_attempt_at: Date }>(
                  "select text, next_attempt_at from telegram_outbound_messages where conversation_id=$1 and kind='text' order by created_at",
                  [conversation.id],
                )
              ).rows.map((row) => ({
                text: row.text,
                delayMs: 0,
                typingAfterMs: 0,
                sendAfterMs: row.next_attempt_at.getTime() - clock.now().getTime(),
              }))
            : [],
        });
        await persist();
        console.log(
          `${provider.label}: ${JSON.stringify({ status: turn.status, publicText: reply?.content ?? "", raw: call.text })}`,
        );
        await database.pool.query(
          "delete from telegram_outbound_messages where conversation_id=$1",
          [conversation.id],
        );
        if (turn.status === "failed")
          throw new Error(`模型回合失败，原始输出已保留：${turn.error}`);
        clock.advance(1000);
      }
    }
  } finally {
    await database.pool.query("delete from users where id=$1", [ownerId]);
    await database.pool.end();
  }
}
