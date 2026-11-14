import { createIdGenerator } from "@chatbot/core";
import type { AppConfig } from "@chatbot/config";
import type { Database } from "@chatbot/db";
import { schema } from "@chatbot/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

export function createAuth(config: AppConfig, db: Database) {
  const ids = createIdGenerator();
  return betterAuth({
    baseURL: config.betterAuthUrl,
    secret: config.betterAuthSecret,
    trustedOrigins: config.webOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema,
      usePlural: true,
      transaction: true,
    }),
    emailAndPassword: { enabled: true },
    user: {
      additionalFields: {
        timezone: { type: "string", required: false, defaultValue: "UTC", input: true },
        locale: { type: "string", required: false, defaultValue: "zh-CN", input: true },
        role: { type: "string", required: false, defaultValue: "user", input: false },
      },
    },
    advanced: {
      database: { generateId: () => ids.next() },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
