import {
  dialoguePolicySchema,
  estimateLlmInputTokens,
  LlmError,
  SPEECH_ACT_LABELS,
} from "@secho/contracts";
import type {
  ChatMode,
  DialoguePolicy,
  GenerationTrace,
  LlmRequest,
  LlmUsage,
} from "@secho/contracts";
import type { CharacterRecord, Message, RelationshipState } from "./entities.ts";
import type { Clock, LlmProviderResolver } from "./ports.ts";

export interface DialoguePolicyPlanInput {
  ownerId: string;
  conversationId: string;
  character: CharacterRecord;
  mode: ChatMode;
  relationship: RelationshipState | null;
  history: Message[];
  currentMessages: Message[];
  signal?: AbortSignal;
}

export interface DialoguePolicyPlanResult {
  policy: DialoguePolicy;
  usage: LlmUsage;
  trace: GenerationTrace;
}

export interface DialoguePolicyPlannerDependencies {
  llmResolver: LlmProviderResolver;
  clock: Clock;
  historyLimit?: number;
}

const DEFAULT_HISTORY_LIMIT = 6;
const MAX_PLAN_OUTPUT_TOKENS = 320;

const RELATIONSHIP_STAGE_LABELS: Record<RelationshipState["stage"], string> = {
  stranger: "初识",
  acquaintance: "有来有往",
  familiar: "熟悉",
  close: "亲近",
  bonded: "长期默契",
};

const RELATIONSHIP_INTENT_LABELS: Record<RelationshipState["intent"], string> = {
  friend: "朋友",
  romantic: "恋爱关系",
  mentor: "导师",
  colleague: "同事",
  rival: "对手",
};

const PLANNER_SYSTEM_PROMPT = [
  "你是角色对话的策略规划器。先读语境，再为角色这一轮选择一个回应方式，只输出 JSON，不要输出 Markdown 或解释。",
  "只判断这句话可能承担的作用，不公开解释用户心理，不把推测写成事实；依据不足时少选或留空。",
  `speechActs 取值：${Object.keys(SPEECH_ACT_LABELS).join("、")}。`,
  '输出格式：{"speechActs":[],"evidenceMessageIds":[],"strategyId":null,"register":null,"sayIntention":null,"factRefs":[]}',
  "strategyId 只能从给定的人物的策略列表里选，或用 null；evidenceMessageIds 只能使用给定的输入消息 id；register 80 字以内；sayIntention 表示这轮是否把心意直接说出口；factRefs 最多 3 条，只列必须引用的事实。",
].join("\n");

function renderPragmatics(character: CharacterRecord): unknown {
  const pragmatics = character.currentVersion.profile?.pragmatics;
  if (pragmatics === undefined) return null;
  return {
    register: pragmatics.register,
    strategies: pragmatics.strategies.map((strategy) => ({
      id: strategy.id,
      when: strategy.when,
    })),
    rhetoric: pragmatics.rhetoric,
    repair: pragmatics.repair,
  };
}

function renderMessage(message: Message): {
  id: string;
  speaker: "user" | "character";
  text: string;
} {
  return {
    id: message.id,
    speaker: message.senderType === "user" ? "user" : "character",
    text: message.content,
  };
}

export class DialoguePolicyPlanner {
  private readonly deps: DialoguePolicyPlannerDependencies;

  constructor(deps: DialoguePolicyPlannerDependencies) {
    this.deps = deps;
  }

  async plan(input: DialoguePolicyPlanInput): Promise<DialoguePolicyPlanResult> {
    const runtime = await this.deps.llmResolver.resolve(input.ownerId, input.conversationId);
    const historyLimit = this.deps.historyLimit ?? DEFAULT_HISTORY_LIMIT;
    const packets = {
      mode: input.mode,
      character: {
        name: input.character.name,
        nickname: input.character.nickname,
        personality: input.character.currentVersion.core.personality,
        speechStyle: input.character.currentVersion.profile?.speechStyle,
        pragmatics: renderPragmatics(input.character),
      },
      relationship:
        input.relationship === null
          ? null
          : {
              stage: RELATIONSHIP_STAGE_LABELS[input.relationship.stage],
              intent: RELATIONSHIP_INTENT_LABELS[input.relationship.intent],
            },
      history: input.history.slice(-historyLimit).map(renderMessage),
      currentMessages: input.currentMessages.map(renderMessage),
    };
    const request: LlmRequest = {
      model: runtime.model,
      system: PLANNER_SYSTEM_PROMPT,
      messages: [{ role: "user", content: JSON.stringify(packets) }],
      temperature: 0.2,
      maxOutputTokens: MAX_PLAN_OUTPUT_TOKENS,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    };
    const result = await runtime.provider.generateText(request);
    const parsed = parsePolicyJson(result.text);
    const strategyIds = new Set(
      (input.character.currentVersion.profile?.pragmatics?.strategies ?? []).map(
        (strategy) => strategy.id,
      ),
    );
    if (parsed.strategyId !== null && !strategyIds.has(parsed.strategyId))
      throw new LlmError("策略规划结果引用了不存在的策略", "invalid-output");
    const allowedMessageIds = new Set(
      [...input.history, ...input.currentMessages].map((message) => message.id),
    );
    if (parsed.evidenceMessageIds.some((id) => !allowedMessageIds.has(id)))
      throw new LlmError("策略规划结果引用了不存在的消息", "invalid-output");
    const usage: LlmUsage = result.usage ?? {
      inputTokens: estimateLlmInputTokens(request),
      outputTokens: MAX_PLAN_OUTPUT_TOKENS,
      totalTokens: estimateLlmInputTokens(request) + MAX_PLAN_OUTPUT_TOKENS,
      latencyMs: 0,
      estimated: true,
    };
    return {
      policy: parsed,
      usage,
      trace: {
        kind: "policy",
        text: result.text,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        latencyMs: usage.latencyMs,
        estimated: usage.estimated ?? false,
        error: null,
      },
    };
  }
}

function parsePolicyJson(text: string): DialoguePolicy {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new LlmError("策略规划结果不是 JSON", "invalid-output");
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new LlmError("策略规划结果不是合法 JSON", "invalid-output");
  }
  const parsed = dialoguePolicySchema.safeParse(value);
  if (!parsed.success) throw new LlmError("策略规划结果结构无效", "invalid-output");
  return parsed.data;
}
