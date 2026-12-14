import {
  ACCENT_COLORS,
  METHOD_PALETTE,
  METHOD_TEXT_PALETTE,
} from "@/lib/constants";

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Target OKLCH lightness for light-theme text; keeps 4.5:1 on white with margin. */
const TEXT_LIGHTNESS = 0.5;
const MIN_TEXT_CONTRAST = 4.5;
const LIGHTNESS_STEP = 0.02;
const CHROMA_STEPS = 24;

const toLinear = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toGamma = (v: number) =>
  v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;

function rgbToOklch({ r, g, b }: Rgb): [number, number, number] {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(v / 255));
  const l = Math.cbrt(
    0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb,
  );
  const m = Math.cbrt(
    0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb,
  );
  const s = Math.cbrt(
    0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb,
  );
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180) / Math.PI];
}

/** Linear sRGB channels, unclamped so callers can test gamut membership. */
function oklchToLinear(
  L: number,
  C: number,
  hue: number,
): [number, number, number] {
  const hr = (hue * Math.PI) / 180;
  const A = C * Math.cos(hr);
  const B = C * Math.sin(hr);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (linear: number[]) =>
  linear.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

function linearToRgb(linear: number[]): Rgb {
  const [r, g, b] = linear.map((v) =>
    Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255),
  );
  return { r, g, b };
}

/** WCAG contrast ratio of an opaque colour against white. */
export function contrastOnWhite({ r, g, b }: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(v / 255));
  const luminance = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  return 1.05 / (luminance + 0.05);
}

/** Same hue at a fixed lightness, with chroma reduced until it fits sRGB. */
function darkenAt(lightness: number, chroma: number, hue: number): Rgb {
  for (let i = 0; i <= CHROMA_STEPS; i++) {
    const c = chroma * (1 - i / CHROMA_STEPS);
    const linear = oklchToLinear(lightness, c, hue);
    if (inGamut(linear)) return linearToRgb(linear);
  }
  return linearToRgb(oklchToLinear(lightness, 0, hue));
}

function darkenForText(rgb: Rgb): Rgb {
  const [, chroma, hue] = rgbToOklch(rgb);
  for (let L = TEXT_LIGHTNESS; L > 0; L -= LIGHTNESS_STEP) {
    const candidate = darkenAt(L, chroma, hue);
    if (contrastOnWhite(candidate) >= MIN_TEXT_CONTRAST) return candidate;
  }
  return { r: 0, g: 0, b: 0 };
}

const sameRgb = (a: Rgb, b: Rgb) => a.r === b.r && a.g === b.g && a.b === b.b;

function findKnownText(rgb: Rgb): Rgb | undefined {
  const accent = ACCENT_COLORS.find((a) => sameRgb(a, rgb));
  if (accent) return accent.text;
  const method = (
    Object.keys(METHOD_PALETTE) as (keyof typeof METHOD_PALETTE)[]
  ).find((key) => sameRgb(METHOD_PALETTE[key], rgb));
  return method ? METHOD_TEXT_PALETTE[method] : undefined;
}

/**
 * Light-theme text rgb for a saved accent or method rgb. Known palette entries use
 * their table value; legacy or restored values are darkened to 4.5:1 on white.
 */
export function getAccentTextRgb(rgb: Rgb): Rgb {
  return findKnownText(rgb) ?? darkenForText(rgb);
}
