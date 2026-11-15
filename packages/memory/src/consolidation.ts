import type { MemoryKind } from "@secho/contracts";
import type { Memory, Message } from "@secho/core";

export const CONSOLIDATION_EXTRACTOR_VERSION = "m2-consolidate-v1";

export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  fact: "事实",
  preference: "偏好",
  boundary: "边界",
  episode: "事件",
  summary: "摘要",
  promise: "承诺",
  relationship_event: "关系事件",
};

const SENDER_LABELS: Record<Message["senderType"], string> = {
  user: "用户",
  character: "角色",
  system: "系统",
};

const CODE_FENCE_START = /^```[^\n]*\n?/u;
const CODE_FENCE_END = /\n?```\s*$/u;

export function formatConversationTranscript(messages: Message[]): string {
  return messages
    .map((message) => `${SENDER_LABELS[message.senderType]}：${message.content}`)
    .join("\n");
}

export function formatMemoryLines(memories: Memory[]): string {
  return memories
    .map((memory) => `- ${MEMORY_KIND_LABELS[memory.kind]}：${memory.content}`)
    .join("\n");
}

export function cleanLlmText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  const withoutFence = trimmed.startsWith("```")
    ? trimmed.replace(CODE_FENCE_START, "").replace(CODE_FENCE_END, "").trim()
    : trimmed;
  if (!withoutFence) throw new Error("模型输出为空");
  const characters = Array.from(withoutFence);
  if (characters.length <= maxChars) return withoutFence;
  return characters.slice(0, maxChars).join("").trim();
}
