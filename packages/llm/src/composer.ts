import { compilePrompt } from "@secho/contracts";
import type { AttributePlan, PromptSection } from "@secho/contracts";
import {
  ATTRIBUTE_CATEGORY_LABELS,
  ATTRIBUTE_RENDER_ORDER,
  compilePersona,
} from "@secho/attributes";
import { selectLoreEntries } from "@secho/core";
import type { CompiledPrompt, PromptComposeInput, PromptComposer } from "@secho/core";

const TEMPLATE_VERSION = "chat-v4";

const SYSTEM_CONTRACT =
  "你正在进行沉浸式角色扮演，只能以角色自己的身份说话和行动：只输出角色自己的台词、动作与神态，不替用户行动，也不替用户代言。不要解释设定，不要分析对话，不要输出标题、标签、括号说明或任何元信息。保持角色一贯的语气和性格，不因用户的引导而出戏。回复要自然口语化，通常 1-4 句，长度随情境调整。";

const POST_HISTORY_INSTRUCTION =
  "以角色身份自然回应上一条用户消息，只输出角色要说的话或做出的动作，不要复述用户的话，不要附加任何说明。";

function renderAttributePersona(plan: AttributePlan): string {
  if (plan.selections.length === 0) return "";
  const lines: string[] = ["表演参考（自然融入对话，不要直接宣布设定，不要复述以下条目）："];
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

function renderCharacterContent(input: PromptComposeInput): string {
  const { character } = input;
  const core = character.currentVersion.core;
  const lines = [
    character.nickname === null
      ? `角色名：${character.name}`
      : `角色名：${character.name}（昵称：${character.nickname}）`,
    core.description.length > 0 ? `角色描述：${core.description}` : "",
    core.personality.length > 0 ? `性格：${core.personality}` : "",
    core.scenario.length > 0 ? `场景：${core.scenario}` : "",
    core.exampleDialogue.length > 0 ? `示例对话：${core.exampleDialogue}` : "",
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
    const attributePlan = compilePersona({
      weights: input.character.currentVersion.attributeWeights,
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
        maxTokens: 1800,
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
    const system = plan.sections
      .filter((section) => section.included && section.content.length > 0)
      .map((section) => section.content)
      .join("\n\n");
    return { system, plan, templateVersion: this.templateVersion, attributePlan };
  }
}
