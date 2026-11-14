interface LoadingDotsProps {
  className?: string;
}

export function LoadingDots({ className }: LoadingDotsProps) {
  return (
    <span aria-hidden="true" className={`inline-flex items-center gap-1 ${className ?? ""}`}>
      <span className="size-1.5 animate-pulse rounded-full bg-current" />
      <span className="size-1.5 animate-pulse rounded-full bg-current [animation-delay:120ms]" />
      <span className="size-1.5 animate-pulse rounded-full bg-current [animation-delay:240ms]" />
    </span>
  );
}
