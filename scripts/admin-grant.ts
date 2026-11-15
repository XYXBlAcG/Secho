import { loadEnvironment } from "@secho/config";
import { createDatabase } from "@secho/db";

async function main(): Promise<void> {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (email.length === 0) throw new Error("用法：pnpm admin:grant <email>");
  loadEnvironment();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("未配置 DATABASE_URL");
  const database = createDatabase(databaseUrl);
  try {
    const result = await database.pool.query<{ email: string; role: string }>(
      "update users set role = 'admin', updated_at = now() where lower(email) = $1 returning email, role",
      [email],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error(`未找到用户：${email}`);
    console.log(`已将 ${row.email} 的角色设为 ${row.role}`);
  } finally {
    await database.pool.end();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "管理员授权失败");
  process.exitCode = 1;
}
