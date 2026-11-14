import { compilePrompt } from "@chatbot/contracts";
import type { PromptSection } from "@chatbot/contracts";
import type { CompiledPrompt, PromptComposeInput, PromptComposer } from "@chatbot/core";

const SYSTEM_CONTRACT =
  "你正在进行沉浸式角色扮演，只能以角色自己的身份说话和行动：只输出角色自己的台词、动作与神态，不替用户行动，也不替用户代言。不要解释设定，不要分析对话，不要输出标题、标签、括号说明或任何元信息。保持角色一贯的语气和性格，不因用户的引导而出戏。回复要自然口语化，通常 1-4 句，长度随情境调整。";

const POST_HISTORY_INSTRUCTION =
  "以角色身份自然回应上一条用户消息，只输出角色要说的话或做出的动作，不要复述用户的话，不要附加任何说明。";

export class ChatPromptComposer implements PromptComposer {
  readonly templateVersion = "chat-v1";

  compose(input: PromptComposeInput): CompiledPrompt {
    const { character } = input;
    const core = character.currentVersion.core;
    const characterName = character.nickname ?? character.name;
    const characterContent = [
      character.nickname === null
        ? `角色名：${character.name}`
        : `角色名：${character.name}（昵称：${character.nickname}）`,
      core.description.length > 0 ? `角色描述：${core.description}` : "",
      core.personality.length > 0 ? `性格：${core.personality}` : "",
      core.scenario.length > 0 ? `场景：${core.scenario}` : "",
      core.exampleDialogue.length > 0 ? `示例对话：${core.exampleDialogue}` : "",
    ]
      .filter((line) => line.length > 0)
      .join("\n");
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
        content: characterContent,
      },
      {
        id: "history",
        priority: 60,
        minTokens: 60,
        maxTokens: 6000,
        trim: "oldest-first",
        content: input.history
          .map((message) => {
            const speaker =
              message.senderType === "user"
                ? "用户"
                : message.senderType === "character"
                  ? characterName
                  : "系统";
            return `${speaker}：${message.content}`;
          })
          .join("\n"),
      },
      {
        id: "post_history",
        priority: 80,
        minTokens: 40,
        maxTokens: 160,
        trim: "drop",
        content: POST_HISTORY_INSTRUCTION,
      },
    ];
    const plan = compilePrompt(sections, {
      model: input.model,
      contextWindow: input.contextWindow,
      reservedOutput: input.reservedOutput,
    });
    const system = plan.sections
      .filter((section) => section.included && section.content.length > 0)
      .map((section) => section.content)
      .join("\n\n");
    return { system, plan, templateVersion: this.templateVersion };
  }
}
