export interface TestDatabaseEnv {
  TEST_DATABASE_URL?: string | undefined;
  DATABASE_URL?: string | undefined;
}

const POSTGRES_PROTOCOLS = new Set(["postgres:", "postgresql:"]);
const DEFAULT_POSTGRES_PORT = "5432";

function parseDatabaseUrl(raw: string, variable: string): URL {
  try {
    return new URL(raw);
  } catch {
    throw new Error(`${variable} 不是合法的数据库连接 URL：${raw}`);
  }
}

function readDatabaseName(url: URL): string {
  return url.pathname.replace(/^\//, "");
}

function readPort(url: URL): string {
  return url.port === "" ? DEFAULT_POSTGRES_PORT : url.port;
}

function pointsToSameDatabase(left: URL, right: URL): boolean {
  return (
    readDatabaseName(left) === readDatabaseName(right) &&
    left.hostname === right.hostname &&
    readPort(left) === readPort(right)
  );
}

export function resolveTestDatabaseUrl(env: TestDatabaseEnv): string {
  const raw = env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error("集成测试必须设置 TEST_DATABASE_URL，禁止使用 DATABASE_URL");

  const url = parseDatabaseUrl(raw, "TEST_DATABASE_URL");
  if (!POSTGRES_PROTOCOLS.has(url.protocol))
    throw new Error(`TEST_DATABASE_URL 协议必须是 postgres 或 postgresql，当前为 ${url.protocol}`);

  const databaseName = readDatabaseName(url);
  if (databaseName.length === 0) throw new Error("TEST_DATABASE_URL 必须包含数据库名");
  if (!databaseName.endsWith("_test"))
    throw new Error(`测试数据库名必须以 _test 结尾，当前为 ${databaseName}`);

  const businessRaw = env.DATABASE_URL?.trim();
  if (businessRaw) {
    const business = parseDatabaseUrl(businessRaw, "DATABASE_URL");
    if (pointsToSameDatabase(url, business))
      throw new Error(
        `TEST_DATABASE_URL 与 DATABASE_URL 指向同一个数据库（${url.hostname || "localhost"}:${readPort(url)}/${databaseName}），禁止对业务库运行集成测试`,
      );
  }
  return raw;
}
