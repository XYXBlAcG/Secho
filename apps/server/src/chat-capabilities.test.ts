import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  AttachmentService,
  CharacterService,
  ConversationService,
  ChatService,
  buildModelContext,
} from "@secho/core";
import { createCoreFixture } from "../../../packages/core/src/testing/in-memory.ts";
import { SharpImageProcessor } from "./image-processor.ts";

async function setup() {
  const f = createCoreFixture({ model: { contextWindow: 32000 } });
  const characters = new CharacterService({
    characters: f.repositories.characters,
    lore: f.repositories.lore,
    addresses: f.repositories.addresses,
    ids: f.ids,
    clock: f.clock,
  });
  const c = await characters.create("owner", {
    name: "阿米娅",
    core: {
      description: "罗德岛",
      personality: "认真",
      scenario: "",
      firstMessage: "",
      exampleDialogue: "",
    },
    attributeWeights: {},
  });
  const conversations = new ConversationService({
    characters: f.repositories.characters,
    conversations: f.repositories.conversations,
    messages: f.repositories.messages,
    snapshots: f.repositories.snapshots,
    ids: f.ids,
    clock: f.clock,
  });
  const conversation = await conversations.create("owner", {
    characterId: c.id,
    mode: "companion",
  });
  const attachments = new AttachmentService({
    repositories: f.repositories,
    unitOfWork: f.repositories,
    processor: new SharpImageProcessor(),
    ids: f.ids,
    clock: f.clock,
  });
  return {
    f,
    conversation,
    attachments,
    chat: new ChatService({ ...f, unitOfWork: f.repositories }),
  };
}

describe("image processing and chat attachments", () => {
  it("decodes original images and sends actual image bytes from an earlier continuous message", async () => {
    const { f, conversation, attachments, chat } = await setup();
    const png = await sharp({ create: { width: 24, height: 18, channels: 3, background: "red" } })
      .png()
      .toBuffer();
    const image = await attachments.upload("owner", conversation.id, png, "telegram:one");
    expect(await attachments.upload("owner", conversation.id, png, "telegram:one")).toEqual(image);
    const first = await chat.accept({
      ownerId: "owner",
      conversationId: conversation.id,
      content: "",
      imageIds: [image.id],
      inputKey: "first",
    });
    await chat.accept({
      ownerId: "owner",
      conversationId: conversation.id,
      content: "这张是什么颜色？",
      inputKey: "second",
    });
    const path = await f.repositories.messages.listPathTo(
      (await f.repositories.conversations.findById(conversation.id))!.activeLeafMessageId,
    );
    const messages = await buildModelContext(path, f.repositories.attachments, "owner");
    expect(JSON.stringify(messages[0]?.content)).toContain("data:image/png;base64,");
    expect(first.attachments).toEqual([image]);
    expect(messages[1]?.content).toBe("这张是什么颜色？");
    await expect(
      chat.accept({
        ownerId: "owner",
        conversationId: conversation.id,
        content: "",
        imageIds: [image.id, image.id],
        inputKey: "duplicate",
      }),
    ).rejects.toThrow();
    await expect(attachments.get("another", image.id)).rejects.toThrow();
  });
  it("rejects invalid data and expires only unlinked uploads", async () => {
    const { f, conversation, attachments, chat } = await setup();
    await expect(
      attachments.upload("owner", conversation.id, new TextEncoder().encode("not image")),
    ).rejects.toThrow();
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "blue" } })
      .png()
      .toBuffer();
    const linked = await attachments.upload("owner", conversation.id, png);
    const orphan = await attachments.upload("owner", conversation.id, png);
    await chat.accept({
      ownerId: "owner",
      conversationId: conversation.id,
      content: "",
      imageIds: [linked.id],
      inputKey: "image",
    });
    f.clock.advance(25 * 3600000);
    expect(await attachments.cleanup()).toBe(1);
    await expect(attachments.get("owner", orphan.id)).rejects.toThrow();
    expect((await attachments.get("owner", linked.id)).original).toEqual(new Uint8Array(png));
  });
});
