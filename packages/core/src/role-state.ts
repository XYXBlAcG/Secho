import { EMPTY_ROLE_STATE, type RoleState } from "@secho/contracts";
import type { Message } from "./entities.ts";

export function inheritedRoleState(path: readonly Message[]): RoleState {
  const previous = [...path].reverse().find((message) => message.roleState != null)?.roleState;
  if (!previous) return structuredClone(EMPTY_ROLE_STATE);
  return {
    intentions: previous.intentions
      .filter((item) => item.remainingTurns > 1)
      .map((item) => ({ ...item, remainingTurns: item.remainingTurns - 1 })),
    topics: previous.topics
      .filter((item) => item.remainingTurns > 1)
      .map((item) => ({ ...item, remainingTurns: item.remainingTurns - 1 })),
  };
}

export function groundRoleState(state: RoleState, path: readonly Message[]): RoleState {
  const ground = (items: RoleState["topics"]) =>
    items.flatMap((item) => {
      const index = path.findIndex(
        (message) => message.id === item.sourceMessageId && message.senderType === "user",
      );
      if (index < 0) return [];
      const elapsed = path
        .slice(index + 1)
        .filter(
          (message) => message.senderType === "character" || message.roleState != null,
        ).length;
      const remainingTurns = Math.min(item.remainingTurns, 4 - elapsed);
      return remainingTurns > 0 ? [{ ...item, remainingTurns }] : [];
    });
  return { intentions: ground(state.intentions), topics: ground(state.topics) };
}
