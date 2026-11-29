import { generateImageToolInputSchema, type LlmTool, type LlmToolCall } from "@secho/contracts";
import { z } from "zod";
import type { MediaGenerationService } from "./media-generation-service.ts";
import type {
  ChatToolExecution,
  ChatToolOutput,
  ChatToolProvider,
  MediaProviderConfigRepository,
} from "./ports.ts";

export const GENERATE_IMAGE_TOOL_NAME = "generate_image";

const DEFINITION: LlmTool = {
  name: GENERATE_IMAGE_TOOL_NAME,
  description:
    "生成一张角色本人的照片发给用户。当用户在聊天中希望看到角色现在的样子、自拍、所在场景或某个画面时调用。scene 用一句中文描述想拍的画面（人物、地点、氛围），不要写画风或技术参数。",
  parameters: z.toJSONSchema(generateImageToolInputSchema),
};

const SUCCESS_HINT =
  "照片已经发给对方。回复时用一句自然的话带到刚发的照片，不要描述画面细节，不要写括号动作。";
const FAILURE_HINT = "照片这次没拍成。用一句自然的话带过，不要解释系统原因或生成过程。";

export interface MediaImageToolDependencies {
  mediaGeneration: MediaGenerationService;
  mediaProviders: MediaProviderConfigRepository;
}

export class MediaImageTool implements ChatToolProvider {
  private readonly deps: MediaImageToolDependencies;

  constructor(deps: MediaImageToolDependencies) {
    this.deps = deps;
  }

  async definitions(ownerId: string): Promise<LlmTool[]> {
    const providers = await this.deps.mediaProviders.listByUser(ownerId);
    return providers.length === 0 ? [] : [structuredClone(DEFINITION)];
  }

  async execute(
    ownerId: string,
    call: LlmToolCall,
    execution: ChatToolExecution,
  ): Promise<ChatToolOutput | null> {
    if (call.name !== GENERATE_IMAGE_TOOL_NAME) return null;
    try {
      const input = generateImageToolInputSchema.parse(JSON.parse(call.arguments));
      const image = await this.deps.mediaGeneration.generateImage(
        ownerId,
        execution.context.characterId,
        { kind: "image", scene: input.scene },
      );
      return { text: SUCCESS_HINT, sources: [], isError: false, media: [image] };
    } catch (error) {
      if (execution.signal?.aborted) throw error;
      return { text: FAILURE_HINT, sources: [], isError: true };
    }
  }
}
