import { describe, expect, it } from "vitest";
import { parseRoleReply } from "./role-state.ts";

describe("role reply protocol", () => {
  it("keeps private state out of speech and accepts intentional silence", () => {
    expect(
      parseRoleReply('晚点聊。<secho:state>{"intentions":[],"topics":[]}</secho:state>'),
    ).toEqual({ text: "晚点聊。", wait: false, state: { intentions: [], topics: [] } });
    expect(parseRoleReply("<secho:wait>").wait).toBe(true);
  });
  it("rejects partial, unbounded or mixed wait output", () => {
    expect(() => parseRoleReply("你好<secho:state>{")).toThrow();
    expect(() => parseRoleReply("你好<secho:wait>")).toThrow();
    expect(() =>
      parseRoleReply(
        '<secho:state>{"intentions":[{"text":"x","sourceMessageId":"a","remainingTurns":99}],"topics":[]}</secho:state>',
      ),
    ).toThrow();
  });
});
