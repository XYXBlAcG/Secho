import { z } from "zod";

export const dialoguePolicyModeSchema = z.enum(["direct", "inline", "planned"]);
export type DialoguePolicyMode = z.infer<typeof dialoguePolicyModeSchema>;

export const speechActSchema = z.enum([
  "tease",
  "probe",
  "provoke",
  "invite",
  "seek_intimacy",
  "ask_fact",
  "share_feeling",
  "compliment",
  "apologize",
  "boundary",
  "other",
]);
export type SpeechAct = z.infer<typeof speechActSchema>;

export const SPEECH_ACT_LABELS: Record<SpeechAct, string> = {
  tease: "调侃",
  probe: "试探",
  provoke: "挑衅",
  invite: "邀约",
  seek_intimacy: "求亲近",
  ask_fact: "求事实",
  share_feeling: "诉说感受",
  compliment: "夸奖",
  apologize: "道歉",
  boundary: "划界",
  other: "其他",
};

export const dialoguePolicySchema = z.object({
  speechActs: z.array(speechActSchema).max(3).default([]),
  evidenceMessageIds: z.array(z.string().max(100)).max(4).default([]),
  strategyId: z.string().max(40).nullable().default(null),
  register: z.string().max(80).nullable().default(null),
  sayIntention: z.boolean().nullable().default(null),
  factRefs: z.array(z.string().max(200)).max(3).default([]),
});
export type DialoguePolicy = z.infer<typeof dialoguePolicySchema>;

export const DIALOGUE_POLICY_OPEN_MARKER = "<secho:policy>";
export const DIALOGUE_POLICY_CLOSE_MARKER = "</secho:policy>";
const DIALOGUE_POLICY_BLOCK_PATTERN = /<secho:policy>([\s\S]*?)(<\/secho:policy>|$)/u;

export function extractDialoguePolicy(raw: string): {
  text: string;
  policy: DialoguePolicy | null;
} {
  const match = DIALOGUE_POLICY_BLOCK_PATTERN.exec(raw);
  if (!match) return { text: raw, policy: null };
  let policy: DialoguePolicy | null = null;
  if (match[2] === DIALOGUE_POLICY_CLOSE_MARKER) {
    try {
      const parsed = dialoguePolicySchema.safeParse(JSON.parse(match[1] ?? ""));
      if (parsed.success) policy = parsed.data;
    } catch {
      policy = null;
    }
  }
  const text = (raw.slice(0, match.index) + raw.slice(match.index + match[0].length)).trim();
  return { text, policy };
}

export function renderDialoguePolicyInstructions(strategyIds: readonly string[]): string {
  const strategyList = strategyIds.length > 0 ? strategyIds.join("、") : "无";
  return [
    "在本轮公开台词之后另起一行，输出一段内部策略摘要，格式：",
    `<secho:policy>{"speechActs":[],"evidenceMessageIds":[],"strategyId":null,"register":null,"sayIntention":null,"factRefs":[]}</secho:policy>`,
    `- speechActs：从 ${Object.keys(SPEECH_ACT_LABELS).join("、")} 中选至多 3 个，表示这句输入可能承担的作用；依据不足就少选。`,
    "- evidenceMessageIds：本轮依据的输入消息 id，最多 4 个。",
    `- strategyId：本轮选用的人物策略，只能取 ${strategyList} 之一或 null；没有合适策略就写 null。`,
    "- register：本轮语域，80 字以内。",
    "- sayIntention：本轮是否把心意直接说出口，true / false / null。",
    "- factRefs：本轮台词必须引用的事实，最多 3 条。",
    "策略摘要不会发给对方，不要写进公开台词，也不要解释自己用了哪条策略。",
  ].join("\n");
}

export function renderDialoguePolicySummary(policy: DialoguePolicy): string {
  const acts = policy.speechActs.map((act) => SPEECH_ACT_LABELS[act]).join("、");
  const lines = [
    "本轮内部策略（只用于选择回应方式，不要在公开台词中说出）：",
    `- 对这句话的理解：${acts || "依据不足，保留不确定性"}`,
    policy.strategyId === null
      ? "- 人物策略：本轮没有可套用的既有策略，按人物当下的目标自然回应。"
      : `- 人物策略：${policy.strategyId}`,
  ];
  if (policy.register !== null) lines.push(`- 语域：${policy.register}`);
  if (policy.sayIntention !== null)
    lines.push(`- 心意是否明说：${policy.sayIntention ? "可以说出口" : "留白或不直接说"}`);
  if (policy.factRefs.length > 0) lines.push(`- 必须引用的事实：${policy.factRefs.join("；")}`);
  return lines.join("\n");
}
