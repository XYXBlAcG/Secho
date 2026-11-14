import type { NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type { schema } from "./schema/index.ts";

type ChatbotSchema = typeof schema;

export type DbExecutor = PgDatabase<NodePgQueryResultHKT, ChatbotSchema>;
