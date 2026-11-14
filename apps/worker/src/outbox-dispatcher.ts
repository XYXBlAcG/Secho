import type { OutboxRepository } from "@secho/core";

export interface OutboxEventMessage {
  type: string;
  payload: Record<string, unknown>;
}

export interface DispatchOutboxInput {
  outbox: OutboxRepository;
  publish: (event: OutboxEventMessage) => Promise<void>;
  limit?: number;
  now?: Date;
}

export interface DispatchOutboxResult {
  dispatched: number;
  failed: number;
}

export async function dispatchOutbox(input: DispatchOutboxInput): Promise<DispatchOutboxResult> {
  const events = await input.outbox.listPending(input.limit ?? 20);
  const dispatchedIds: string[] = [];
  for (const event of events) {
    try {
      await input.publish({ type: event.type, payload: event.payload });
      dispatchedIds.push(event.id);
    } catch {
      // 保持 pending，下一轮重试；dispatch 本身不抛出，避免单个事件阻塞整批
    }
  }
  if (dispatchedIds.length > 0)
    await input.outbox.markDispatched(dispatchedIds, input.now ?? new Date());
  return { dispatched: dispatchedIds.length, failed: events.length - dispatchedIds.length };
}
