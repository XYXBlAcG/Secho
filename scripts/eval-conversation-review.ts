import { z } from "zod";
import { VOICE_EVIDENCE } from "./character-dialogue-scenarios.ts";
import { EVAL_MODEL, type BudgetedEvalProvider } from "./eval-usage-budget.ts";
import type { EvalState } from "./eval-chat-naturalness.ts";

export async function reviewConversationRevisions(
  state: EvalState,
  provider: BudgetedEvalProvider,
  persist: () => Promise<void>,
): Promise<void> {
  if (state.turnReview) throw new Error("该轮评审已经存在");
  const mapping = { A: "turns-before", B: "turns-refined" };
  const packet = Object.entries(VOICE_EVIDENCE).map(([character, evidence]) => ({
    character,
    evidence,
    variants: Object.entries(mapping).map(([variant, stage]) => ({
      variant,
      turns: state.sessions
        .find((session) => session.stage === stage && session.character === character)
        ?.turns.map((turn) => ({
          userMessages: turn.inputBatch?.map((message) => message.content) ?? [turn.user],
          reply: turn.publicText ?? turn.raw,
          silent: turn.silent ?? false,
        })),
    })),
    continuation: state.sessions
      .find((session) => session.stage === "turns-resume" && session.character === character)
      ?.turns.at(-1)?.publicText,
  }));
  const request = {
    model: EVAL_MODEL,
    temperature: 0.1,
    maxOutputTokens: 1800,
    system:
      "评价两个匿名版本的中文角色聊天。只根据给出的原作语言观察和实际台词判断，区分说话顺口与人物辨识度。杏菜是吃货，话题转吃饭正常；黑仪与阿良良木已交往，刻薄、措辞游戏和直接亲近都成立。不要把温柔、短句或少标点自动当成进步。末条先不用回时的空回复是有意等待。两版本前三轮可比较，continuation仅用于辨识度观察，不作配对分数。指出套话、复述、解释动机、OOC和漂移的具体证据，样本不足就明确说。返回JSON：{characters:[{character,preferred:'A'|'B'|'mixed',naturalness:{A:1至5,B:1至5},voice:{A:1至5,B:1至5},ooc:[{variant:'A'|'B',turn:1至3,reason}],drift:[{variant:'A'|'B',turn:1至3,reason}],reason,limitations}]}。不能输出Markdown。",
    messages: [{ role: "user" as const, content: JSON.stringify(packet) }],
  };
  const rating = z.object({ A: z.number().int().min(1).max(5), B: z.number().int().min(1).max(5) });
  const finding = z.object({
    variant: z.enum(["A", "B"]),
    turn: z.number().int().min(1).max(3),
    reason: z.string(),
  });
  const schema = z.object({
    characters: z
      .array(
        z.object({
          character: z.string(),
          preferred: z.enum(["A", "B", "mixed"]),
          naturalness: rating,
          voice: rating,
          ooc: z.array(finding),
          drift: z.array(finding),
          reason: z.string(),
          limitations: z.string(),
        }),
      )
      .length(2),
  });
  provider.label = "judge/conversation-turns";
  const result = await provider.generateText(request);
  state.turnReview = {
    mapping,
    request,
    raw: result.text,
    assessment: schema.parse(JSON.parse(result.text)),
    usage: result.usage,
  };
  await persist();
  console.log(JSON.stringify(state.turnReview));
}
