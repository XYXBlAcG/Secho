import { describe, expect, it } from "vitest";
import type { OutboxEvent, OutboxRepository } from "@secho/core";
import { dispatchOutbox } from "./outbox-dispatcher.ts";

function createOutbox(events: OutboxEvent[]): OutboxRepository & { dispatchedAt: Date[] } {
  const state = {
    dispatchedAt: [] as Date[],
    async insert() {},
    async listPending(limit: number) {
      return events.filter((event) => event.status === "pending").slice(0, limit);
    },
    async markDispatched(ids: string[], at: Date) {
      state.dispatchedAt.push(at);
      for (const event of events)
        if (ids.includes(event.id)) {
          event.status = "dispatched";
          event.dispatchedAt = at;
        }
    },
  };
  return state;
}

function event(id: string, type: string): OutboxEvent {
  return {
    id,
    type,
    payload: { conversationId: "conversation-1" },
    status: "pending",
    createdAt: new Date("2026-11-15T00:00:00.000Z"),
    dispatchedAt: null,
  };
}

describe("dispatchOutbox", () => {
  it("publishes pending events and marks them dispatched", async () => {
    const outbox = createOutbox([event("e1", "memory.extract.requested")]);
    const published: string[] = [];
    const result = await dispatchOutbox({
      outbox,
      publish: async (message) => {
        published.push(message.type);
      },
      now: new Date("2026-11-15T00:00:01.000Z"),
    });
    expect(result).toEqual({ dispatched: 1, failed: 0 });
    expect(published).toEqual(["memory.extract.requested"]);
    expect((await outbox.listPending(10)).length).toBe(0);
  });

  it("keeps failed events pending for a later retry", async () => {
    const outbox = createOutbox([event("e1", "memory.extract.requested")]);
    const result = await dispatchOutbox({
      outbox,
      publish: async () => {
        throw new Error("publish failed");
      },
    });
    expect(result).toEqual({ dispatched: 0, failed: 1 });
    expect((await outbox.listPending(10)).length).toBe(1);
  });

  it("respects the batch limit", async () => {
    const outbox = createOutbox([event("e1", "a"), event("e2", "b"), event("e3", "c")]);
    const published: string[] = [];
    const result = await dispatchOutbox({
      outbox,
      limit: 2,
      publish: async (message) => {
        published.push(message.type);
      },
    });
    expect(result.dispatched).toBe(2);
    expect(published).toEqual(["a", "b"]);
    expect((await outbox.listPending(10)).map((item) => item.id)).toEqual(["e3"]);
  });
});
