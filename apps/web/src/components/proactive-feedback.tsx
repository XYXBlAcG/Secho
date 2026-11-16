import type { ProactiveFeedbackRating } from "@secho/contracts";
import type { ProactiveFeedbackState } from "../lib/proactive.ts";

const RATING_BUTTON_CLASS_NAME =
  "rounded-full px-1.5 py-0.5 text-[11px] text-muted/70 transition-colors hover:bg-canvas/60 hover:text-muted disabled:opacity-40";

interface ProactiveFeedbackProps {
  state: ProactiveFeedbackState;
  onSubmit: (rating: ProactiveFeedbackRating) => void;
}

export function ProactiveFeedback({ state, onSubmit }: ProactiveFeedbackProps) {
  const submitting = state.status === "submitting";
  return (
    <div className="flex flex-wrap items-center gap-2 self-start px-1">
      <span className="text-[11px] text-muted/70">主动消息</span>
      {state.status === "recorded" ? (
        <span className="text-[11px] text-muted/70">已记录</span>
      ) : (
        <>
          <button
            type="button"
            aria-label="有用"
            disabled={submitting}
            onClick={() => onSubmit("like")}
            className={RATING_BUTTON_CLASS_NAME}
          >
            有用
          </button>
          <button
            type="button"
            aria-label="打扰"
            disabled={submitting}
            onClick={() => onSubmit("dislike")}
            className={RATING_BUTTON_CLASS_NAME}
          >
            打扰
          </button>
          {submitting && <span className="text-[11px] text-muted/70">记录中</span>}
        </>
      )}
      {state.status === "failed" && (
        <span role="alert" className="text-[11px] text-danger">
          {state.message}
        </span>
      )}
    </div>
  );
}
