import type {
  LlmProvider,
  LlmRequest,
  LlmTextResult,
  LlmUsage,
} from "../packages/contracts/src/index.ts";

export const EVAL_MODEL = "deepseek-v4.1-flash";
export const EVAL_LIMITS = { calls: 160, tokens: 600_000 };

export interface EvalCall {
  label: string;
  model: string;
  maxOutputTokens?: number;
  temperature?: number;
  status: "reserved" | "completed" | "failed";
  reservedTokens: number;
  usage?: LlmUsage;
  error?: string;
  text?: string;
  toolCalls?: LlmTextResult["toolCalls"];
  transport?: {
    model?: string | undefined;
    finishReason?: string | null | undefined;
    usage: LlmUsage;
    emptyContent: boolean;
  };
}

export interface EvalLedger {
  calls: EvalCall[];
  halted: boolean;
  recoveries?: Array<{ at: string; reason: string; retainedTokens: number }>;
}

export class BudgetedEvalProvider implements LlmProvider {
  private readonly provider: LlmProvider;
  private readonly ledger: EvalLedger;
  private readonly persist: () => Promise<void>;
  private readonly limits: typeof EVAL_LIMITS;
  label = "";

  constructor(
    provider: LlmProvider,
    ledger: EvalLedger,
    persist: () => Promise<void>,
    limits = EVAL_LIMITS,
  ) {
    this.provider = provider;
    this.ledger = ledger;
    this.persist = persist;
    this.limits = limits;
  }

  get chargedTokens(): number {
    return this.ledger.calls.reduce(
      (total, call) => total + (call.usage?.totalTokens ?? call.reservedTokens),
      0,
    );
  }

  async generateText(request: LlmRequest): Promise<LlmTextResult> {
    if (this.ledger.halted || this.ledger.calls.some((call) => call.status === "reserved"))
      throw new Error("评测已停止：有未结算或不可靠的请求");
    if (request.model !== EVAL_MODEL) throw new Error("评测模型必须是 deepseek-v4.1-flash");
    if (!Number.isInteger(request.maxOutputTokens) || request.maxOutputTokens! <= 0)
      throw new Error("必须明确输出 token 上限");
    if (
      this.label.startsWith("judge/") &&
      this.ledger.calls.filter((call) => call.label.startsWith("judge/")).length >= 16
    )
      throw new Error("评审调用上限为 16 次");
    const reservedTokens =
      Buffer.byteLength(
        JSON.stringify({ system: request.system, messages: request.messages }),
        "utf8",
      ) +
      4096 +
      request.maxOutputTokens!;
    if (
      this.ledger.calls.length >= this.limits.calls ||
      this.chargedTokens + reservedTokens > this.limits.tokens
    )
      throw new Error("评测调用或 token 上限不足以预留下一次请求");
    const call: EvalCall = {
      label: this.label,
      model: EVAL_MODEL,
      maxOutputTokens: request.maxOutputTokens!,
      ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
      status: "reserved",
      reservedTokens,
    };
    this.ledger.calls.push(call);
    await this.persist();
    try {
      const result = await this.provider.generateText(request);
      call.text = result.text;
      if (result.toolCalls?.length) call.toolCalls = result.toolCalls;
      const usage = result.usage;
      if (
        usage.estimated ||
        ![usage.inputTokens, usage.outputTokens, usage.totalTokens].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) ||
        usage.inputTokens <= 0 ||
        usage.totalTokens !== usage.inputTokens + usage.outputTokens ||
        usage.totalTokens > reservedTokens
      )
        throw new Error("Provider usage 缺失、不可靠或超出保守预留，停止追加请求");
      call.usage = usage;
      call.status = "completed";
      await this.persist();
      return result;
    } catch (error) {
      call.status = "failed";
      const observed = call.transport?.usage;
      if (
        observed &&
        [observed.inputTokens, observed.outputTokens, observed.totalTokens].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) &&
        observed.inputTokens > 0 &&
        observed.totalTokens === observed.inputTokens + observed.outputTokens &&
        observed.totalTokens <= call.reservedTokens
      )
        call.usage = observed;
      call.error = error instanceof Error ? error.message : String(error);
      this.ledger.halted = true;
      await this.persist();
      throw error;
    }
  }

  generateObject: LlmProvider["generateObject"] = async (request, schema) => {
    const result = await this.generateText(request);
    return { object: schema.parse(JSON.parse(result.text)), usage: result.usage };
  };
}
