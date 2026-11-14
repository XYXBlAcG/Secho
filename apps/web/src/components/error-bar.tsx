interface ErrorBarProps {
  message: string;
  action?: string;
  onAction?: () => void;
  onClose?: () => void;
}

export function ErrorBar({ message, action, onAction, onClose }: ErrorBarProps) {
  return (
    <div
      role="alert"
      className="flex items-center gap-2 rounded-xl bg-danger/10 px-3.5 py-2 text-sm text-danger"
    >
      <p className="min-w-0 flex-1 break-words">{message}</p>
      {action !== undefined && onAction !== undefined && (
        <button
          type="button"
          onClick={onAction}
          className="shrink-0 rounded-full px-2 py-0.5 text-danger/80 transition-colors hover:bg-danger/10 hover:text-danger"
        >
          {action}
        </button>
      )}
      {onClose !== undefined && (
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="shrink-0 rounded-full px-1.5 text-danger/70 transition-colors hover:text-danger"
        >
          ×
        </button>
      )}
    </div>
  );
}
