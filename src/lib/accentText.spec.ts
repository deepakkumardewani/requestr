import { describe, expect, it } from "vitest";
import { contrastOnWhite, getAccentTextRgb, type Rgb } from "./accentText";
import {
  ACCENT_COLORS,
  METHOD_PALETTE,
  METHOD_TEXT_PALETTE,
} from "./constants";

const MIN_TEXT_CONTRAST = 4.5;

/** Independent WCAG ratio against white, so the helper's own maths is not the oracle. */
function ratioOnWhite({ r, g, b }: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return 1.05 / (lum + 0.05);
}

const isChannel = (v: number) => Number.isInteger(v) && v >= 0 && v <= 255;

describe("contrastOnWhite", () => {
  it("is 21:1 for black and 1:1 for white", () => {
    expect(contrastOnWhite({ r: 0, g: 0, b: 0 })).toBeCloseTo(21, 5);
    expect(contrastOnWhite({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 5);
  });

  it("matches the published 4.48:1 for #777777", () => {
    expect(contrastOnWhite({ r: 119, g: 119, b: 119 })).toBeCloseTo(4.48, 2);
  });
});

describe("getAccentTextRgb known values", () => {
  it.each(ACCENT_COLORS.map((a) => [a.label, a] as const))(
    "returns the table text value for accent %s",
    (_label, accent) => {
      expect(
        getAccentTextRgb({ r: accent.r, g: accent.g, b: accent.b })
      ).toEqual(accent.text);
    }
  );

  it.each(Object.keys(METHOD_PALETTE) as (keyof typeof METHOD_PALETTE)[])(
    "returns the table text value for method %s",
    (method) => {
      expect(getAccentTextRgb(METHOD_PALETTE[method])).toEqual(
        METHOD_TEXT_PALETTE[method]
      );
    }
  );

  it("returns text values that are themselves at least 4.5:1 on white", () => {
    for (const accent of ACCENT_COLORS) {
      expect(ratioOnWhite(getAccentTextRgb(accent))).toBeGreaterThanOrEqual(
        MIN_TEXT_CONTRAST
      );
    }
  });
});

describe("getAccentTextRgb fallback for unknown rgb", () => {
  const EDGE_INPUTS: [string, Rgb][] = [
    ["pure white", { r: 255, g: 255, b: 255 }],
    ["pure black", { r: 0, g: 0, b: 0 }],
    ["mid grey", { r: 128, g: 128, b: 128 }],
    ["light grey", { r: 230, g: 230, b: 230 }],
    ["saturated red", { r: 255, g: 0, b: 0 }],
    ["saturated green", { r: 0, g: 255, b: 0 }],
    ["saturated blue", { r: 0, g: 0, b: 255 }],
    ["saturated yellow", { r: 255, g: 255, b: 0 }],
    ["saturated cyan", { r: 0, g: 255, b: 255 }],
    ["saturated magenta", { r: 255, g: 0, b: 255 }],
    ["near-miss of a known accent", { r: 52, g: 211, b: 154 }],
    ["pale pastel", { r: 255, g: 220, b: 230 }],
  ];

  it.each(EDGE_INPUTS)("%s reaches 4.5:1 on white", (_name, rgb) => {
    expect(ratioOnWhite(getAccentTextRgb(rgb))).toBeGreaterThanOrEqual(
      MIN_TEXT_CONTRAST
    );
  });

  it.each(EDGE_INPUTS)("%s yields valid 0-255 integer channels", (_n, rgb) => {
    const out = getAccentTextRgb(rgb);
    expect([out.r, out.g, out.b].every(isChannel)).toBe(true);
  });

  it("never returns the raw bright value for an unknown bright colour", () => {
    const bright = { r: 255, g: 255, b: 0 };
    expect(getAccentTextRgb(bright)).not.toEqual(bright);
  });

  it("keeps the hue family: a saturated red stays red-dominant", () => {
    const out = getAccentTextRgb({ r: 255, g: 0, b: 0 });
    expect(out.r).toBeGreaterThan(out.g);
    expect(out.r).toBeGreaterThan(out.b);
  });

  it("keeps the hue family: a saturated blue stays blue-dominant", () => {
    const out = getAccentTextRgb({ r: 0, g: 0, b: 255 });
    expect(out.b).toBeGreaterThan(out.r);
    expect(out.b).toBeGreaterThan(out.g);
  });

  it("returns a neutral grey for a grey input", () => {
    const out = getAccentTextRgb({ r: 128, g: 128, b: 128 });
    expect(
      Math.max(out.r, out.g, out.b) - Math.min(out.r, out.g, out.b)
    ).toBeLessThanOrEqual(2);
  });

  it("is deterministic", () => {
    const rgb = { r: 10, g: 200, b: 90 };
    expect(getAccentTextRgb(rgb)).toEqual(getAccentTextRgb(rgb));
  });

  it("sweeps a coarse rgb grid and always reaches 4.5:1", () => {
    const steps = [0, 64, 128, 192, 255];
    const failures: string[] = [];
    for (const r of steps)
      for (const g of steps)
        for (const b of steps) {
          const out = getAccentTextRgb({ r, g, b });
          if (ratioOnWhite(out) < MIN_TEXT_CONTRAST) {
            failures.push(`${r},${g},${b}`);
          }
        }
    expect(failures).toEqual([]);
  });
});
