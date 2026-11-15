import type { DatabaseHandle } from "@secho/db";

export async function promoteConfiguredAdmins(
  pool: DatabaseHandle["pool"],
  adminEmails: string[],
): Promise<number> {
  if (adminEmails.length === 0) return 0;
  const result = await pool.query(
    `update users
       set role = 'admin', updated_at = now()
     where lower(email) = any($1::text[]) and role <> 'admin'`,
    [adminEmails],
  );
  return result.rowCount ?? 0;
}
