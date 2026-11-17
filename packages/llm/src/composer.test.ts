import { describe, expect, it } from "vitest";
import { curatedAttributes } from "@secho/attributes";
import { PromptBudgetError } from "@secho/contracts";
import type { AttributeDefinition, CharacterProfile } from "@secho/contracts";
import type { CharacterRecord, CharacterVersion, Message, MessageSenderType } from "@secho/core";
import type { PromptComposeInput } from "@secho/core";
import { ChatPromptComposer } from "./composer.ts";

const CREATED_AT = new Date("2026-11-14T00:00:00.000Z");
const DESCRIPTION =
  "沈见微是旧城区一间深夜书店的店员，二十五岁，说话轻而慢，喜欢在柜台后面整理旧书，也会给深夜到店的客人留一盏灯。她不擅长表达关心，却会把热水和点心默默放在手边。她记得每位常客偏好的书，也知道什么时候该安静地陪着。";
const PERSONALITY = "嘴硬心软，习惯用行动代替解释，被戳穿时会别过脸去。";
const SCENARIO = "深夜书店打烊前的半小时，店里没有别的客人。";
const EXAMPLE_DIALOGUE =
  "用户：今天有点累。\n沈见微：那就坐一会儿吧，水在那边。（把书签夹好后合上书）";

interface CharacterOverrides {
  name?: string;
  nickname?: string | null;
  description?: string;
  personality?: string;
  scenario?: string;
  exampleDialogue?: string;
  profile?: CharacterProfile | null;
}

function createCharacter(overrides: CharacterOverrides = {}): CharacterRecord {
  const version: CharacterVersion = {
    id: "version-1",
    characterId: "character-1",
    version: 1,
    core: {
      description: overrides.description ?? DESCRIPTION,
      personality: overrides.personality ?? PERSONALITY,
      scenario: overrides.scenario ?? SCENARIO,
      firstMessage: "",
      exampleDialogue: overrides.exampleDialogue ?? EXAMPLE_DIALOGUE,
    },
    profile: overrides.profile ?? null,
    attributeWeights: {},
    sourceCard: {},
    createdAt: CREATED_AT,
  };
  return {
    id: "character-1",
    ownerId: "owner-1",
    name: overrides.name ?? "沈见微",
    nickname: overrides.nickname === undefined ? "小满" : overrides.nickname,
    visibility: "private",
    personaFrozen: false,
    currentVersionId: version.id,
    currentVersion: version,
    createdAt: CREATED_AT,
  };
}

function createMessage(senderType: MessageSenderType, content: string): Message {
  return {
    id: `message-${senderType}-${content}`,
    conversationId: "conversation-1",
    parentId: null,
    senderType,
    senderId: "sender-1",
    content,
    promptSnapshotId: null,
    createdAt: CREATED_AT,
  };
}

function createInput(overrides: Partial<PromptComposeInput> = {}): PromptComposeInput {
  return {
    character: overrides.character ?? createCharacter(),
    attributeDefinitions: overrides.attributeDefinitions ?? [],
    loreEntries: overrides.loreEntries ?? [],
    userAddress: overrides.userAddress ?? null,
    memories: overrides.memories ?? [],
    relationship: overrides.relationship ?? null,
    attributeAdaptations: overrides.attributeAdaptations ?? {},
    history: overrides.history ?? [],
    currentMessage: overrides.currentMessage ?? createMessage("user", "今天有点累。"),
    channel: overrides.channel ?? "web",
    mode: overrides.mode ?? "companion",
    dialoguePolicyMode: overrides.dialoguePolicyMode ?? "direct",
    ...(overrides.dialoguePolicy === undefined ? {} : { dialoguePolicy: overrides.dialoguePolicy }),
    model: overrides.model ?? "test-model",
    contextWindow: overrides.contextWindow ?? 32768,
    reservedOutput: overrides.reservedOutput ?? 4096,
  };
}

describe("ChatPromptComposer", () => {
  it("teaches shared context and keeps deferred role state in a separate protocol section", () => {
    const result = new ChatPromptComposer().compose({
      ...createInput(),
      roleState: { intentions: [], topics: [] },
    });
    expect(result.system).toContain("双方已经知道");
    expect(result.system).toContain("<secho:wait>");
    expect(result.plan.sections.find((section) => section.id === "role_state")?.included).toBe(
      true,
    );
    expect(result.system).not.toContain("只回应上一条");
  });

  it("builds the base sections with fixed budgets and priority order", () => {
    const composer = new ChatPromptComposer();
    const result = composer.compose(createInput());

    expect(composer.templateVersion).toBe("chat-v16");
    expect(result.templateVersion).toBe("chat-v16");
    expect(result.plan).toMatchObject({
      model: "test-model",
      contextWindow: 32768,
      reservedOutput: 4096,
    });
    expect(result.plan.sections.find((s) => s.id === "system")?.priority).toBeGreaterThan(
      result.plan.sections.find((s) => s.id === "character")?.priority ?? 0,
    );
    expect(result.plan.sections.filter((s) => s.included).map((s) => s.id)).toEqual(
      expect.arrayContaining([
        "system",
        "character",
        "communication_style",
        "post_history",
        "current_facts",
      ]),
    );
  });

  it("renders character fields with fixed labels and the nickname", () => {
    const result = new ChatPromptComposer().compose(createInput());
    const character = result.plan.sections.find((section) => section.id === "character");

    expect(character?.content).toBe(
      [
        "角色名：沈见微（昵称：小满）",
        `角色描述：${DESCRIPTION}`,
        `性格：${PERSONALITY}`,
        `场景：${SCENARIO}`,
        `示例对话（学习接话方式，不套用场景或复读台词）：${EXAMPLE_DIALOGUE}`,
      ].join("\n"),
    );
  });

  it("skips empty character fields instead of leaving empty labels", () => {
    const character = createCharacter({
      nickname: null,
      description: "",
      personality: "",
      scenario: "",
      exampleDialogue: "",
    });
    const result = new ChatPromptComposer().compose(createInput({ character }));
    const section = result.plan.sections.find((item) => item.id === "character");

    expect(section?.content).toBe("角色名：沈见微");
  });

  it("labels history speakers and never includes the current message", () => {
    const history = [
      createMessage("user", "你好"),
      createMessage("character", "在呢，随便看。"),
      createMessage("system", "（灯变暗了）"),
    ];
    const currentMessage = createMessage("user", "这句是当前消息");
    const result = new ChatPromptComposer().compose(createInput({ history, currentMessage }));
    const section = result.plan.sections.find((item) => item.id === "history");

    expect(section?.content).toBe(
      history
        .map((message) =>
          JSON.stringify({
            id: message.id,
            speaker: message.senderType,
            text: message.content,
            images: [],
          }),
        )
        .join("\n"),
    );
    expect(section?.content).not.toContain("这句是当前消息");
  });

  it("renders character pragmatics without exposing them as labels", () => {
    const character = createCharacter({
      profile: {
        greetingVariants: [],
        quirks: [],
        exampleDialogues: [],
        stickerPacks: [],
        pragmatics: {
          register: "称对方阿良良木，平静而有玩心的语域。",
          strategies: [
            {
              id: "deadpan-deflect",
              when: "对方故意挑衅",
              example: "我没有用订书机订你算我手下留情。",
            },
          ],
          rhetoric: "把对方的词按字面理解，再推到荒唐的方向。",
          slang: "关系足够熟时才用。",
          repair: "说得过头时直接承认，不辩解。",
        },
      },
    });
    const result = new ChatPromptComposer().compose(createInput({ character }));
    const section = result.plan.sections.find((item) => item.id === "character_pragmatics");
    expect(section?.included).toBe(true);
    expect(section?.content).toContain("我没有用订书机订你算我手下留情。");
    expect(section?.content).toContain("修辞与联想");
    expect(result.system).not.toContain("conversation_choices");
  });

  it("requests an inline policy block or renders the planned policy", () => {
    const inline = new ChatPromptComposer().compose(createInput({ dialoguePolicyMode: "inline" }));
    const request = inline.plan.sections.find(
      (section) => section.id === "dialogue_policy_request",
    );
    expect(request?.included).toBe(true);
    expect(request?.content).toContain("<secho:policy>");
    expect(inline.system).not.toContain("本轮内部策略");

    const planned = new ChatPromptComposer().compose(
      createInput({
        dialoguePolicyMode: "planned",
        dialoguePolicy: {
          speechActs: ["provoke"],
          evidenceMessageIds: [],
          strategyId: "deadpan-retort",
          register: "平声",
          sayIntention: false,
          factRefs: [],
        },
      }),
    );
    const summary = planned.plan.sections.find((section) => section.id === "dialogue_policy");
    expect(summary?.included).toBe(true);
    expect(summary?.content).toContain("挑衅");
    expect(summary?.content).toContain("deadpan-retort");

    const direct = new ChatPromptComposer().compose(createInput());
    expect(direct.plan.sections.some((section) => section.id === "dialogue_policy")).toBe(false);
    expect(direct.plan.sections.some((section) => section.id === "dialogue_policy_request")).toBe(
      false,
    );
  });

  it("explains the knowledge boundary of each chat mode", () => {
    const composer = new ChatPromptComposer();
    const companion = composer.compose(createInput({ mode: "companion" }));
    const work = composer.compose(createInput({ mode: "work" }));
    expect(companion.system).toContain("沉浸聊天");
    expect(companion.system).toContain("故事世界内成立的信息");
    expect(work.system).toContain("角色助手模式");
    expect(work.system).toContain("按实际取得的证据推荐");
    expect(work.system).not.toContain("故事世界内成立的信息");
  });

  it("joins included sections into the system prompt in section order", () => {
    const input = createInput({ history: [createMessage("user", "你好")] });
    const result = new ChatPromptComposer().compose(input);
    const included = result.plan.sections.filter(
      (section) => section.included && section.content.length > 0,
    );

    expect(included.map((section) => section.id)).toEqual([
      "system",
      "character",
      "conversation_mode",
      "history",
      "communication_style",
      "post_history",
      "current_facts",
    ]);
    expect(result.system).toBe(
      included
        .filter((section) => section.id !== "history")
        .map((section) => section.content)
        .join("\n\n"),
    );
  });

  it("keeps web replies in one message and forbids split markers", () => {
    const result = new ChatPromptComposer().compose(createInput({ channel: "web" }));
    const section = result.plan.sections.find((item) => item.id === "communication_style");

    expect(section?.priority).toBe(82);
    expect(section?.content).toContain("只输出一条");
    expect(section?.content).toContain("不要输出 <secho:split>");
    expect(section?.content).not.toContain("最多 4 段");
    expect(result.system).toContain("不要写括号动作");
    expect(result.system).toContain("旁白");
  });

  it("enables short multi message replies, split markers and stickers on telegram", () => {
    const result = new ChatPromptComposer().compose(createInput({ channel: "telegram" }));
    const section = result.plan.sections.find((item) => item.id === "communication_style");

    expect(section?.content).toContain("最多 4 段");
    expect(section?.content).toContain("<secho:split>");
    expect(section?.content).toContain("贴纸");
    expect(section?.content).not.toContain("只输出一条");
    expect(result.system).toContain("不要写括号动作");
    expect(result.system).toContain("旁白");
  });

  it("keeps the system contract consistent with messaging-only replies", () => {
    const result = new ChatPromptComposer().compose(createInput());
    const system = result.plan.sections.find((section) => section.id === "system");
    const postHistory = result.plan.sections.find((section) => section.id === "post_history");

    expect(system?.content).toContain("公开部分只写实际会发出的台词");
    expect(system?.content).toContain("动作、神态、旁白");
    expect(system?.content).not.toContain("台词、动作");
    expect(postHistory?.content).toContain("末尾连续的用户消息");
    expect(postHistory?.content).not.toContain("做出的动作");
  });

  it("changes the prompt hash when only the channel changes", () => {
    const composer = new ChatPromptComposer();
    const web = composer.compose(createInput({ channel: "web" }));
    const telegram = composer.compose(createInput({ channel: "telegram" }));

    expect(web.system).not.toBe(telegram.system);
    expect(web.plan.hash).not.toBe(telegram.plan.hash);
  });

  it("is deterministic for identical input and changes the hash with content", () => {
    const composer = new ChatPromptComposer();
    const input = createInput({ history: [createMessage("user", "你好")] });

    const first = composer.compose(input);
    const second = composer.compose(input);
    const changed = composer.compose({
      ...input,
      history: [createMessage("user", "换了一句")],
    });

    expect(second.plan.hash).toBe(first.plan.hash);
    expect(second.system).toBe(first.system);
    expect(changed.plan.hash).not.toBe(first.plan.hash);
  });

  it("trims the oldest history instead of failing on a small context window", () => {
    const history = Array.from({ length: 10 }, (_, index) =>
      createMessage(
        index % 2 === 0 ? "user" : "character",
        `第${index + 1}条历史消息，用来验证小上下文窗口下历史段会被裁剪。`,
      ),
    );
    const input = createInput({ history, contextWindow: 1250, reservedOutput: 40 });

    const result = new ChatPromptComposer().compose(input);
    const section = result.plan.sections.find((item) => item.id === "history");

    expect(section?.included).toBe(true);
    expect(section?.content).not.toContain("第1条");
    expect(section?.content).toContain("第10条");
    expect(result.plan.totalTokens).toBeLessThanOrEqual(input.contextWindow - input.reservedOutput);
  });

  it("appends the compiled attribute persona section after the character core", () => {
    const definitions: AttributeDefinition[] = [
      {
        id: "tsundere",
        category: "personality" as const,
        names: { zh: "傲娇" },
        description: "嘴上强硬、行动上靠近的性格。",
        fragments: { behavior: "被关心时先否认，随后用行动回应。" },
        bands: ["偶尔别扭", "会显露反差", "稳定口是心非", "几乎每次都绕一圈", "傲娇是主轴"],
        conflicts: [],
        synergies: [],
        source: "test",
        version: 1,
      },
      {
        id: "gentle",
        category: "personality" as const,
        names: { zh: "温柔" },
        description: "待人温和。",
        fragments: { behavior: "说话放轻，先照顾对方感受。" },
        bands: ["偶尔温和", "常见到体贴", "稳定的温柔", "温柔贯穿互动", "温柔是底色"],
        conflicts: [],
        synergies: [],
        source: "test",
        version: 1,
      },
    ];
    const character = createCharacter();
    const weighted: CharacterRecord = {
      ...character,
      currentVersion: {
        ...character.currentVersion,
        attributeWeights: {
          tsundere: { weight: 78, locked: false },
          gentle: { weight: 62, locked: true },
          gentle_low: { weight: 0, locked: false },
        },
      },
    };
    const composer = new ChatPromptComposer();
    const result = composer.compose(
      createInput({ character: weighted, attributeDefinitions: definitions }),
    );

    expect(result.plan.sections.map((section) => section.id)).toEqual([
      "system",
      "character",
      "attribute_persona",
      "conversation_mode",
      "history",
      "communication_style",
      "post_history",
      "current_facts",
    ]);
    const section = result.plan.sections.find((item) => item.id === "attribute_persona");
    expect(section?.content).toContain("【性格】");
    expect(section?.content).toContain("傲娇：几乎每次都绕一圈");
    expect(section?.content).toContain("说话放轻");
    expect(result.attributePlan.selections.map((selection) => selection.attributeId)).toEqual([
      "tsundere",
      "gentle",
    ]);
    expect(result.attributePlan.hash).toHaveLength(16);
  });

  it("keeps the attribute plan deterministic for the same weights", () => {
    const definitions: AttributeDefinition[] = [
      {
        id: "calm",
        category: "personality" as const,
        names: { zh: "冷静" },
        description: "遇事先观察。",
        fragments: { behavior: "遇事先停一拍再回应。" },
        bands: ["偶尔冷静", "能看出沉着", "稳定冷静", "危机里也冷静", "冷静是主轴"],
        conflicts: [],
        synergies: [],
        source: "test",
        version: 1,
      },
    ];
    const character = createCharacter();
    const weighted: CharacterRecord = {
      ...character,
      currentVersion: {
        ...character.currentVersion,
        attributeWeights: { calm: { weight: 55, locked: false } },
      },
    };
    const composer = new ChatPromptComposer();
    const first = composer.compose(
      createInput({ character: weighted, attributeDefinitions: definitions }),
    );
    const second = composer.compose(
      createInput({ character: weighted, attributeDefinitions: definitions }),
    );

    expect(second.attributePlan).toEqual(first.attributePlan);
    expect(second.plan.hash).toBe(first.plan.hash);
  });

  it("keeps contextual frankness and denial together as a soft tension", () => {
    const character = createCharacter();
    const conflicting: CharacterRecord = {
      ...character,
      currentVersion: {
        ...character.currentVersion,
        attributeWeights: {
          denial: { weight: 90, locked: false },
          frank: { weight: 80, locked: false },
        },
      },
    };
    const result = new ChatPromptComposer().compose(
      createInput({ character: conflicting, attributeDefinitions: curatedAttributes }),
    );

    expect(result.system).toContain("口是心非");
    expect(result.system).toContain("直球表达");
    expect(result.attributePlan.conflicts.some((conflict) => conflict.kind === "hard")).toBe(false);
  });

  it("injects only matched lore entries into the prompt", () => {
    const loreBase = {
      characterVersionId: "version-1",
      secondaryKeys: [],
      enabled: true,
      constant: false,
      selective: false,
      insertionOrder: 0,
      position: "before_char" as const,
      caseSensitive: false,
    };
    const loreEntries = [
      {
        ...loreBase,
        id: "lore-bookstore",
        keys: ["书店"],
        content: "书店在旧城区，晚上十点打烊。",
        name: "书店",
      },
      {
        ...loreBase,
        id: "lore-kitchen",
        keys: ["厨房"],
        content: "厨房里总有一壶热茶。",
        name: "厨房",
      },
    ];
    const result = new ChatPromptComposer().compose(
      createInput({
        currentMessage: createMessage("user", "今晚去书店坐坐吧。"),
        loreEntries,
      }),
    );
    expect(result.plan.sections.map((section) => section.id)).toContain("lore");
    expect(result.system).toContain("书店在旧城区，晚上十点打烊。");
    expect(result.system).not.toContain("厨房里总有一壶热茶。");
  });

  it("omits the lore section when nothing matches", () => {
    const result = new ChatPromptComposer().compose(createInput());
    expect(result.plan.sections.map((section) => section.id)).not.toContain("lore");
  });

  it("renders a deep profile section with fixed budget and field order", () => {
    const profile: CharacterProfile = {
      longDescription: "她在旧城区的深夜书店工作，习惯把每本书按颜色摆回去。",
      speechStyle: "说话轻而慢，句尾偶尔带一个「嗯」。",
      relationships: "对常客保持距离，却记得每个人喜欢的书。",
      worldSetting: "旧城区常年下雨，书店晚上十点打烊。",
      greetingVariants: ["开场白一", "开场白二"],
      quirks: ["会把客人留下的书签收进铁盒", "下雨天在门口放一把伞"],
      exampleDialogues: [{ user: "示例用户台词", assistant: "示例助手台词" }],
      stickerPacks: ["secho_books"],
    };
    const result = new ChatPromptComposer().compose(
      createInput({ character: createCharacter({ profile }) }),
    );
    const section = result.plan.sections.find((item) => item.id === "character_profile");

    expect(section).toMatchObject({
      priority: 72,
      minTokens: 60,
      maxTokens: 2000,
      trim: "drop",
      included: true,
    });
    expect(section?.content).toBe(
      [
        "深度角色资料（作为背景自然融入表演，不要直接复述或宣布设定）：",
        "【深度设定】她在旧城区的深夜书店工作，习惯把每本书按颜色摆回去。",
        "【关系】对常客保持距离，却记得每个人喜欢的书。",
        "【世界观】旧城区常年下雨，书店晚上十点打烊。",
        "【小习惯】",
        "- 会把客人留下的书签收进铁盒",
        "- 下雨天在门口放一把伞",
      ].join("\n"),
    );
    expect(result.system).toContain("【世界观】旧城区常年下雨");
    expect(result.system).not.toContain("开场白一");
    expect(result.system).toContain("用户：示例用户台词\n小满：示例助手台词");
    expect(result.system).not.toContain(EXAMPLE_DIALOGUE);
    expect(result.plan.sections.find((item) => item.id === "character")?.content).toContain(
      "语言风格：说话轻而慢",
    );
  });

  it("orders the deep profile below adaptive state and above memories and lore", () => {
    const profile: CharacterProfile = {
      speechStyle: "说话轻而慢。",
      relationships: "相识多年的朋友。",
      greetingVariants: [],
      stickerPacks: [],
      quirks: [],
      exampleDialogues: [],
    };
    const loreEntries = [
      {
        id: "lore-bookstore",
        characterVersionId: "version-1",
        keys: ["书店"],
        secondaryKeys: [],
        content: "书店在旧城区，晚上十点打烊。",
        enabled: true,
        constant: false,
        selective: false,
        insertionOrder: 0,
        position: "before_char" as const,
        caseSensitive: false,
        name: "书店",
      },
    ];
    const memory = {
      id: "memory-1",
      userId: "owner-1",
      characterId: "character-1",
      conversationId: null,
      realm: "companion" as const,
      scope: "character_user" as const,
      kind: "preference" as const,
      content: "对方喜欢在晚上喝热牛奶。",
      importance: 7,
      confidence: 0.8,
      sensitivity: "normal" as const,
      status: "active" as const,
      sourceMessageIds: [],
      extractorVersion: "test",
      dedupeKey: "key",
      embedding: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      lastAccessedAt: null,
    };
    const result = new ChatPromptComposer().compose(
      createInput({
        character: createCharacter({ profile }),
        relationship: {
          userId: "owner-1",
          characterId: "character-1",
          familiarity: 10,
          trust: 10,
          affection: 10,
          tension: 0,
          stage: "familiar",
          intent: "friend",
          interactionCount: 12,
          lastInteractionAt: CREATED_AT,
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
        },
        attributeAdaptations: { tsundere: 5 },
        memories: [memory],
        loreEntries,
        currentMessage: createMessage("user", "今晚去书店坐坐吧。"),
      }),
    );
    const priorities = Object.fromEntries(
      result.plan.sections.map((section) => [section.id, section.priority]),
    );

    expect(priorities["character_profile"]).toBe(72);
    expect(priorities["adaptive_state"]).toBeGreaterThan(priorities["character_profile"] ?? 0);
    expect(priorities["character_profile"]).toBeGreaterThan(priorities["memories"] ?? 0);
    expect(priorities["character_profile"]).toBeGreaterThan(priorities["lore"] ?? 0);
    expect(result.system).toContain("语言风格：说话轻而慢。");
  });

  it("omits the profile section for characters without deep data", () => {
    expect(
      new ChatPromptComposer().compose(createInput()).plan.sections.map((section) => section.id),
    ).not.toContain("character_profile");
    const emptyProfile: CharacterProfile = {
      greetingVariants: ["不应渲染"],
      quirks: [],
      exampleDialogues: [],
      stickerPacks: [],
    };
    const result = new ChatPromptComposer().compose(
      createInput({ character: createCharacter({ profile: emptyProfile }) }),
    );
    expect(result.plan.sections.map((section) => section.id)).not.toContain("character_profile");
  });

  it("renders the configured user address in a dedicated section", () => {
    const result = new ChatPromptComposer().compose(createInput({ userAddress: "阿澄" }));
    const section = result.plan.sections.find((item) => item.id === "user_profile");
    expect(section?.content).toContain("「阿澄」");
    expect(result.system).toContain("称呼 TA 为「阿澄」");
  });

  it("omits the address section when nothing is configured", () => {
    const result = new ChatPromptComposer().compose(createInput());
    expect(result.plan.sections.map((section) => section.id)).not.toContain("user_profile");
  });

  it("renders retrieved memories with boundaries separated", () => {
    const baseMemory = {
      userId: "owner-1",
      characterId: "character-1",
      conversationId: null,
      realm: "companion" as const,
      scope: "character_user" as const,
      importance: 7,
      confidence: 0.8,
      sensitivity: "normal" as const,
      status: "active" as const,
      sourceMessageIds: [],
      extractorVersion: "test",
      dedupeKey: "key",
      embedding: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      lastAccessedAt: null,
    };
    const memories = [
      {
        ...baseMemory,
        id: "memory-1",
        kind: "preference" as const,
        content: "对方喜欢在晚上喝热牛奶。",
      },
      {
        ...baseMemory,
        id: "memory-2",
        kind: "boundary" as const,
        content: "不要主动提起对方的家庭。",
      },
    ];
    const result = new ChatPromptComposer().compose(createInput({ memories }));
    expect(result.plan.sections.map((section) => section.id)).toContain("memories");
    expect(result.system).toContain("对方喜欢在晚上喝热牛奶。");
    expect(result.system).toContain("必须遵守的边界：");
    expect(result.system).toContain("不要主动提起对方的家庭。");
  });

  it("omits the memories section when nothing is retrieved", () => {
    const result = new ChatPromptComposer().compose(createInput());
    expect(result.plan.sections.map((section) => section.id)).not.toContain("memories");
  });
});

describe("character voice integrity", () => {
  it("keeps complete character examples or rejects an insufficient context", () => {
    const input = createInput({
      character: createCharacter({ description: "人物".repeat(1200) }),
      contextWindow: 1800,
      reservedOutput: 300,
    });
    expect(() => new ChatPromptComposer().compose(input)).toThrow(PromptBudgetError);
  });

  it("rejects a character exceeding its section instead of silently dropping it", () => {
    const input = createInput({ character: createCharacter({ description: "人物".repeat(2200) }) });
    expect(() => new ChatPromptComposer().compose(input)).toThrow(PromptBudgetError);
  });

  it("rejects pragmatics that cannot fit instead of silently dropping the preferences", () => {
    const strategies = Array.from({ length: 10 }, (_, index) => ({
      id: `strategy-${index}`,
      when: "情境".repeat(100),
      example: "台词".repeat(120),
    }));
    const input = createInput({
      character: createCharacter({
        profile: {
          greetingVariants: [],
          quirks: [],
          exampleDialogues: [],
          stickerPacks: [],
          pragmatics: { strategies },
        },
      }),
    });
    expect(() => new ChatPromptComposer().compose(input)).toThrow(PromptBudgetError);
  });
});

describe("grounded chat contract", () => {
  it("keeps uncertainty and topic boundaries in the high-priority system section", () => {
    const result = new ChatPromptComposer().compose(createInput());
    const system = result.plan.sections.find((section) => section.id === "system");
    expect(system?.included).toBe(true);
    expect(system?.content).toContain("实时信息");
    expect(system?.content).toContain("不重复追问");
  });
});
