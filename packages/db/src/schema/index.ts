import * as capabilitySchema from "./chat-capabilities.ts";
import * as authSchema from "./auth.ts";
import * as characterSchema from "./characters.ts";
import * as conversationSchema from "./conversations.ts";
import * as evalSchema from "./eval.ts";
import * as llmProviderSchema from "./llm-providers.ts";
import * as mediaSchema from "./media.ts";
import * as memorySchema from "./memories.ts";
import * as proactiveSchema from "./proactive.ts";
import * as profileReviewSchema from "./profile-reviews.ts";
import * as relationshipSchema from "./relationships.ts";
import * as telegramSchema from "./telegram.ts";

export * from "./auth.ts";
export * from "./characters.ts";
export * from "./conversations.ts";
export * from "./llm-providers.ts";
export * from "./media.ts";
export * from "./memories.ts";
export * from "./proactive.ts";
export * from "./profile-reviews.ts";
export * from "./relationships.ts";
export * from "./telegram.ts";

export * from "./chat-capabilities.ts";
export * from "./eval.ts";

export const schema = {
  ...capabilitySchema,
  ...authSchema,
  ...characterSchema,
  ...conversationSchema,
  ...evalSchema,
  ...llmProviderSchema,
  ...mediaSchema,
  ...memorySchema,
  ...proactiveSchema,
  ...profileReviewSchema,
  ...relationshipSchema,
  ...telegramSchema,
};
