import { describe, expect, it } from "vitest";
import type { CharacterRecord, CharacterVersion, Message, MessageSenderType } from "@chatbot/core";
import type { PromptComposeInput } from "@chatbot/core";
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
    createdAt: CREATED_AT,
  };
  return {
    id: "character-1",
    ownerId: "owner-1",
    name: overrides.name ?? "沈见微",
    nickname: overrides.nickname === undefined ? "小满" : overrides.nickname,
    visibility: "private",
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
    history: overrides.history ?? [],
    currentMessage: overrides.currentMessage ?? createMessage("user", "今天有点累。"),
    model: overrides.model ?? "test-model",
    contextWindow: overrides.contextWindow ?? 32768,
    reservedOutput: overrides.reservedOutput ?? 4096,
  };
}

describe("ChatPromptComposer", () => {
  it("builds the four kernel sections with fixed budgets and priority order", () => {
    const composer = new ChatPromptComposer();
    const result = composer.compose(createInput());

    expect(composer.templateVersion).toBe("chat-v1");
    expect(result.templateVersion).toBe("chat-v1");
    expect(result.plan).toMatchObject({
      model: "test-model",
      contextWindow: 32768,
      reservedOutput: 4096,
    });
    expect(
      result.plan.sections.map((section) => ({
        id: section.id,
        priority: section.priority,
        minTokens: section.minTokens,
        maxTokens: section.maxTokens,
        trim: section.trim,
      })),
    ).toEqual([
      { id: "system", priority: 100, minTokens: 120, maxTokens: 320, trim: "drop" },
      { id: "character", priority: 90, minTokens: 100, maxTokens: 1800, trim: "drop" },
      { id: "history", priority: 60, minTokens: 60, maxTokens: 6000, trim: "oldest-first" },
      {
        id: "post_history",
        priority: 80,
        minTokens: 40,
        maxTokens: 160,
        trim: "drop",
      },
    ]);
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
        `示例对话：${EXAMPLE_DIALOGUE}`,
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
      ["用户：你好", "小满：在呢，随便看。", "系统：（灯变暗了）"].join("\n"),
    );
    expect(section?.content).not.toContain("这句是当前消息");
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
      "history",
      "post_history",
    ]);
    expect(result.system).toBe(included.map((section) => section.content).join("\n\n"));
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
    const input = createInput({ history, contextWindow: 450, reservedOutput: 40 });

    const result = new ChatPromptComposer().compose(input);
    const section = result.plan.sections.find((item) => item.id === "history");

    expect(section?.included).toBe(true);
    expect(section?.content).not.toContain("第1条");
    expect(section?.content).toContain("第10条");
    expect(result.plan.totalTokens).toBeLessThanOrEqual(input.contextWindow - input.reservedOutput);
  });
});
