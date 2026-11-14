import type { MemoryDto, MemoryKind, MemorySensitivity, UpdateMemoryInput } from "@secho/contracts";

export const MEMORY_KIND_ORDER: readonly MemoryKind[] = [
  "boundary",
  "preference",
  "fact",
  "promise",
  "relationship_event",
  "episode",
  "summary",
];

export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  boundary: "边界",
  preference: "偏好",
  fact: "事实",
  promise: "承诺",
  relationship_event: "关系",
  episode: "事件",
  summary: "摘要",
};

export const MEMORY_CONTENT_MAX_LENGTH = 500;
export const MEMORY_IMPORTANCE_MIN = 1;
export const MEMORY_IMPORTANCE_MAX = 10;

export interface MemoryKindGroup {
  kind: MemoryKind;
  label: string;
  memories: MemoryDto[];
}

export interface MemoryEditDraft {
  content: string;
  importance: number;
}

export interface MemoryEditParseResult {
  input: UpdateMemoryInput | null;
  error: string | null;
}

export function groupMemoriesByKind(memories: MemoryDto[]): MemoryKindGroup[] {
  return MEMORY_KIND_ORDER.flatMap((kind) => {
    const items = memories.filter((memory) => memory.kind === kind);
    return items.length === 0 ? [] : [{ kind, label: MEMORY_KIND_LABELS[kind], memories: items }];
  });
}

export function isSensitiveMemory(sensitivity: MemorySensitivity): boolean {
  return sensitivity !== "normal";
}

export function parseMemoryEditInput(draft: MemoryEditDraft): MemoryEditParseResult {
  const content = draft.content.trim();
  if (content.length === 0) return { input: null, error: "记忆内容不能为空" };
  if (content.length > MEMORY_CONTENT_MAX_LENGTH)
    return { input: null, error: `记忆内容最多 ${MEMORY_CONTENT_MAX_LENGTH} 字` };
  if (
    !Number.isInteger(draft.importance) ||
    draft.importance < MEMORY_IMPORTANCE_MIN ||
    draft.importance > MEMORY_IMPORTANCE_MAX
  )
    return { input: null, error: "重要性需在 1-10 之间" };
  return { input: { content, importance: draft.importance }, error: null };
}

export function resolveSnapshotMemories(memoryIds: string[], memories: MemoryDto[]): MemoryDto[] {
  const byId = new Map(memories.map((memory) => [memory.id, memory]));
  return memoryIds.flatMap((memoryId) => {
    const memory = byId.get(memoryId);
    return memory === undefined ? [] : [memory];
  });
}
