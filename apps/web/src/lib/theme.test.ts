import { describe, expect, it } from "vitest";
import {
  nextThemePreference,
  parseThemePreference,
  resolveTheme,
  THEME_PREFERENCES,
} from "./theme.ts";

describe("parseThemePreference", () => {
  it("defaults to system for empty or unknown values", () => {
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference("")).toBe("system");
    expect(parseThemePreference("auto")).toBe("system");
    expect(parseThemePreference("LIGHT")).toBe("system");
  });

  it("keeps explicit preferences", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
  });
});

describe("resolveTheme", () => {
  it("follows the system when preference is system", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("ignores the system when preference is explicit", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("nextThemePreference", () => {
  it("cycles through all three states in order", () => {
    expect(nextThemePreference("system")).toBe("light");
    expect(nextThemePreference("light")).toBe("dark");
    expect(nextThemePreference("dark")).toBe("system");
  });

  it("covers every preference", () => {
    expect(new Set(THEME_PREFERENCES)).toEqual(new Set(["system", "light", "dark"]));
  });
});
