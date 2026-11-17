import { z } from "zod";

export const deferredThoughtSchema = z.object({
  text: z.string().trim().min(1).max(160),
  sourceMessageId: z.string().min(1).max(100),
  remainingTurns: z.number().int().min(1).max(4),
});
export const roleStateSchema = z.object({
  intentions: z.array(deferredThoughtSchema).max(2),
  topics: z.array(deferredThoughtSchema).max(2),
});
export type RoleState = z.infer<typeof roleStateSchema>;
export const EMPTY_ROLE_STATE: RoleState = { intentions: [], topics: [] };

export function parseRoleReply(raw: string): {
  text: string;
  wait: boolean;
  state: RoleState | null;
} {
  const stateMatch = raw.match(/<secho:state>([\s\S]*?)<\/secho:state>\s*$/u);
  const body = (stateMatch ? raw.slice(0, stateMatch.index) : raw).trim();
  if (body.includes("<secho:state") || body.includes("</secho:state"))
    throw new Error("角色状态协议不完整");
  const state = stateMatch ? roleStateSchema.parse(JSON.parse(stateMatch[1]!)) : null;
  const wait = body === "<secho:wait>";
  if (!wait && body.includes("<secho:wait")) throw new Error("等待不能附带公开台词");
  return { text: wait ? "" : body, wait, state };
}
