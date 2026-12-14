"use client";

import { useEffect } from "react";
import { getAccentTextRgb } from "@/lib/accentText";
import { useSettingsStore } from "@/stores/useSettingsStore";

/**
 * Updates CSS variables on <html> to drive the user-selected theme accent color.
 * Fills (`bg-theme-accent/*`, borders) use the bright rgb. Text uses `text-theme-accent-text`,
 * which globals.css resolves to the darkened text rgb in light and the bright rgb in dark,
 * so toggling theme needs no JS listener.
 */
export function useThemeAccent() {
  const accentColor = useSettingsStore((s) => s.accentColor);

  useEffect(() => {
    if (!accentColor) return;
    const { r, g, b } = accentColor;
    const root = document.documentElement;
    root.style.setProperty("--theme-accent-r", String(r));
    root.style.setProperty("--theme-accent-g", String(g));
    root.style.setProperty("--theme-accent-b", String(b));
    const text = getAccentTextRgb(accentColor);
    root.style.setProperty("--theme-accent-text-r", String(text.r));
    root.style.setProperty("--theme-accent-text-g", String(text.g));
    root.style.setProperty("--theme-accent-text-b", String(text.b));
  }, [accentColor]);
}
