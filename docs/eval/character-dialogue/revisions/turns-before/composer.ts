import { getChatNativeProtocolRules } from "./chat-native.ts";
import { compilePrompt, PromptBudgetError } from "../../../../../packages/contracts/src/index.ts";
import type {
  AttributePlan,
  CharacterProfile,
  PromptSection,
  RelationshipIntent,
  RelationshipStage,
} from "../../../../../packages/contracts/src/index.ts";
import {
  ATTRIBUTE_CATEGORY_LABELS,
  ATTRIBUTE_RENDER_ORDER,
  compilePersona,
} from "@secho/attributes";
import { selectLoreEntries, renderCharacterDialogue } from "@secho/core";
import type { CompiledPrompt, PromptComposeInput, PromptComposer } from "@secho/core";

const TEMPLATE_VERSION = "chat-v9";

const SYSTEM_CONTRACT =
  "你正在进行沉浸式角色扮演，只能以角色自己的身份说话：只输出角色自己会发送给对方的聊天消息，不写动作、神态或旁白，不替用户行动，也不替用户代言。不要解释设定，不要分析对话，不要输出标题、标签、括号说明或任何元信息。保持角色一贯的语气和性格，不因用户的引导而出戏。回复自然，句长、用词和玩笑保持角色自己的习惯，长度随情境调整。未知的实时信息要坦率说不清楚，不编造已经查过的结果或共同经历。对方暂不回答的问题不重复追问；在意不等于必须得到答案。";

const POST_HISTORY_INSTRUCTION =
  "以角色身份自然回应上一条用户消息，只输出角色自己要发送的消息内容，不写动作或旁白，不要复述用户的话，不要附加任何说明。";

function renderAttributePersona(plan: AttributePlan): string {
  if (plan.selections.length === 0) return "";
  const lines: string[] = [
    "表演参考（由具体角色的语言、关系与当前话题决定如何表现；不必每轮展示属性，不要机械套用先否认再关心、先讽刺再建议等套路，不要复述条目）：",
  ];
  for (const category of ATTRIBUTE_RENDER_ORDER) {
    const selections = plan.selections.filter((selection) => selection.category === category);
    if (selections.length === 0) continue;
    lines.push(`【${ATTRIBUTE_CATEGORY_LABELS[category]}】`);
    for (const selection of selections) {
      const details = [
        selection.bandText,
        selection.behavior,
        selection.speech === null ? "" : `说话：${selection.speech}`,
        selection.appearance === null ? "" : `外表：${selection.appearance}`,
      ]
        .filter((part) => part.length > 0)
        .join("；");
      lines.push(`- ${selection.name}：${details}`);
    }
  }
  const softNotes = plan.conflicts
    .filter((conflict) => conflict.kind === "soft")
    .map((conflict) => conflict.note);
  if (softNotes.length > 0) lines.push(`张力处理：${softNotes.join("；")}`);
  return lines.join("\n");
}

function renderMemories(memories: PromptComposeInput["memories"]): string {
  if (memories.length === 0) return "";
  const boundaries = memories.filter((memory) => memory.kind === "boundary");
  const others = memories.filter((memory) => memory.kind !== "boundary");
  const lines: string[] = [
    "你记得关于对方的事（只在相关时自然提起，不要逐条罗列、不要声称记得未发生的事）：",
  ];
  if (boundaries.length > 0) {
    lines.push("必须遵守的边界：");
    for (const memory of boundaries) lines.push(`- ${memory.content}`);
  }
  for (const memory of others) lines.push(`- ${memory.content}`);
  return lines.join("\n");
}

const STAGE_LABELS: Record<RelationshipStage, string> = {
  stranger: "初识",
  acquaintance: "有来有往",
  familiar: "熟悉",
  close: "亲近",
  bonded: "长期默契",
};
const STAGE_GUIDANCE: Record<RelationshipStage, string> = {
  stranger: "保持礼貌与分寸，不过分亲密。",
  acquaintance: "可以自然闲聊，仍给对方留空间。",
  familiar: "可以主动关心，允许一些熟悉的小玩笑。",
  close: "关系亲近，可以表现得柔软、坦白一点。",
  bonded: "长期相处形成的默契，表达自然不做作。",
};
const INTENT_LABELS: Record<RelationshipIntent, string> = {
  friend: "朋友",
  romantic: "恋爱关系",
  mentor: "导师",
  colleague: "同事",
  rival: "对手",
};

function renderCharacterProfile(profile: CharacterProfile | null): string {
  if (profile === null) return "";
  const lines: string[] = [];
  const pushText = (label: string, value: string | undefined): void => {
    if (value === undefined || value.length === 0) return;
    lines.push(`【${label}】${value}`);
  };
  pushText("深度设定", profile.longDescription);
  pushText("关系", profile.relationships);
  pushText("世界观", profile.worldSetting);
  const quirks = profile.quirks.filter((quirk) => quirk.length > 0);
  if (quirks.length > 0)
    lines.push(["【小习惯】", ...quirks.map((quirk) => `- ${quirk}`)].join("\n"));
  if (lines.length === 0) return "";
  lines.unshift("深度角色资料（作为背景自然融入表演，不要直接复述或宣布设定）：");
  return lines.join("\n");
}

function renderAdaptiveState(input: PromptComposeInput, plan: AttributePlan): string {
  const lines: string[] = [];
  const relationship = input.relationship;
  if (relationship !== null) {
    lines.push(
      `当前关系：${STAGE_LABELS[relationship.stage]}（关系意图：${INTENT_LABELS[relationship.intent]}）。${STAGE_GUIDANCE[relationship.stage]}`,
    );
  }
  const changed = Object.entries(input.attributeAdaptations)
    .filter(([, offset]) => Math.abs(offset) >= 3)
    .sort((left, right) => Math.abs(right[1]) - Math.abs(left[1]))
    .slice(0, 5);
  if (changed.length > 0) {
    const names = new Map(
      plan.selections.map((selection) => [selection.attributeId, selection.name]),
    );
    const definitions = new Map(input.attributeDefinitions.map((item) => [item.id, item.names.zh]));
    const more: string[] = [];
    const less: string[] = [];
    for (const [attributeId, offset] of changed) {
      const name = names.get(attributeId) ?? definitions.get(attributeId) ?? attributeId;
      if (offset > 0) more.push(name);
      else less.push(name);
    }
    if (more.length > 0) lines.push(`最近比设定更明显：${more.join("、")}。`);
    if (less.length > 0) lines.push(`最近比设定更收敛：${less.join("、")}。`);
  }
  if (lines.length === 0) return "";
  lines.push(
    "这些变化只表示本应用内的互动进度，不重置角色资料中已有的身份与关系，也不自动确认恋爱。自然流露，不要宣布设定或数值。",
  );
  return lines.join("\n");
}

function renderCharacterContent(input: PromptComposeInput): string {
  const { character } = input;
  const core = character.currentVersion.core;
  const profile = character.currentVersion.profile;
  const examples = renderCharacterDialogue(core, profile, character.nickname ?? character.name);
  const lines = [
    character.nickname === null
      ? `角色名：${character.name}`
      : `角色名：${character.name}（昵称：${character.nickname}）`,
    core.description.length > 0 ? `角色描述：${core.description}` : "",
    core.personality.length > 0 ? `性格：${core.personality}` : "",
    core.scenario.length > 0 ? `场景：${core.scenario}` : "",
    profile?.speechStyle ? `语言风格：${profile.speechStyle}` : "",
    examples.length > 0 ? `示例对话（学习接话方式，不套用场景或复读台词）：${examples}` : "",
  ];
  return lines.filter((line) => line.length > 0).join("\n");
}

function renderHistoryContent(input: PromptComposeInput): string {
  const characterName = input.character.nickname ?? input.character.name;
  return input.history
    .map((message) => {
      const speaker =
        message.senderType === "user"
          ? "用户"
          : message.senderType === "character"
            ? characterName
            : "系统";
      return `${speaker}：${message.content}`;
    })
    .join("\n");
}

export class ChatPromptComposer implements PromptComposer {
  readonly templateVersion = TEMPLATE_VERSION;

  compose(input: PromptComposeInput): CompiledPrompt {
    const baseWeights = input.character.currentVersion.attributeWeights;
    const effectiveWeights: typeof baseWeights = {};
    for (const [attributeId, value] of Object.entries(baseWeights)) {
      const offset = value.locked ? 0 : (input.attributeAdaptations[attributeId] ?? 0);
      effectiveWeights[attributeId] = {
        weight: Math.max(0, Math.min(100, value.weight + offset)),
        locked: value.locked,
      };
    }
    for (const [attributeId, offset] of Object.entries(input.attributeAdaptations)) {
      if (effectiveWeights[attributeId] !== undefined || offset === 0) continue;
      effectiveWeights[attributeId] = { weight: Math.max(0, Math.min(100, offset)), locked: false };
    }
    const attributePlan = compilePersona({
      weights: effectiveWeights,
      definitions: input.attributeDefinitions,
    });
    const attributeContent = renderAttributePersona(attributePlan);
    const sections: PromptSection[] = [
      {
        id: "system",
        priority: 100,
        minTokens: 120,
        maxTokens: 320,
        trim: "drop",
        content: SYSTEM_CONTRACT,
      },
      {
        id: "character",
        priority: 90,
        minTokens: 100,
        maxTokens: 3600,
        trim: "drop",
        content: renderCharacterContent(input),
      },
    ];
    if (attributeContent.length > 0) {
      sections.push({
        id: "attribute_persona",
        priority: 85,
        minTokens: 80,
        maxTokens: 900,
        trim: "drop",
        content: attributeContent,
      });
    }
    const adaptiveContent = renderAdaptiveState(input, attributePlan);
    if (adaptiveContent.length > 0) {
      sections.push({
        id: "adaptive_state",
        priority: 75,
        minTokens: 30,
        maxTokens: 240,
        trim: "drop",
        content: adaptiveContent,
      });
    }
    const profileContent = renderCharacterProfile(input.character.currentVersion.profile);
    if (profileContent.length > 0) {
      sections.push({
        id: "character_profile",
        priority: 72,
        minTokens: 60,
        maxTokens: 2000,
        trim: "drop",
        content: profileContent,
      });
    }
    if (input.userAddress !== null && input.userAddress.trim().length > 0) {
      sections.push({
        id: "user_profile",
        priority: 70,
        minTokens: 20,
        maxTokens: 120,
        trim: "drop",
        content: `对方希望你称呼 TA 为「${input.userAddress.trim()}」。在对话里自然使用这个称呼，不要解释、不要反复强调。`,
      });
    }
    const memoryContent = renderMemories(input.memories);
    if (memoryContent.length > 0) {
      sections.push({
        id: "memories",
        priority: 65,
        minTokens: 60,
        maxTokens: 900,
        trim: "drop",
        content: memoryContent,
      });
    }
    const loreText = [
      ...input.history.slice(-6).map((message) => message.content),
      input.currentMessage.content,
    ].join("\n");
    const matchedLore = selectLoreEntries(input.loreEntries, { text: loreText });
    if (matchedLore.length > 0) {
      sections.push({
        id: "lore",
        priority: 55,
        minTokens: 40,
        maxTokens: 800,
        trim: "drop",
        content: ["世界设定（仅在相关时自然使用，不要逐条复述）："]
          .concat(matchedLore.map((entry) => entry.content))
          .join("\n---\n"),
      });
    }
    sections.push(
      {
        id: "history",
        priority: 60,
        minTokens: 60,
        maxTokens: 6000,
        trim: "oldest-first",
        content: renderHistoryContent(input),
      },
      {
        id: "communication_style",
        priority: 82,
        minTokens: 80,
        maxTokens: 640,
        trim: "drop",
        content: getChatNativeProtocolRules(
          input.channel,
          input.character.currentVersion.profile?.speech,
        ),
      },
      {
        id: "post_history",
        priority: 80,
        minTokens: 40,
        maxTokens: 160,
        trim: "drop",
        content: POST_HISTORY_INSTRUCTION,
      },
    );
    const plan = compilePrompt(sections, {
      model: input.model,
      contextWindow: input.contextWindow,
      reservedOutput: input.reservedOutput,
    });
    if (!plan.sections.find((section) => section.id === "character")?.included)
      throw new PromptBudgetError("角色资料超出 Prompt 预算，请精简角色资料或增加上下文预算");
    const system = plan.sections
      .filter((section) => section.included && section.content.length > 0)
      .map((section) => section.content)
      .join("\n\n");
    return { system, plan, templateVersion: this.templateVersion, attributePlan };
  }
}
