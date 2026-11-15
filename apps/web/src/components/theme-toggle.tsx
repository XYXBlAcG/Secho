import { useState, type ReactNode } from "react";
import {
  applyThemePreference,
  nextThemePreference,
  readThemePreference,
  storeThemePreference,
  THEME_PREFERENCE_LABELS,
  type ThemePreference,
} from "../lib/theme.ts";

const ICONS: Record<ThemePreference, ReactNode> = {
  system: (
    <>
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" />
    </>
  ),
  light: (
    <>
      <circle cx="12" cy="12" r="4" fill="currentColor" />
      <path
        d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </>
  ),
  dark: (
    <path
      d="M20 13.4A8 8 0 0 1 10.6 4a8.2 8.2 0 1 0 9.4 9.4Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  ),
};

export function ThemeToggle() {
  const [preference, setPreference] = useState<ThemePreference>(readThemePreference);
  const label = THEME_PREFERENCE_LABELS[preference];
  const next = nextThemePreference(preference);

  const cycle = () => {
    applyThemePreference(next);
    storeThemePreference(next);
    setPreference(next);
  };

  return (
    <button
      type="button"
      onClick={cycle}
      aria-label={`主题：${label}，点击切换为${THEME_PREFERENCE_LABELS[next]}`}
      title={`主题：${label}`}
      className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4">
        {ICONS[preference]}
      </svg>
    </button>
  );
}
