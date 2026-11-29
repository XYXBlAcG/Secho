import { useState } from "react";
import {
  IDLE_MEDIA_PHOTO,
  MEDIA_PHOTO_SUBMITTING_LABEL,
  mediaPhotoErrorText,
  transitionMediaPhoto,
  type MediaPhotoState,
} from "../lib/chat-media.ts";
import { useSendConversationMedia } from "../lib/queries.ts";

export function ChatMediaRequest({ conversationId }: { conversationId: string }) {
  const sendMedia = useSendConversationMedia(conversationId);
  const [open, setOpen] = useState(false);
  const [scene, setScene] = useState("");
  const [state, setState] = useState<MediaPhotoState>(IDLE_MEDIA_PHOTO);
  const submitting = state.status === "submitting";

  const toggle = () => {
    if (submitting) return;
    setOpen((current) => {
      if (!current && state.status === "failed") setState(IDLE_MEDIA_PHOTO);
      return !current;
    });
  };

  const submit = () => {
    if (submitting) return;
    setState((current) => transitionMediaPhoto(current, { type: "submit" }));
    const trimmed = scene.trim();
    sendMedia.mutate(trimmed.length > 0 ? { scene: trimmed } : {}, {
      onSuccess: () => {
        setState((current) => transitionMediaPhoto(current, { type: "succeeded" }));
        setScene("");
        setOpen(false);
      },
      onError: (error) => {
        setState((current) =>
          transitionMediaPhoto(current, { type: "failed", message: mediaPhotoErrorText(error) }),
        );
      },
    });
  };

  return (
    <div className="relative self-end">
      <button
        type="button"
        aria-label="发照片"
        aria-expanded={open}
        onClick={toggle}
        disabled={submitting}
        className="h-11 shrink-0 rounded-full px-3 text-sm text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-40"
      >
        {submitting ? "拍照中" : "发照片"}
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-72 rounded-2xl bg-panel p-3 shadow-2xl shadow-black/30">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-muted">场景（可选）</span>
            <input
              aria-label="场景"
              value={scene}
              onChange={(event) => setScene(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                submit();
              }}
              placeholder="在教室窗边自拍"
              autoFocus
              disabled={submitting}
              className="w-full rounded-xl bg-canvas/60 px-3 py-2 text-sm text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30"
            />
          </label>
          {state.status === "failed" && (
            <p role="alert" className="mt-2 break-words text-xs leading-relaxed text-danger">
              {state.message}
            </p>
          )}
          {submitting && (
            <p role="status" className="mt-2 text-xs text-muted">
              {MEDIA_PHOTO_SUBMITTING_LABEL}
            </p>
          )}
          <div className="mt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={submitting}
              className="rounded-xl px-3 py-1.5 text-xs text-muted transition-colors hover:bg-canvas/60 hover:text-ink disabled:opacity-40"
            >
              取消
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={submitting}
              className="rounded-xl bg-accent px-3.5 py-1.5 text-xs font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {submitting ? MEDIA_PHOTO_SUBMITTING_LABEL : "拍一张"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
