import { describe, expect, it } from "vitest";
import { messageSchema } from "./messages.ts";

const MESSAGE = {
  id: "00000000-0000-4000-8000-000000000001",
  conversationId: "00000000-0000-4000-8000-000000000002",
  parentId: null,
  senderType: "character",
  senderId: "00000000-0000-4000-8000-000000000003",
  content: "晚上好。",
  promptSnapshotId: null,
  proactiveTriggerId: null,
  createdAt: "2026-11-16T00:00:00.000Z",
};

describe("messageSchema", () => {
  it("tolerates a missing proactive trigger marker", () => {
    const parsed = messageSchema.parse({ ...MESSAGE, proactiveTriggerId: undefined });
    expect(parsed.proactiveTriggerId).toBeUndefined();
    expect(messageSchema.safeParse(MESSAGE).success).toBe(true);
    expect(messageSchema.safeParse({ ...MESSAGE, proactiveTriggerId: "not-a-uuid" }).success).toBe(
      false,
    );
  });

  it("accepts a proactive trigger id", () => {
    const parsed = messageSchema.parse({
      ...MESSAGE,
      proactiveTriggerId: "00000000-0000-4000-8000-000000000004",
    });
    expect(parsed.proactiveTriggerId).toBe("00000000-0000-4000-8000-000000000004");
  });
});
