import { useState } from "react";
import {
  REFERENCE_IMAGE_ACCEPT,
  REFERENCE_IMAGE_MAX_COUNT,
  referenceImagePath,
  validateReferenceImageFile,
} from "../lib/visual-profile.ts";
import {
  useDeleteReferenceImage,
  useReferenceImages,
  useUploadReferenceImage,
} from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";

const TILE_CLASS_NAME = "relative aspect-square overflow-hidden rounded-xl bg-panel";

export function ReferenceImagePanel({ characterId }: { characterId: string }) {
  const images = useReferenceImages(characterId);
  const upload = useUploadReferenceImage(characterId);
  const remove = useDeleteReferenceImage(characterId);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = images.data ?? [];
  const full = list.length >= REFERENCE_IMAGE_MAX_COUNT;

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (file === undefined) return;
    const message = validateReferenceImageFile(file, list.length);
    if (message !== null) {
      setError(message);
      return;
    }
    setError(null);
    upload.mutate(file);
  };

  return (
    <div className="mt-4 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted">
          参考图
          <span className="ml-2 text-[11px] tabular-nums text-muted/60">
            {list.length}/{REFERENCE_IMAGE_MAX_COUNT}
          </span>
        </p>
        <label
          className={`cursor-pointer rounded-full px-2.5 py-1 text-xs transition-colors hover:bg-panel hover:text-ink ${
            upload.isPending || full ? "pointer-events-none opacity-40" : "text-muted"
          }`}
        >
          {upload.isPending ? "上传中…" : "上传参考图"}
          <input
            type="file"
            aria-label="上传参考图"
            accept={REFERENCE_IMAGE_ACCEPT}
            className="sr-only"
            disabled={upload.isPending || full}
            onChange={(event) => {
              pick(event.target.files);
              event.target.value = "";
            }}
          />
        </label>
      </div>

      {images.isPending ? (
        <div className="flex justify-center py-6 text-muted">
          <LoadingDots />
        </div>
      ) : images.error !== null ? (
        <ErrorBar
          message={images.error.message}
          action="重试"
          onAction={() => {
            void images.refetch();
          }}
        />
      ) : list.length === 0 ? (
        <p className="px-1 text-xs text-muted/70">用来保持角色外观一致</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {list.map((image) => (
            <li key={image.id} className={TILE_CLASS_NAME}>
              <img
                loading="lazy"
                src={referenceImagePath(characterId, image.id)}
                alt="角色参考图"
                className="size-full object-cover"
              />
              {confirmingId === image.id ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-canvas/80 text-xs">
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() =>
                      remove.mutate(image.id, {
                        onSuccess: () => setConfirmingId(null),
                      })
                    }
                    className="text-danger transition-opacity hover:opacity-80 disabled:opacity-40"
                  >
                    {remove.isPending ? "删除中" : "确认删除"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingId(null)}
                    className="text-muted transition-colors hover:text-ink"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label="删除参考图"
                  onClick={() => setConfirmingId(image.id)}
                  className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-canvas/70 text-sm text-muted transition-colors hover:text-danger"
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {error !== null && (
        <p role="alert" className="px-1 text-xs text-danger">
          {error}
        </p>
      )}
      {upload.error !== null && (
        <ErrorBar message={upload.error.message} onClose={() => upload.reset()} />
      )}
      {remove.error !== null && (
        <ErrorBar message={remove.error.message} onClose={() => remove.reset()} />
      )}
    </div>
  );
}
