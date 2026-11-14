import { LlmError, estimateTokens } from "@chatbot/contracts";
import type {
  LlmProvider,
  LlmRequest,
  LlmStreamResult,
  LlmTextResult,
  LlmUsage,
} from "@chatbot/contracts";

const STREAM_CHUNK_SIZE = 3;

export class FakeLlmProvider implements LlmProvider {
  async generateText(request: LlmRequest): Promise<LlmTextResult> {
    const startedAt = Date.now();
    const lastUserMessage = request.messages.findLast((message) => message.role === "user");
    const text = `（演示模式）我听见你说：“${lastUserMessage?.content ?? ""}”。`;
    const inputTokens =
      estimateTokens(request.system ?? "") +
      request.messages.reduce((total, message) => total + estimateTokens(message.content), 0);
    const outputTokens = estimateTokens(text);
    const usage: LlmUsage = {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      latencyMs: Date.now() - startedAt,
      estimated: true,
    };
    return { text, usage };
  }

  generateObject: LlmProvider["generateObject"] = async () => {
    throw new LlmError("fake provider 不支持 generateObject", "invalid-output");
  };

  async streamText(request: LlmRequest): Promise<LlmStreamResult> {
    const result = await this.generateText(request);
    const characters = Array.from(result.text);
    return {
      textStream: (async function* () {
        for (let index = 0; index < characters.length; index += STREAM_CHUNK_SIZE)
          yield characters.slice(index, index + STREAM_CHUNK_SIZE).join("");
      })(),
      usage: Promise.resolve(result.usage),
    };
  }
}
