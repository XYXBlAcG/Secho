import {
  estimateLlmInputTokens,
  LlmError,
  type GeneratedImageDto,
  type GenerationTrace,
  type LlmMessage,
  type LlmRequest,
  type LlmUsage,
  type LlmTextResult,
  type WebSource,
} from "@secho/contracts";
import type { ChatToolContext, ChatTools, LlmRuntime } from "./ports.ts";

export interface ChatGenerationInput {
  ownerId: string;
  runtime: LlmRuntime;
  request: LlmRequest;
  toolContext: ChatToolContext;
  contextWindow: number;
  onTrace: (item: GenerationTrace) => Promise<void>;
}
export interface ChatGenerationResult {
  text: string;
  deltas: string[];
  usage: LlmUsage;
  sources: WebSource[];
  media: GeneratedImageDto[];
}

export class ChatGenerationService {
  private readonly tools: ChatTools;
  constructor(tools: ChatTools) {
    this.tools = tools;
  }

  async generate(input: ChatGenerationInput): Promise<ChatGenerationResult> {
    const definitions = await this.tools.definitions(input.ownerId);
    const messages: LlmMessage[] = structuredClone(input.request.messages);
    const sources = new Map<string, WebSource>();
    const media = new Map<string, GeneratedImageDto>();
    const total: LlmUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, latencyMs: 0 };
    let executions = 0;
    for (let step = 0; step < 4; step++) {
      input.request.signal?.throwIfAborted();
      const request: LlmRequest = { ...input.request, messages };
      delete request.tools;
      if (definitions.length && executions < 3 && step < 3) request.tools = definitions;
      if (estimateLlmInputTokens(request) + (request.maxOutputTokens ?? 0) > input.contextWindow)
        throw new LlmError("检索与图片上下文超出预算", "invalid-output");
      let text = "";
      const deltas: string[] = [];
      let usage: LlmUsage | undefined;
      let calls: NonNullable<LlmTextResult["toolCalls"]> = [];
      let failure: unknown;
      try {
        if (input.runtime.provider.streamText) {
          const stream = await input.runtime.provider.streamText(request);
          try {
            for await (const delta of stream.textStream) {
              text += delta;
              deltas.push(delta);
            }
          } finally {
            usage = await stream.usage;
          }
          calls = (await stream.toolCalls) ?? [];
        } else {
          const result = await input.runtime.provider.generateText(request);
          text = result.text;
          deltas.push(text);
          usage = result.usage;
          calls = result.toolCalls ?? [];
        }
      } catch (error) {
        failure = error;
      }
      usage ??= {
        inputTokens: estimateLlmInputTokens(request),
        outputTokens: request.maxOutputTokens ?? 0,
        totalTokens: estimateLlmInputTokens(request) + (request.maxOutputTokens ?? 0),
        latencyMs: 0,
        estimated: true,
      };
      total.inputTokens += usage.inputTokens;
      total.outputTokens += usage.outputTokens;
      total.totalTokens += usage.totalTokens;
      total.latencyMs += usage.latencyMs;
      total.estimated = Boolean(total.estimated || usage.estimated);
      await input.onTrace({
        kind: "model",
        step,
        text,
        toolCalls: calls,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        latencyMs: usage.latencyMs,
        estimated: usage.estimated ?? false,
        error: failure ? "模型调用失败" : null,
      });
      if (failure instanceof Error) throw failure;
      if (failure) throw new Error("模型调用失败", { cause: failure });
      input.request.signal?.throwIfAborted();
      if (!calls.length)
        return {
          text,
          deltas,
          usage: total,
          sources: [...sources.values()],
          media: [...media.values()],
        };
      if (step === 3 || executions >= 3) throw new LlmError("已达到本轮查询上限", "invalid-output");
      messages.push({ role: "assistant", content: text, toolCalls: calls });
      for (const call of calls) {
        const result =
          executions < 3 && definitions.some((tool) => tool.name === call.name)
            ? await this.tools.execute(input.ownerId, call, {
                context: input.toolContext,
                ...(input.request.signal ? { signal: input.request.signal } : {}),
              })
            : {
                text: "工具不可用或已达到查询上限，请根据已有证据回答。",
                sources: [],
                isError: true,
              };
        executions++;
        for (const source of result.sources) sources.set(source.url, source);
        for (const image of result.media ?? []) media.set(image.id, image);
        const output = result.text.slice(0, 14000);
        await input.onTrace({
          kind: "tool",
          name: call.name,
          arguments: call.arguments,
          output,
          sources: result.sources,
          isError: result.isError,
        });
        messages.push({
          role: "tool",
          toolCallId: call.id,
          content: JSON.stringify({
            text: output,
            sources: result.sources,
            isError: result.isError,
          }),
        });
      }
    }
    throw new LlmError("未取得可发送的回复", "invalid-output");
  }
}
