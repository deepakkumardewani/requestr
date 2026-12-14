"use client";

import { useEffect } from "react";
import { METHOD_PALETTE, METHOD_TEXT_PALETTE } from "@/lib/constants";
import type { HttpMethod } from "@/types";

/**
 * Updates CSS variables on <html> to drive the method-specific accent color.
 * Fills (`bg-method-accent/*`) use the bright rgb. Text uses `text-method-accent-text`,
 * which globals.css resolves to the darkened rgb in light and the bright rgb in dark.
 */
export function useMethodTheme(method: HttpMethod) {
  useEffect(() => {
    const { r, g, b } = METHOD_PALETTE[method];
    const root = document.documentElement;
    root.style.setProperty("--method-accent-r", String(r));
    root.style.setProperty("--method-accent-g", String(g));
    root.style.setProperty("--method-accent-b", String(b));
    const text = METHOD_TEXT_PALETTE[method];
    root.style.setProperty("--method-accent-text-r", String(text.r));
    root.style.setProperty("--method-accent-text-g", String(text.g));
    root.style.setProperty("--method-accent-text-b", String(text.b));
  }, [method]);
}
