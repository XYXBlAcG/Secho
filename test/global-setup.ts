import { loadEnvironment } from "@secho/config";
import { runMigrations } from "@secho/db";
import { resolveTestDatabaseUrl } from "./database-safety.ts";

export default async function setup(): Promise<void> {
  loadEnvironment();
  const databaseUrl = resolveTestDatabaseUrl(process.env);
  await runMigrations(databaseUrl);
}
