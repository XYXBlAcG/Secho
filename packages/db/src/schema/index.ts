import * as authSchema from "./auth.ts";
import * as characterSchema from "./characters.ts";
import * as conversationSchema from "./conversations.ts";

export * from "./auth.ts";
export * from "./characters.ts";
export * from "./conversations.ts";

export const schema = {
  ...authSchema,
  ...characterSchema,
  ...conversationSchema,
};
