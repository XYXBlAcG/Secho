import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenvFile } from "dotenv";
import { z } from "zod";

const logLevelSchema = z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]);
const llmProviderSchema = z.enum(["fake", "openai-compatible", "ollama"]);

const optionalText = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default("0.0.0.0"),
  LOG_LEVEL: logLevelSchema.default("info"),
  DATABASE_URL: z.string().min(1),
  TEST_DATABASE_URL: optionalText,
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  WEB_ORIGINS: z.string().default("http://localhost:5173"),
  LLM_PROVIDER: llmProviderSchema.default("fake"),
  LLM_BASE_URL: optionalText,
  LLM_API_KEY: optionalText,
  LLM_MODEL: z.string().min(1).default("deepseek-chat"),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  LLM_CONTEXT_WINDOW: z.coerce.number().int().positive().default(32768),
  LLM_RESERVED_OUTPUT: z.coerce.number().int().nonnegative().default(1024),
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(600),
  LLM_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.9),
  WEB_DIST_DIR: optionalText,
  APP_ENCRYPTION_KEY: optionalText,
});

export type LlmProviderName = z.infer<typeof llmProviderSchema>;

export interface LlmConfig {
  provider: LlmProviderName;
  baseUrl: string | null;
  apiKey: string | null;
  model: string;
  timeoutMs: number;
  contextWindow: number;
  reservedOutput: number;
  maxOutputTokens: number;
  temperature: number;
}

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  host: string;
  logLevel: z.infer<typeof logLevelSchema>;
  databaseUrl: string;
  testDatabaseUrl: string | null;
  betterAuthSecret: string;
  betterAuthUrl: string;
  webOrigins: string[];
  llm: LlmConfig;
  webDistDir: string | null;
  appEncryptionKey: string | null;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function findRepoRoot(
  startDirectory = path.dirname(fileURLToPath(import.meta.url)),
): string {
  let current = startDirectory;
  for (;;) {
    if (existsSync(path.join(current, "pnpm-workspace.yaml"))) return current;
    const parent = path.dirname(current);
    if (parent === current) throw new ConfigError("无法定位仓库根目录（缺少 pnpm-workspace.yaml）");
    current = parent;
  }
}

export function loadEnvironment(): void {
  const root = findRepoRoot();
  for (const name of [".env.local", ".env"]) {
    const file = path.join(root, name);
    if (existsSync(file)) loadDotenvFile({ path: file, quiet: true });
  }
}

export function parseConfig(environment: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`环境变量校验失败：${details}`);
  }
  const env = parsed.data;
  if (env.LLM_PROVIDER !== "fake" && !env.LLM_BASE_URL)
    throw new ConfigError("LLM_PROVIDER 非 fake 时必须配置 LLM_BASE_URL");
  if (env.LLM_PROVIDER === "openai-compatible" && !env.LLM_API_KEY)
    throw new ConfigError("LLM_PROVIDER=openai-compatible 时必须配置 LLM_API_KEY");
  if (env.LLM_RESERVED_OUTPUT >= env.LLM_CONTEXT_WINDOW)
    throw new ConfigError("LLM_RESERVED_OUTPUT 必须小于 LLM_CONTEXT_WINDOW");
  if (env.LLM_RESERVED_OUTPUT + env.LLM_MAX_OUTPUT_TOKENS > env.LLM_CONTEXT_WINDOW)
    throw new ConfigError(
      "LLM_RESERVED_OUTPUT + LLM_MAX_OUTPUT_TOKENS 不能超过 LLM_CONTEXT_WINDOW",
    );
  const webOrigins = env.WEB_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  if (webOrigins.length === 0) throw new ConfigError("WEB_ORIGINS 不能为空");
  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    host: env.HOST,
    logLevel: env.LOG_LEVEL,
    databaseUrl: env.DATABASE_URL,
    testDatabaseUrl: env.TEST_DATABASE_URL ?? null,
    betterAuthSecret: env.BETTER_AUTH_SECRET,
    betterAuthUrl: env.BETTER_AUTH_URL,
    webOrigins,
    llm: {
      provider: env.LLM_PROVIDER,
      baseUrl: env.LLM_BASE_URL ?? null,
      apiKey: env.LLM_API_KEY ?? null,
      model: env.LLM_MODEL,
      timeoutMs: env.LLM_TIMEOUT_MS,
      contextWindow: env.LLM_CONTEXT_WINDOW,
      reservedOutput: env.LLM_RESERVED_OUTPUT,
      maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
      temperature: env.LLM_TEMPERATURE,
    },
    webDistDir: env.WEB_DIST_DIR ?? null,
    appEncryptionKey: env.APP_ENCRYPTION_KEY ?? null,
  };
}

export function loadConfig(): AppConfig {
  loadEnvironment();
  return parseConfig(process.env);
}
