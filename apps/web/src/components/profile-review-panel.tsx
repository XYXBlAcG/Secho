import type { ProfileReviewDto } from "@secho/contracts";
import { normalizeProfileReviewContent } from "../lib/profile-review.ts";
import { formatDateTime } from "../lib/time.ts";

interface ProfileReviewPanelProps {
  reviews: ProfileReviewDto[];
  reviewingId: string | null;
  onAccept: (reviewId: string) => void;
  onDismiss: (reviewId: string) => void;
}

export function ProfileReviewPanel({
  reviews,
  reviewingId,
  onAccept,
  onDismiss,
}: ProfileReviewPanelProps) {
  if (reviews.length === 0) return null;

  return (
    <section aria-label="我目前记住的你" className="mt-4 rounded-2xl bg-panel/70 p-4">
      <h2 className="text-sm font-medium text-ink">我目前记住的你</h2>
      <ul className="mt-3 flex flex-col gap-4">
        {reviews.map((review) => {
          const busy = reviewingId === review.id;
          return (
            <li key={review.id} className="flex flex-col gap-2">
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink/90">
                {normalizeProfileReviewContent(review.content)}
              </p>
              <div className="flex items-center gap-2">
                <time dateTime={review.createdAt} className="shrink-0 text-[11px] text-muted">
                  {formatDateTime(review.createdAt)}
                </time>
                <div className="ml-auto flex shrink-0 items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onAccept(review.id)}
                    disabled={busy}
                    className="rounded-full bg-accent/10 px-3 py-1 text-accent transition-colors hover:bg-accent/20 disabled:opacity-40"
                  >
                    接受
                  </button>
                  <button
                    type="button"
                    onClick={() => onDismiss(review.id)}
                    disabled={busy}
                    className="rounded-full px-2.5 py-1 text-muted transition-colors hover:bg-canvas/60 hover:text-ink disabled:opacity-40"
                  >
                    忽略
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
