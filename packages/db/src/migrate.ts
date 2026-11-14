import { fileURLToPath, pathToFileURL } from "node:url";
import { loadEnvironment, parseConfig } from "@chatbot/config";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDatabase } from "./client.ts";

export async function runMigrations(databaseUrl: string): Promise<void> {
  const { db, pool } = createDatabase(databaseUrl);
  try {
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvironment();
  const config = parseConfig(process.env);
  await runMigrations(config.databaseUrl);
  process.stdout.write("数据库迁移完成\n");
}
