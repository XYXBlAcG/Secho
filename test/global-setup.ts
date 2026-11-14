import { loadEnvironment } from "@chatbot/config";
import { runMigrations } from "@chatbot/db";

export default async function setup(): Promise<void> {
  loadEnvironment();
  const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!databaseUrl)
    throw new Error("集成测试需要 TEST_DATABASE_URL 或 DATABASE_URL 指向真实 Postgres");
  await runMigrations(databaseUrl);
}
