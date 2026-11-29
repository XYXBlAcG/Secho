import type { LlmTool, LlmToolCall } from "@secho/contracts";
import type { ChatToolExecution, ChatToolOutput, ChatToolProvider, ChatTools } from "./ports.ts";

export class ChatToolRegistry implements ChatTools {
  private readonly providers: ChatToolProvider[];

  constructor(providers: ChatToolProvider[]) {
    this.providers = providers;
  }

  async definitions(ownerId: string): Promise<LlmTool[]> {
    const definitions = await Promise.all(
      this.providers.map((provider) => provider.definitions(ownerId)),
    );
    return definitions.flat();
  }

  async execute(
    ownerId: string,
    call: LlmToolCall,
    execution: ChatToolExecution,
  ): Promise<ChatToolOutput> {
    for (const provider of this.providers) {
      const result = await provider.execute(ownerId, call, execution);
      if (result !== null) return result;
    }
    return { text: "该工具不可用。", sources: [], isError: true };
  }
}
