import { describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl } from "./database-safety.ts";

const testUrl = "postgres://secho:secho@127.0.0.1:5432/secho_test";
const businessUrl = "postgres://secho:secho@127.0.0.1:5432/secho";
const missingMessage = "集成测试必须设置 TEST_DATABASE_URL，禁止使用 DATABASE_URL";

describe("resolveTestDatabaseUrl", () => {
  it("requires an explicit TEST_DATABASE_URL", () => {
    expect(() => resolveTestDatabaseUrl({})).toThrow(missingMessage);
    expect(() => resolveTestDatabaseUrl({ TEST_DATABASE_URL: "   " })).toThrow(missingMessage);
  });

  it("never falls back to DATABASE_URL", () => {
    expect(() => resolveTestDatabaseUrl({ DATABASE_URL: businessUrl })).toThrow(missingMessage);
  });

  it("returns valid postgres and postgresql urls", () => {
    expect(resolveTestDatabaseUrl({ TEST_DATABASE_URL: testUrl })).toBe(testUrl);
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgresql://secho:secho@127.0.0.1:5433/secho_test",
      }),
    ).toBe("postgresql://secho:secho@127.0.0.1:5433/secho_test");
  });

  it("trims surrounding whitespace and keeps connection options", () => {
    const url = `  ${testUrl}?sslmode=disable  `;
    expect(resolveTestDatabaseUrl({ TEST_DATABASE_URL: url })).toBe(`${testUrl}?sslmode=disable`);
  });

  it("rejects database urls that cannot be parsed", () => {
    expect(() => resolveTestDatabaseUrl({ TEST_DATABASE_URL: "not a url" })).toThrow(
      /TEST_DATABASE_URL 不是合法的数据库连接 URL/,
    );
  });

  it("rejects non postgres protocols", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "mysql://secho:secho@127.0.0.1:3306/secho_test",
      }),
    ).toThrow(/协议必须是 postgres 或 postgresql/);
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: "http://127.0.0.1/secho_test" }),
    ).toThrow(/协议必须是 postgres 或 postgresql/);
  });

  it("rejects urls without a database name", () => {
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: "postgres://127.0.0.1:5432" }),
    ).toThrow(/必须包含数据库名/);
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: "postgres://127.0.0.1:5432/" }),
    ).toThrow(/必须包含数据库名/);
  });

  it("rejects database names without the _test suffix", () => {
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: "postgres://127.0.0.1:5432/secho" }),
    ).toThrow(/_test 结尾/);
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: "postgres://127.0.0.1:5432/secho_test_backup" }),
    ).toThrow(/_test 结尾/);
  });

  it("rejects the business database even with implicit or different scheme spelling", () => {
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: testUrl, DATABASE_URL: testUrl }),
    ).toThrow(/指向同一个数据库/);
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgresql://secho:secho@127.0.0.1/secho_test",
        DATABASE_URL: "postgres://secho:secho@127.0.0.1:5432/secho_test",
      }),
    ).toThrow(/指向同一个数据库/);
  });

  it("allows a test database that differs from the business database", () => {
    expect(resolveTestDatabaseUrl({ TEST_DATABASE_URL: testUrl, DATABASE_URL: businessUrl })).toBe(
      testUrl,
    );
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgres://secho:secho@127.0.0.1:5432/other_test",
        DATABASE_URL: businessUrl,
      }),
    ).toBe("postgres://secho:secho@127.0.0.1:5432/other_test");
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgres://secho:secho@127.0.0.1:5434/secho_test",
        DATABASE_URL: businessUrl,
      }),
    ).toBe("postgres://secho:secho@127.0.0.1:5434/secho_test");
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgres://secho:secho@db:5432/secho_test",
        DATABASE_URL: businessUrl,
      }),
    ).toBe("postgres://secho:secho@db:5432/secho_test");
  });

  it("validates DATABASE_URL when it is set", () => {
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: testUrl, DATABASE_URL: "not a url" }),
    ).toThrow(/DATABASE_URL 不是合法的数据库连接 URL/);
  });
});
