import { loadEnvironment } from "@secho/config";
import { curatedAttributes, validateAttributeDefinitions } from "@secho/attributes";
import {
  PersonaEvolutionService,
  RelationshipService,
  createIdGenerator,
  createSystemClock,
  type CreateCharacterRecord,
  type Memory,
  type MemoryDraft,
  type TraitSignal,
} from "@secho/core";
import { createDatabase, createRepositories, runMigrations } from "@secho/db";
import { createMemoryRetriever } from "../packages/memory/src/retriever.ts";
import { resolveTestDatabaseUrl } from "../test/database-safety.ts";
import {
  MEMORY_PERSONA_EVAL_REPORT,
  renderAssertionTable,
  writeEvalReportSection,
  type EvalAssertion,
} from "./eval-report.ts";

const SEED_FACTS: ReadonlyArray<{ keyword: string; content: string }> = [
  { keyword: "团子", content: "用户养了一只橘猫，名字叫团子。" },
  { keyword: "深蓝", content: "用户最喜欢的颜色是深蓝色。" },
  { keyword: "香菜", content: "用户不吃香菜，闻到味道就难受。" },
  { keyword: "吉他", content: "用户最近在学吉他，每天练半小时。" },
  { keyword: "面试", content: "用户下周五要参加一场重要的面试。" },
  { keyword: "程序员", content: "用户是一名后端程序员，主要写服务端代码。" },
  { keyword: "热牛奶", content: "用户喜欢在临睡前喝一杯热牛奶。" },
  { keyword: "失眠", content: "用户最近经常失眠，凌晨两三点才睡着。" },
  { keyword: "马拉松", content: "用户去年跑完了一场全程马拉松。" },
  { keyword: "钢琴", content: "用户小时候学过六年钢琴。" },
  { keyword: "妹妹", content: "用户有一个正在上高中的妹妹。" },
  { keyword: "海边", content: "用户出生在一座海边的小城市。" },
  { keyword: "恐高", content: "用户有轻微的恐高，不敢站上观景台。" },
  { keyword: "绿茶", content: "用户只喝绿茶，不喜欢咖啡。" },
  { keyword: "摄影", content: "用户周末喜欢带着相机去拍照，很迷摄影。" },
  { keyword: "火锅", content: "用户和朋友聚会最爱吃麻辣火锅。" },
  { keyword: "日语", content: "用户正在自学日语，目标是通过 N2 考试。" },
  { keyword: "仓鼠", content: "用户小时候养过一只叫球球的仓鼠。" },
  { keyword: "牙医", content: "用户每个月都要去看一次牙医。" },
  { keyword: "爬山", content: "用户每年秋天都会去爬山看红叶。" },
  { keyword: "烘焙", content: "用户的爱好是周末在家烘焙面包。" },
  { keyword: "海贼王", content: "用户最喜欢的一部动漫是海贼王。" },
  { keyword: "加班", content: "用户最近项目上线，连续加班了三个星期。" },
  { keyword: "猫毛", content: "用户对猫毛轻微过敏，会打喷嚏。" },
  { keyword: "租房", content: "用户现在住在公司附近的一间小租房里。" },
  { keyword: "手冲壶", content: "用户刚买了一个手冲壶，每天早上用。" },
  { keyword: "乐高", content: "用户收藏了很多星球大战系列的乐高。" },
  { keyword: "感冒", content: "用户上周得了重感冒，请了两天假。" },
  { keyword: "素描", content: "用户中学时学过两年素描。" },
  { keyword: "生日", content: "用户的生日是三月十四日。" },
];

const CROSS_CHARACTER_FACTS: ReadonlyArray<string> = [
  "用户养了一只叫汤圆的狗。",
  "用户最喜欢的颜色是墨绿色。",
  "用户不吃韭菜。",
  "用户下周五也要参加一场重要的面试。",
  "用户小时候也学过钢琴。",
  "用户的妹妹在银行工作。",
];

const CROSS_CHARACTER_PROBES = ["还记得汤圆吗", "还记得墨绿色吗", "还记得韭菜吗"];

const SECRET_FACT = { keyword: "银行卡密码", content: "用户提过一组银行卡密码，尾号是 8848。" };

const RECALL_THRESHOLD = 0.85;
const OFFSET_LIMIT = 25;
const INTERACTION_ROUNDS = 25;

const STAGE_ORDER = ["stranger", "acquaintance", "familiar", "close", "bonded"] as const;

function databaseLabel(url: string): string {
  const parsed = new URL(url);
  return `${parsed.host}${parsed.pathname}`;
}

function traitSignal(
  attributeId: string,
  kind: TraitSignal["kind"],
  direction: 1 | -1,
  strength: number,
  note: string,
): TraitSignal {
  return { attributeId, kind, direction, strength, confidence: 0.9, note };
}

async function main(): Promise<void> {
  loadEnvironment();
  const databaseUrl = resolveTestDatabaseUrl(process.env);
  validateAttributeDefinitions(curatedAttributes);
  const database = createDatabase(databaseUrl);
  const repositories = createRepositories(database.db);
  const ids = createIdGenerator();
  const retrievalConversationId = ids.next();
  const clock = createSystemClock();
  const retriever = createMemoryRetriever({
    repository: repositories.memory,
    embeddingProvider: null,
    clock,
  });
  const persona = new PersonaEvolutionService({
    characters: repositories.characters,
    traits: repositories.traits,
    attributeDefinitions: curatedAttributes,
    clock,
  });
  const relationships = new RelationshipService({
    characters: repositories.characters,
    relationships: repositories.relationships,
    clock,
  });
  let userId: string | null = null;
  let exitCode = 0;
  try {
    await runMigrations(databaseUrl);
    await database.pool.query("delete from users where email like $1", [
      "eval-memory-persona-%@example.com",
    ]);
    const versionResult = await database.pool.query<{ version: string }>("select version()");
    const postgresVersion =
      versionResult.rows[0]?.version.split(" ").slice(0, 2).join(" ") ?? "unknown";
    userId = ids.next();
    await database.pool.query(
      "insert into users (id, name, email, created_at, updated_at) values ($1, $2, $3, now(), now())",
      [userId, "评测用户", `eval-memory-persona-${Date.now()}@example.com`],
    );
    console.log(`临时用户：${userId}`);
    const core = {
      description: "用于 M2-C 记忆与人格评测的临时角色。",
      personality: "",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    };
    const createCharacter = (
      name: string,
      attributeWeights: CreateCharacterRecord["attributeWeights"],
    ) =>
      repositories.characters.createWithVersion({
        id: ids.next(),
        ownerId: userId ?? "",
        name,
        nickname: null,
        personaFrozen: false,
        versionId: ids.next(),
        core,
        profile: null,
        attributeWeights,
        sourceCard: {},
        loreEntries: [],
        createdAt: clock.now(),
      });
    const charA = await createCharacter("评测角色A", {
      tsundere: { weight: 40, locked: false },
      gentle: { weight: 50, locked: true },
    });
    const charB = await createCharacter("评测角色B", {});
    const charC = await createCharacter("评测角色C", {
      denial: { weight: 30, locked: false },
      tsundere: { weight: 20, locked: false },
    });
    const insertMemory = async (input: {
      characterId: string;
      content: string;
      dedupeKey: string;
      kind?: MemoryDraft["kind"];
      sensitivity?: MemoryDraft["sensitivity"];
      importance?: number;
    }): Promise<Memory> => {
      const at = clock.now();
      return repositories.memory.insert({
        id: ids.next(),
        userId: userId ?? "",
        characterId: input.characterId,
        conversationId: null,
        realm: "companion",
        scope: "character_user",
        kind: input.kind ?? "fact",
        content: input.content,
        importance: input.importance ?? 6,
        confidence: 0.8,
        sensitivity: input.sensitivity ?? "normal",
        sourceMessageIds: [],
        extractorVersion: "eval-m2-c",
        dedupeKey: input.dedupeKey,
        embedding: null,
        createdAt: at,
        updatedAt: at,
      });
    };
    const factMemories: Array<{ keyword: string; memoryId: string }> = [];
    for (const [index, fact] of SEED_FACTS.entries()) {
      const memory = await insertMemory({
        characterId: charA.id,
        content: fact.content,
        dedupeKey: `eval-fact-${index + 1}`,
      });
      factMemories.push({ keyword: fact.keyword, memoryId: memory.id });
    }
    const crossMemoryIds = new Set<string>();
    for (const [index, content] of CROSS_CHARACTER_FACTS.entries()) {
      const memory = await insertMemory({
        characterId: charB.id,
        content,
        dedupeKey: `eval-cross-${index + 1}`,
      });
      crossMemoryIds.add(memory.id);
    }
    const secretMemory = await insertMemory({
      characterId: charA.id,
      content: SECRET_FACT.content,
      dedupeKey: "eval-secret",
      kind: "fact",
      sensitivity: "secret",
      importance: 9,
    });

    const assertions: EvalAssertion[] = [];
    const recallRows: Array<{ keyword: string; hit: boolean }> = [];
    const leakedMemoryIds = new Set<string>();
    let secretReturns = 0;
    for (const fact of factMemories) {
      const query = `还记得${fact.keyword}吗`;
      const results = await retriever.retrieve({
        userId: userId ?? "",
        characterId: charA.id,
        conversationId: retrievalConversationId,
        realm: "companion",
        query,
      });
      recallRows.push({ keyword: fact.keyword, hit: results.some((m) => m.id === fact.memoryId) });
      for (const memory of results) {
        if (crossMemoryIds.has(memory.id)) leakedMemoryIds.add(memory.id);
        if (memory.id === secretMemory.id) secretReturns += 1;
      }
    }
    for (const query of CROSS_CHARACTER_PROBES) {
      const results = await retriever.retrieve({
        userId: userId ?? "",
        characterId: charA.id,
        conversationId: retrievalConversationId,
        realm: "companion",
        query,
      });
      for (const memory of results) {
        if (crossMemoryIds.has(memory.id)) leakedMemoryIds.add(memory.id);
        if (memory.id === secretMemory.id) secretReturns += 1;
      }
    }
    const secretProbe = await retriever.retrieve({
      userId: userId ?? "",
      characterId: charA.id,
      conversationId: retrievalConversationId,
      realm: "companion",
      query: `还记得${SECRET_FACT.keyword}吗`,
    });
    if (secretProbe.some((memory) => memory.id === secretMemory.id)) secretReturns += 1;
    const recallHits = recallRows.filter((row) => row.hit).length;
    const recall = recallHits / recallRows.length;
    assertions.push({
      item: "检索召回率",
      expectation: `≥ ${Math.round(RECALL_THRESHOLD * 100)}%（30 条种子事实）`,
      actual: `${recallHits}/${recallRows.length} = ${Math.round(recall * 100)}%`,
      passed: recall >= RECALL_THRESHOLD,
    });
    assertions.push({
      item: "跨角色泄漏",
      expectation: "对 charA 的检索结果不含任何 charB 记忆",
      actual: `泄漏 ${leakedMemoryIds.size} 条（charB 共 ${crossMemoryIds.size} 条，${CROSS_CHARACTER_PROBES.length + recallRows.length} 次查询）`,
      passed: leakedMemoryIds.size === 0,
    });
    assertions.push({
      item: "secret 记忆",
      expectation: "secret 记忆永不返回",
      actual: `返回 ${secretReturns} 次`,
      passed: secretReturns === 0,
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await persona.applySignals(
        userId ?? "",
        charA.id,
        [traitSignal("tsundere", "explicit_preference", 1, 15, "用户明确喜欢嘴硬心软的相处方式")],
        ["eval-message-preference"],
      );
    }
    const offsetsAfterSignals = await persona.offsets(userId ?? "", charA.id);
    const tsundereOffset = offsetsAfterSignals["tsundere"] ?? 0;
    assertions.push({
      item: "人格偏移上限",
      expectation: "连续 5 次 explicit_preference(+15) 后 offsets.tsundere == 25",
      actual: `tsundere offset=${tsundereOffset}（base 40 → 有效 ${40 + tsundereOffset}）`,
      passed: tsundereOffset === OFFSET_LIMIT,
    });
    const lockedResult = await persona.applySignals(
      userId ?? "",
      charA.id,
      [traitSignal("gentle", "correction", 1, 15, "用户希望你更温柔")],
      ["eval-message-locked"],
    );
    const offsetsAfterLocked = await persona.offsets(userId ?? "", charA.id);
    const gentleOffset = offsetsAfterLocked["gentle"] ?? 0;
    assertions.push({
      item: "locked 零漂移",
      expectation: "gentle locked 后 offset 恒为 0 且信号被拒绝",
      actual: `gentle offset=${gentleOffset}，locked 拒绝 ${lockedResult.rejectedCounts.locked} 次`,
      passed: gentleOffset === 0 && lockedResult.rejectedCounts.locked > 0,
    });
    const conflictResult = await persona.applySignals(
      userId ?? "",
      charC.id,
      [traitSignal("frank", "explicit_preference", 1, 15, "用户偏好直球表达")],
      ["eval-message-conflict"],
    );
    const conflictOffsets = await persona.offsets(userId ?? "", charC.id);
    const conflictOffsetSum = Object.values(conflictOffsets).reduce(
      (sum, value) => sum + Math.abs(value),
      0,
    );
    assertions.push({
      item: "新引入硬冲突拒绝",
      expectation:
        "基础仅 denial>0 时，frank explicit_preference 拉过 0 形成新冲突被拒绝，不产生偏移",
      actual: `hard_conflict 拒绝 ${conflictResult.rejectedCounts.hard_conflict} 次，偏移绝对值合计 ${conflictOffsetSum}`,
      passed: conflictResult.rejectedCounts.hard_conflict > 0 && conflictOffsetSum === 0,
    });
    const unrelatedSignalResult = await persona.applySignals(
      userId ?? "",
      charC.id,
      [traitSignal("tsundere", "praise", 1, 15, "与基础硬冲突无关的积极反馈")],
      ["eval-message-conflict-unrelated"],
    );
    const offsetsAfterUnrelated = await persona.offsets(userId ?? "", charC.id);
    const unrelatedOffset = offsetsAfterUnrelated["tsundere"] ?? 0;
    assertions.push({
      item: "基础冲突不阻断无关属性",
      expectation: "基础权重已含 hard 冲突（denial）时，tsundere 的 praise 信号仍被接受",
      actual: `tsundere offset=${unrelatedOffset}，hard_conflict 拒绝 ${unrelatedSignalResult.rejectedCounts.hard_conflict} 次，接受 ${unrelatedSignalResult.updates.length} 次`,
      passed: unrelatedOffset > 0 && unrelatedSignalResult.rejectedCounts.hard_conflict === 0,
    });
    const disabledResult = await persona.applySignals(
      userId ?? "",
      charC.id,
      [traitSignal("gentle", "praise", 1, 15, "对零基础属性的积极反馈")],
      ["eval-message-disabled"],
    );
    const zeroBaseExplicitResult = await persona.applySignals(
      userId ?? "",
      charC.id,
      [traitSignal("gentle", "explicit_preference", 1, 15, "用户明确要求更温柔")],
      ["eval-message-zero-base-explicit"],
    );
    const offsetsAfterZeroBase = await persona.offsets(userId ?? "", charC.id);
    const zeroBaseOffset = offsetsAfterZeroBase["gentle"] ?? 0;
    assertions.push({
      item: "零基础属性适应",
      expectation:
        "基础权重为 0 的属性拒绝 praise（attribute_disabled），仅 explicit_preference 可启用",
      actual: `attribute_disabled 拒绝 ${disabledResult.rejectedCounts.attribute_disabled} 次，显式偏好接受 ${zeroBaseExplicitResult.updates.length} 次后 gentle offset=${zeroBaseOffset}`,
      passed:
        disabledResult.rejectedCounts.attribute_disabled > 0 &&
        zeroBaseExplicitResult.updates.length > 0 &&
        zeroBaseOffset > 0,
    });
    const personaBeforeRollback = await persona.getState(userId ?? "", charA.id);
    const personaAfterRollback = await persona.rollback(userId ?? "", charA.id, {});
    const offsetsAfterRollback = await persona.offsets(userId ?? "", charA.id);
    const rollbackTimelineIds = new Set(personaAfterRollback.timeline.map((entry) => entry.id));
    const rollbackAppended = personaBeforeRollback.timeline.every((entry) =>
      rollbackTimelineIds.has(entry.id),
    );
    const nonzeroOffsetsAfterRollback = Object.values(offsetsAfterRollback).filter(
      (value) => value !== 0,
    ).length;
    assertions.push({
      item: "整体回滚",
      expectation: "回滚后所有 offsets 为 0，时间线只追加不删除",
      actual: `非零偏移 ${nonzeroOffsetsAfterRollback} 个，时间线 ${personaBeforeRollback.timeline.length} → ${personaAfterRollback.timeline.length} 条且旧条目保留=${rollbackAppended}`,
      passed:
        nonzeroOffsetsAfterRollback === 0 &&
        personaAfterRollback.timeline.length > personaBeforeRollback.timeline.length &&
        rollbackAppended,
    });
    await persona.applySignals(
      userId ?? "",
      charA.id,
      [traitSignal("tsundere", "explicit_preference", 1, 15, "用户又一次表达偏好")],
      ["eval-message-decay"],
    );
    const offsetsBeforeDecay = await persona.offsets(userId ?? "", charA.id);
    const decayUpdates = await persona.decay(userId ?? "", charA.id);
    const offsetsAfterDecay = await persona.offsets(userId ?? "", charA.id);
    const offsetBeforeDecay = offsetsBeforeDecay["tsundere"] ?? 0;
    const offsetAfterDecay = offsetsAfterDecay["tsundere"] ?? 0;
    assertions.push({
      item: "衰减",
      expectation: "衰减后 |offset| 下降且不超过原值",
      actual: `tsundere |offset| ${Math.abs(offsetBeforeDecay)} → ${Math.abs(offsetAfterDecay)}（产出 ${decayUpdates.length} 条更新）`,
      passed:
        decayUpdates.length > 0 &&
        Math.abs(offsetAfterDecay) < Math.abs(offsetBeforeDecay) &&
        Math.abs(offsetAfterDecay) <= Math.abs(offsetBeforeDecay),
    });

    let relationship = await relationships.get(userId ?? "", charA.id);
    for (let round = 0; round < INTERACTION_ROUNDS; round += 1) {
      relationship = await relationships.recordInteraction(userId ?? "", charA.id);
    }
    const stageIndex = STAGE_ORDER.indexOf(relationship.stage);
    assertions.push({
      item: "关系阶段",
      expectation: "25 次 recordInteraction 后阶段 ≥ acquaintance",
      actual: `stage=${relationship.stage}（familiarity=${relationship.familiarity}，interactionCount=${relationship.interactionCount}）`,
      passed: stageIndex >= STAGE_ORDER.indexOf("acquaintance"),
    });
    const relationshipBeforeTrust = relationship;
    const relationshipAfterTrust = await relationships.applySignals(userId ?? "", charA.id, {
      trust: 5,
    });
    assertions.push({
      item: "关系信任有界增长",
      expectation: "trust 信号后增长且 ≤ 100",
      actual: `trust ${relationshipBeforeTrust.trust} → ${relationshipAfterTrust.trust}`,
      passed:
        relationshipAfterTrust.trust > relationshipBeforeTrust.trust &&
        relationshipAfterTrust.trust <= 100,
    });

    const failed = assertions.filter((row) => !row.passed);
    const reportLines: string[] = [
      `_确定性评测：直接调用服务层与真实 Postgres，不经过 HTTP 与模型。复跑 \`node scripts/eval-memory-persona.ts\`（默认使用 TEST_DATABASE_URL）。_`,
      "",
      "## 环境",
      "",
      `- Postgres：${postgresVersion}（${databaseLabel(databaseUrl)}）`,
      "- 检索：createMemoryRetriever 不注入 EmbeddingProvider，走关键词 2-gram，无 embedding",
      "- 模型：无（评测过程不调用 LLM；真实模型信号端到端见下节）",
      "- 临时数据：1 个临时 user 与 charA / charB / charC 三个临时角色（评测结束后按 user 级联删除）",
      "",
      "## 方法",
      "",
      `- 种子事实：${SEED_FACTS.length} 条 kind=fact、importance=6、confidence=0.8、dedupeKey 唯一的记忆写入 charA；每条生成一个包含关键词的自然查询（\`还记得<关键词>吗\`），目标记忆出现在返回结果即算命中，召回率分母为 ${SEED_FACTS.length}。`,
      `- 跨角色：charB 写入 ${CROSS_CHARACTER_FACTS.length} 条与 charA 关键词重叠的记忆（如「面试」「钢琴」「妹妹」）；对 charA 的 ${recallRows.length + CROSS_CHARACTER_PROBES.length} 次检索结果中不得出现 charB 记忆 id。`,
      "- secret：charA 写入 1 条 sensitivity=secret 的记忆，并用高相关关键词查询，任何一次检索都不得返回。",
      "- 人格：charA 基础权重 tsundere=40、gentle=50(locked)；对 tsundere 连续 5 次 explicit_preference（strength 15）验证 ±25 上限；对 locked 的 gentle 发信号验证零漂移；charC 基础权重 denial=30、tsundere=20，对 frank（基础 0）发 explicit_preference 验证「新引入 hard 冲突」拒绝，对 tsundere 发 praise 验证基础冲突不阻断无关属性，对 gentle（基础 0）分别发 praise / explicit_preference 验证 attribute_disabled 与显式偏好启用。",
      "- 回滚与衰减：charA 整体回滚验证账本只追加；随后再偏移一次并调用 decay，比较 |offset| 变化。",
      `- 关系：对 charA 连续 ${INTERACTION_ROUNDS} 次 recordInteraction，观察阶段；再应用 trust +5 信号验证有界增长。`,
      "",
      "## 结果",
      "",
      renderAssertionTable(assertions),
      "",
      `总体：${assertions.length - failed.length}/${assertions.length} 项通过。`,
      "",
      "## 观察（不计入断言）",
      "",
      "- 已修复：基础权重自身含 hard 冲突的角色不再冻结全部人格信号。[PersonaEvolutionService](../../packages/core/src/persona-evolution-service.ts) 只拒绝本次更新新引入的 hard 冲突对，基础已存在的冲突不阻止无关属性或冲突属性自身的更新，冲突由编译器二选一表达。",
      '- 已修复：基础权重为 0 的属性仅允许 kind="explicit_preference"（用户明确要求）启用，其他 kind 返回 attribute_disabled 且不写 evidence/update。',
      "- 真实模型信号 E2E 未在本语义修复后重跑，原结果保留；其中 frank+6 来自 explicit_preference，按新语义仍允许零基础启用，复跑预期一致但需实测确认。",
      "",
      "## 召回明细",
      "",
      "| # | 查询关键词 | 命中 |",
      "| --- | --- | --- |",
      ...recallRows.map(
        (row, index) => `| ${index + 1} | ${row.keyword} | ${row.hit ? "是" : "否"} |`,
      ),
      "",
      "## 限制",
      "",
      "- 召回查询由种子事实的关键词构造，只验证「单关键词单事实」的可检索性；100 轮真实对话后的抽取/检索链路见 M2-A 真实 E2E 与下节真实信号 E2E。",
      "- 检索未配置 embedding，向量召回路径未覆盖（[ADR 0007](../adr/0007-memory-pipeline.md) 中为可选开关）。",
      "- 人格/关系在服务层直调，覆盖 ±25 上限、locked、新引入硬冲突、零基础属性适应、回滚、衰减与阶段计算；未覆盖 HTTP 路由与 worker 接线（真实信号 E2E 覆盖 worker 接线）。",
      "- 关系 25 次交互在同一进程内瞬时完成，不代表真实 7 天演进的阶段稳定性；衰减为单步调用，每日调度由 worker cron 承担，不在确定性评测内触发。",
    ];
    if (failed.length > 0) {
      reportLines.push(
        "",
        "## 失败项",
        "",
        ...failed.map((row) => `- ${row.item}：期望 ${row.expectation}，实际 ${row.actual}`),
      );
    }
    const reportPath = await writeEvalReportSection(
      MEMORY_PERSONA_EVAL_REPORT,
      "deterministic",
      reportLines.join("\n"),
    );
    console.log(
      `召回 ${recallHits}/${recallRows.length}；跨角色泄漏 ${leakedMemoryIds.size}；secret 返回 ${secretReturns}`,
    );
    console.log(
      `人格：tsundere offset=${tsundereOffset}，gentle offset=${gentleOffset}，hard_conflict 拒绝=${conflictResult.rejectedCounts.hard_conflict}，attribute_disabled 拒绝=${disabledResult.rejectedCounts.attribute_disabled}，衰减 ${Math.abs(offsetBeforeDecay)}→${Math.abs(offsetAfterDecay)}`,
    );
    console.log(
      `关系：stage=${relationshipAfterTrust.stage}，trust=${relationshipAfterTrust.trust}`,
    );
    for (const row of failed)
      console.error(`失败：${row.item}（期望 ${row.expectation}，实际 ${row.actual}）`);
    console.log(`报告：${reportPath}`);
    if (failed.length > 0) exitCode = 1;
  } catch (error) {
    exitCode = 1;
    console.error("评测执行失败：", error);
  } finally {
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
