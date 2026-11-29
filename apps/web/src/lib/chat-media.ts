import type { MessageDto } from "@secho/contracts";
import { ApiError } from "./api-error.ts";

export const MEDIA_PHOTO_SUBMITTING_LABEL = "正在拍照…";

export type MediaPhotoState =
  { status: "idle" } | { status: "submitting" } | { status: "failed"; message: string };

export type MediaPhotoEvent =
  { type: "submit" } | { type: "succeeded" } | { type: "failed"; message: string };

export const IDLE_MEDIA_PHOTO: MediaPhotoState = { status: "idle" };

export function transitionMediaPhoto(
  state: MediaPhotoState,
  event: MediaPhotoEvent,
): MediaPhotoState {
  if (event.type === "submit") {
    if (state.status === "submitting") return state;
    return { status: "submitting" };
  }
  if (state.status !== "submitting") return state;
  if (event.type === "succeeded") return IDLE_MEDIA_PHOTO;
  return { status: "failed", message: event.message };
}

export function mediaPhotoErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "not_found") return "会话不存在，请返回角色页重新进入";
    if (error.code === "bad_request") return error.message;
    if (error.code === "bad_gateway")
      return `${error.message}。请确认 ComfyUI 已启动且工作流与节点映射正确`;
  }
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return "拍照失败，请重试";
}

export function mediaAssetPath(assetId: string): string {
  return `/api/media/${encodeURIComponent(assetId)}`;
}

export interface MessageMediaView {
  id: string;
  src: string;
  alt: string;
}

export function messageMediaViews(message: Pick<MessageDto, "media">): readonly MessageMediaView[] {
  return (message.media ?? []).map((image, index) => ({
    id: image.id,
    src: mediaAssetPath(image.id),
    alt: `AI 生成图片 ${index + 1}`,
  }));
}

export function showsAiGeneratedLabel(message: Pick<MessageDto, "senderType" | "media">): boolean {
  return message.senderType === "character" && (message.media?.length ?? 0) > 0;
}

export function upsertMediaMessage(
  messages: readonly MessageDto[],
  message: MessageDto,
): MessageDto[] {
  const index = messages.findIndex((item) => item.id === message.id);
  if (index === -1) return [...messages, message];
  return messages.map((item, itemIndex) => (itemIndex === index ? message : item));
}
