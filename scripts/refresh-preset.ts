import { loadConfig } from "@secho/config";
import { createDatabase } from "@secho/db";
import { characterPresets } from "../apps/server/src/presets/index.ts";

const PRESETS = characterPresets;

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const emailFilter = process.env.PRESET_REFRESH_EMAIL?.trim().toLowerCase() ?? null;

try {
  for (const preset of PRESETS) {
    const rows = await database.pool.query<{
      id: string;
      owner_id: string;
      current_version_id: string;
    }>(
      `select c.id, c.owner_id, c.current_version_id
         from characters c
         join character_versions v on v.id = c.current_version_id
         join users u on u.id = c.owner_id
        where v.source_card->>'preset' = $1
          and ($2::text is null or lower(u.email) = $2)`,
      [preset.id, emailFilter],
    );
    for (const row of rows.rows) {
      await database.pool.query(
        `update character_versions
            set core = $1::jsonb,
                profile = $2::jsonb,
                attribute_weights = $3::jsonb
          where id = $4`,
        [
          JSON.stringify(preset.core),
          preset.profile === undefined || preset.profile === null
            ? null
            : JSON.stringify(preset.profile),
          JSON.stringify(preset.attributeWeights),
          row.current_version_id,
        ],
      );
      if (preset.defaultAddress !== null)
        await database.pool.query(
          `insert into user_character_addresses (user_id, character_id, address, updated_at)
           values ($1, $2, $3, now())
           on conflict (user_id, character_id)
           do update set address = excluded.address, updated_at = excluded.updated_at`,
          [row.owner_id, row.id, preset.defaultAddress],
        );
      console.log(`已刷新 ${preset.name}：${row.id}（称呼：${preset.defaultAddress ?? "默认"}）`);
    }
    console.log(`${preset.id}：刷新 ${rows.rowCount ?? 0} 个角色`);
  }
} finally {
  await database.pool.end();
}
