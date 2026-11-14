const active = new Set<string>();

export function tryAcquireConversationStream(conversationId: string): boolean {
  if (active.has(conversationId)) return false;
  active.add(conversationId);
  return true;
}

export function releaseConversationStream(conversationId: string): void {
  active.delete(conversationId);
}
