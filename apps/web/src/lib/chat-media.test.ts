import type { MessageDto } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import { ApiError } from "./api-error.ts";
import {
  IDLE_MEDIA_PHOTO,
  mediaAssetPath,
  mediaPhotoErrorText,
  messageMediaViews,
  showsAiGeneratedLabel,
  transitionMediaPhoto,
  upsertMediaMessage,
  type MediaPhotoState,
} from "./chat-media.ts";

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const CHARACTER_ID = "00000000-0000-4000-8000-000000000002";
const IMAGE_ID = "00000000-0000-4000-8000-000000000004";

function message(id: string, overrides: Partial<MessageDto> = {}): MessageDto {
  return {
    id,
    conversationId: CONVERSATION_ID,
    parentId: null,
    senderType: "character",
    senderId: CHARACTER_ID,
    content: "给你看看。",
    promptSnapshotId: null,
    createdAt: "2026-11-30T10:00:00.000Z",
    ...overrides,
  };
}

function mediaMessage(id: string, overrides: Partial<MessageDto> = {}): MessageDto {
  return message(id, {
    media: [
      {
        id: IMAGE_ID,
        characterId: CHARACTER_ID,
        mediaType: "image/png",
        width: 832,
        height: 1216,
        sha256: "a".repeat(64),
        createdAt: "2026-11-30T10:00:00.000Z",
      },
    ],
    ...overrides,
  });
}

describe("transitionMediaPhoto", () => {
  const idle: MediaPhotoState = IDLE_MEDIA_PHOTO;

  it("提交后进入生成中", () => {
    expect(transitionMediaPhoto(idle, { type: "submit" })).toEqual({ status: "submitting" });
  });

  it("生成中忽略重复提交", () => {
    const submitting = transitionMediaPhoto(idle, { type: "submit" });
    expect(transitionMediaPhoto(submitting, { type: "submit" })).toBe(submitting);
  });

  it("成功后回到空闲", () => {
    const submitting = transitionMediaPhoto(idle, { type: "submit" });
    expect(transitionMediaPhoto(submitting, { type: "succeeded" })).toEqual({ status: "idle" });
  });

  it("失败保留错误并允许重试", () => {
    const submitting = transitionMediaPhoto(idle, { type: "submit" });
    const failed = transitionMediaPhoto(submitting, { type: "failed", message: "拍照失败" });
    expect(failed).toEqual({ status: "failed", message: "拍照失败" });
    expect(transitionMediaPhoto(failed, { type: "submit" })).toEqual({ status: "submitting" });
  });

  it("非生成中状态忽略成功与失败事件", () => {
    expect(transitionMediaPhoto(idle, { type: "succeeded" })).toBe(idle);
    expect(transitionMediaPhoto(idle, { type: "failed", message: "x" })).toBe(idle);
    const failed: MediaPhotoState = { status: "failed", message: "x" };
    expect(transitionMediaPhoto(failed, { type: "failed", message: "y" })).toBe(failed);
  });
});

describe("mediaPhotoErrorText", () => {
  it("400 直接使用服务端提示", () => {
    expect(mediaPhotoErrorText(new ApiError(400, "bad_request", "未配置媒体 Provider"))).toBe(
      "未配置媒体 Provider",
    );
  });

  it("502 追加 ComfyUI 排查提示", () => {
    expect(mediaPhotoErrorText(new ApiError(502, "bad_gateway", "图片生成失败：请求超时"))).toBe(
      "图片生成失败：请求超时。请确认 ComfyUI 已启动且工作流与节点映射正确",
    );
  });

  it("404 提示会话不存在", () => {
    expect(mediaPhotoErrorText(new ApiError(404, "not_found", "会话不存在"))).toBe(
      "会话不存在，请返回角色页重新进入",
    );
  });

  it("其它错误使用错误消息，未知错误给出兜底文案", () => {
    expect(mediaPhotoErrorText(new Error("网络异常"))).toBe("网络异常");
    expect(mediaPhotoErrorText(new ApiError(500, "internal", "服务器内部错误"))).toBe(
      "服务器内部错误",
    );
    expect(mediaPhotoErrorText(undefined)).toBe("拍照失败，请重试");
  });
});

describe("mediaAssetPath", () => {
  it("拼接同源图片地址", () => {
    expect(mediaAssetPath(IMAGE_ID)).toBe(`/api/media/${IMAGE_ID}`);
  });
});

describe("messageMediaViews", () => {
  it("把消息 media 映射为同源图片视图", () => {
    expect(messageMediaViews(mediaMessage("m1"))).toEqual([
      { id: IMAGE_ID, src: `/api/media/${IMAGE_ID}`, alt: "AI 生成图片 1" },
    ]);
  });

  it("没有 media 时返回空列表", () => {
    expect(messageMediaViews(message("m1"))).toEqual([]);
  });
});

describe("showsAiGeneratedLabel", () => {
  it("角色带图时显示 AI 生成标注", () => {
    expect(showsAiGeneratedLabel(mediaMessage("m1"))).toBe(true);
  });

  it("用户消息与无图消息不显示", () => {
    expect(showsAiGeneratedLabel(mediaMessage("m1", { senderType: "user" }))).toBe(false);
    expect(showsAiGeneratedLabel(message("m1"))).toBe(false);
  });
});

describe("upsertMediaMessage", () => {
  it("不存在时追加到末尾", () => {
    const first = message("m1");
    const created = mediaMessage("m2");
    expect(upsertMediaMessage([first], created)).toEqual([first, created]);
  });

  it("已存在时原位替换且保持顺序", () => {
    const first = message("m1");
    const stale = { ...mediaMessage("m2"), content: "旧内容" };
    const third = message("m3");
    const fresh = mediaMessage("m2");
    expect(upsertMediaMessage([first, stale, third], fresh)).toEqual([first, fresh, third]);
  });

  it("不修改原数组", () => {
    const messages = [message("m1")];
    const next = upsertMediaMessage(messages, mediaMessage("m2"));
    expect(next).not.toBe(messages);
    expect(messages).toHaveLength(1);
  });
});
