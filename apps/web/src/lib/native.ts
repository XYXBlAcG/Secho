import { splitChatReply } from "@secho/contracts";

export function displayAssistantText(raw: string): string {
  return splitChatReply(raw, { allowMultiple: false })[0] ?? "";
}

export function appendAssistantDelta(currentRaw: string, delta: string): string {
  return currentRaw + delta;
}
