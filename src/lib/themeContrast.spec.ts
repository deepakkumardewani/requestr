import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACCENT_COLORS,
  METHOD_PALETTE,
  METHOD_TEXT_PALETTE,
} from "@/lib/constants";

type Channels = [number, number, number];
type Theme = Record<string, string>;
type ThemeName = "light" | "dark";

interface Pair {
  fg: string;
  bg: string;
  min: number;
}

const TEXT_MIN = 4.5;
const NON_TEXT_MIN = 3;

const CSS_PATH = path.resolve(__dirname, "../app/globals.css");
const css = readFileSync(CSS_PATH, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Body of the first top-level rule whose selector matches, found by brace matching. */
function extractBlock(source: string, selector: RegExp): string {
  const match = selector.exec(source);
  if (!match) throw new Error(`selector not found: ${selector}`);
  const start = match.index + match[0].length;
  let depth = 1;
  for (let i = start; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}") depth--;
    if (depth === 0) return source.slice(start, i);
  }
  throw new Error(`unbalanced block: ${selector}`);
}

function parseDeclarations(block: string): Theme {
  const out: Theme = {};
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].replace(/\s+/g, " ").trim();
  }
  return out;
}

function buildThemes(source: string): Record<ThemeName, Theme> {
  const light = parseDeclarations(extractBlock(source, /^:root\s*\{/m));
  const darkOverrides = parseDeclarations(
    extractBlock(source, /^\.dark\s*\{/m)
  );
  const dark = { ...light, ...darkOverrides };
  return { light, dark };
}

/**
 * Tints the button/badge destructive variants paint behind text-destructive:
 * light `bg-destructive/10` then `hover:bg-destructive/20`, dark `/20` then
 * `dark:hover:bg-destructive/25`. Keep in sync with components/ui/button.tsx.
 */
const DESTRUCTIVE_TINT_ALPHA = {
  light: { rest: 0.1, hover: 0.2 },
  dark: { rest: 0.2, hover: 0.25 },
} as const;

/** Destructive buttons sit on the page, on cards/popovers (menus) and on muted/50 dialog footers (close to card in dark). */
const DESTRUCTIVE_SURFACES = ["--background", "--card", "--popover"] as const;

function resolveVar(
  theme: Theme,
  name: string,
  seen = new Set<string>(),
): string {
  if (seen.has(name)) throw new Error(`cyclic var ${name}`);
  const value = theme[name];
  if (value === undefined) throw new Error(`undefined token ${name}`);
  const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
  return ref ? resolveVar(theme, ref[1], new Set(seen).add(name)) : value;
}

const toLinear = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toGamma = (v: number) =>
  v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** OKLCH to gamma-encoded sRGB in 0..1 (clamped), per the CSS Color 4 matrices. */
function oklchToSrgb(L: number, C: number, hue: number): Channels {
  const hr = (hue * Math.PI) / 180;
  const a = C * Math.cos(hr);
  const b = C * Math.sin(hr);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => toGamma(clamp01(v))) as Channels;
}

interface Rgba {
  rgb: Channels;
  alpha: number;
}

function parseColor(value: string): Rgba {
  const oklch =
    /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/.exec(
      value
    );
  if (oklch) {
    const rawAlpha = oklch[4] === undefined ? 1 : Number(oklch[4]);
    const alpha = oklch[5] === "%" ? rawAlpha / 100 : rawAlpha;
    return {
      rgb: oklchToSrgb(Number(oklch[1]), Number(oklch[2]), Number(oklch[3])),
      alpha,
    };
  }
  const rgb = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\)$/.exec(value);
  if (rgb) {
    return {
      rgb: [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255],
      alpha: 1,
    };
  }
  throw new Error(`unsupported colour: ${value}`);
}

/** Composite over an opaque backdrop in gamma space, as browsers do. */
function over(top: Rgba, backdrop: Channels): Channels {
  return top.rgb.map(
    (v, i) => v * top.alpha + backdrop[i] * (1 - top.alpha)
  ) as Channels;
}

function luminance([r, g, b]: Channels): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function wcagContrast(a: Channels, b: Channels): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function tokenContrast(theme: Theme, pair: Pair): number {
  const bg = parseColor(resolveVar(theme, pair.bg));
  const fg = parseColor(resolveVar(theme, pair.fg));
  // Page background is the final backdrop; translucent surfaces sit on it.
  const page = parseColor(resolveVar(theme, "--background")).rgb;
  const bgOpaque = over(bg, page);
  return wcagContrast(over(fg, bgOpaque), bgOpaque);
}

function findFailures(theme: Theme, pairs: Pair[]): string[] {
  return pairs
    .map((p) => ({ p, ratio: tokenContrast(theme, p) }))
    .filter(({ p, ratio }) => ratio < p.min)
    .map(
      ({ p, ratio }) => `${p.fg} on ${p.bg}: ${ratio.toFixed(2)} < ${p.min}`
    );
}

/** Contrast of a token on its own translucent tint, laid over an opaque surface. */
function selfTintContrast(
  theme: Theme,
  { token, alpha, surface }: { token: string; alpha: number; surface: string },
): number {
  const fg = parseColor(resolveVar(theme, token));
  const backdrop = parseColor(resolveVar(theme, surface)).rgb;
  const tint = over({ rgb: fg.rgb, alpha }, backdrop);
  return wcagContrast(fg.rgb, tint);
}

function destructiveTintFailures(theme: Theme, name: ThemeName): string[] {
  return Object.entries(DESTRUCTIVE_TINT_ALPHA[name]).flatMap(([state, alpha]) =>
    DESTRUCTIVE_SURFACES.map((surface) => ({
      label: `--destructive on its ${state} tint (${alpha}) over ${surface}`,
      ratio: selfTintContrast(theme, { token: "--destructive", alpha, surface }),
    }))
      .filter(({ ratio }) => ratio < TEXT_MIN)
      .map(({ label, ratio }) => `${label}: ${ratio.toFixed(2)} < ${TEXT_MIN}`),
  );
}

const text = (fg: string, bg: string): Pair => ({ fg, bg, min: TEXT_MIN });
const nonText = (fg: string, bg: string): Pair => ({
  fg,
  bg,
  min: NON_TEXT_MIN,
});

const STATUSES = ["success", "info", "warning", "danger", "violet"] as const;

const SHARED_PAIRS: Pair[] = [
  text("--foreground", "--background"),
  text("--card-foreground", "--card"),
  text("--popover-foreground", "--popover"),
  text("--secondary-foreground", "--secondary"),
  text("--accent-foreground", "--accent"),
  text("--muted-foreground", "--background"),
  text("--muted-foreground", "--muted"),
  text("--muted-foreground", "--card"),
  text("--primary-foreground", "--primary"),
  text("--sidebar-foreground", "--sidebar"),
  text("--sidebar-primary-foreground", "--sidebar-primary"),
  text("--sidebar-accent-foreground", "--sidebar-accent"),
  text("--destructive", "--background"),
  text("--destructive", "--card"),
  // Solid confirm buttons: bg-destructive text-destructive-foreground.
  text("--destructive-foreground", "--destructive"),
  // primary used as link/text colour (33 call sites), so it must read on the page.
  text("--primary", "--background"),
  text("--primary", "--card"),
  ...STATUSES.flatMap((s) => [
    text(`--${s}`, "--background"),
    text(`--${s}-foreground`, `--${s}-subtle`),
    text(`--${s}-foreground`, "--background"),
  ]),
  text("--compare-chip-foreground", "--compare-chip"),
  text("--compare-group-foreground", "--compare-group"),
  text("--compare-link", "--compare-group"),
  text("--compare-muted", "--background"),
  text("--chain-edge-neutral-label", "--chain-edge-label-bg"),
  nonText("--input", "--background"),
  nonText("--input", "--card"),
  nonText("--ring", "--background"),
  nonText("--sidebar-ring", "--sidebar"),
  nonText("--compare-focus", "--compare-group"),
  ...[1, 2, 3, 4, 5].flatMap((n) => [
    nonText(`--chart-${n}`, "--background"),
    nonText(`--chart-${n}`, "--card"),
  ]),
  nonText("--chain-minimap-idle", "--card"),
  nonText("--chain-minimap-running", "--card"),
  nonText("--chain-minimap-passed", "--card"),
  nonText("--chain-minimap-failed", "--card"),
  nonText("--chain-edge-default", "--background"),
  nonText("--chain-edge-success", "--background"),
  nonText("--chain-edge-fail", "--background"),
  nonText("--chain-edge-branch", "--background"),
  nonText("--timing-dns", "--background"),
  nonText("--timing-tcp", "--background"),
  nonText("--timing-tls", "--background"),
  nonText("--timing-ttfb", "--background"),
  nonText("--timing-download", "--background"),
];

const themes = buildThemes(css);

describe("globals.css token parsing", () => {
  it("reads both theme blocks, with dark overriding light", () => {
    expect(themes.light["--background"]).toBe("oklch(1 0 0)");
    expect(themes.dark["--background"]).toBe("oklch(0.141 0.005 285.823)");
  });

  it("falls back to the light value for tokens dark does not override", () => {
    expect(themes.dark["--radius"]).toBe(themes.light["--radius"]);
  });

  it("resolves var() references through to a colour", () => {
    expect(resolveVar(themes.dark, "--chain-canvas-bg")).toBe(
      themes.dark["--background"]
    );
  });

  it("throws on an undefined token and on a cyclic reference", () => {
    expect(() => resolveVar({}, "--nope")).toThrow("undefined token --nope");
    expect(() =>
      resolveVar({ "--a": "var(--b)", "--b": "var(--a)" }, "--a")
    ).toThrow("cyclic var");
  });

  it("throws when a block is missing", () => {
    expect(() => extractBlock("body { color: red; }", /^:root\s*\{/m)).toThrow(
      "selector not found"
    );
    expect(() => extractBlock(":root { --a: 1;", /^:root\s*\{/m)).toThrow(
      "unbalanced block"
    );
  });

  it("rejects colour syntax it cannot evaluate", () => {
    expect(() => parseColor("hsl(10 10% 10%)")).toThrow("unsupported colour");
  });
});

describe("contrast maths", () => {
  it("gives 21:1 for black on white and 1:1 for identical colours", () => {
    expect(
      tokenContrast(
        {
          "--f": "oklch(0 0 0)",
          "--b": "oklch(1 0 0)",
          "--background": "oklch(1 0 0)",
        },
        text("--f", "--b")
      )
    ).toBeCloseTo(21, 1);
    expect(
      tokenContrast(
        {
          "--f": "rgb(10 20 30)",
          "--b": "rgb(10 20 30)",
          "--background": "oklch(1 0 0)",
        },
        text("--f", "--b")
      )
    ).toBeCloseTo(1, 5);
  });

  it("matches the published ratio for #777777 on white (4.48:1)", () => {
    const theme = {
      "--f": "rgb(119 119 119)",
      "--b": "rgb(255 255 255)",
      "--background": "rgb(255 255 255)",
    };
    expect(tokenContrast(theme, text("--f", "--b"))).toBeCloseTo(4.48, 2);
  });

  it("composites translucent foregrounds over the background first", () => {
    // 50% white over black blends to gamma 0.5 grey (luminance 0.214): (0.214 + 0.05) / 0.05.
    const theme = {
      "--f": "oklch(1 0 0 / 50%)",
      "--b": "oklch(0 0 0)",
      "--background": "oklch(0 0 0)",
    };
    const ratio = tokenContrast(theme, text("--f", "--b"));
    expect(ratio).toBeCloseTo(5.28, 1);
  });

  it("reads an alpha given as a plain number", () => {
    expect(parseColor("oklch(0 0 0 / 0.45)").alpha).toBeCloseTo(0.45, 5);
  });
});

describe.each(["light", "dark"] as const)("%s theme contrast", (name) => {
  const theme = themes[name];

  it("meets WCAG AA for every listed text and non-text pair", () => {
    expect(findFailures(theme, SHARED_PAIRS)).toEqual([]);
  });

  it("keeps destructive text readable on its button/badge tint at rest and on hover", () => {
    expect(destructiveTintFailures(theme, name)).toEqual([]);
  });

  it("keeps near-black on-accent text readable on every bright accent fill", () => {
    const onAccent = parseColor(resolveVar(theme, "--on-accent")).rgb;
    const fills = [...ACCENT_COLORS, ...Object.values(METHOD_PALETTE)] as {
      r: number;
      g: number;
      b: number;
    }[];
    const ratios = fills.map(({ r, g, b }) =>
      wcagContrast(onAccent, [r / 255, g / 255, b / 255])
    );
    expect(Math.min(...ratios)).toBeGreaterThanOrEqual(TEXT_MIN);
  });
});

describe("branch edge label contrast", () => {
  const pair = text("--chain-edge-branch-label", "--chain-edge-label-bg");

  it("meets 4.5:1 in dark", () => {
    expect(findFailures(themes.dark, [pair])).toEqual([]);
  });

  it("meets 4.5:1 in light", () => {
    expect(findFailures(themes.light, [pair])).toEqual([]);
  });
});

describe("accent text ramps", () => {
  const light = parseColor(resolveVar(themes.light, "--background")).rgb;
  const dark = parseColor(resolveVar(themes.dark, "--background")).rgb;
  const channels = ({
    r,
    g,
    b,
  }: {
    r: number;
    g: number;
    b: number;
  }): Channels => [r / 255, g / 255, b / 255];

  it.each(ACCENT_COLORS.map((a) => [a.label, a] as const))(
    "%s accent: text variant reads on light, bright value reads on dark",
    (_label, accent) => {
      expect(wcagContrast(channels(accent.text), light)).toBeGreaterThanOrEqual(
        TEXT_MIN
      );
      expect(wcagContrast(channels(accent), dark)).toBeGreaterThanOrEqual(
        TEXT_MIN
      );
    }
  );

  it.each(Object.keys(METHOD_PALETTE) as (keyof typeof METHOD_PALETTE)[])(
    "%s method: text variant reads on light, bright value reads on dark",
    (method) => {
      expect(
        wcagContrast(channels(METHOD_TEXT_PALETTE[method]), light)
      ).toBeGreaterThanOrEqual(TEXT_MIN);
      expect(
        wcagContrast(channels(METHOD_PALETTE[method]), dark)
      ).toBeGreaterThanOrEqual(TEXT_MIN);
    }
  );

  it("mirrors the static --method-* CSS tokens to METHOD_PALETTE", () => {
    for (const [method, { r, g, b }] of Object.entries(METHOD_PALETTE)) {
      expect(themes.light[`--method-${method.toLowerCase()}`]).toBe(
        `rgb(${r} ${g} ${b})`
      );
    }
  });
});

describe("regression guard", () => {
  it("reports a deliberately weak foreground", () => {
    const weak: Theme = {
      ...themes.light,
      "--muted-foreground": "oklch(0.8 0.01 286)",
    };
    const failures = findFailures(weak, [
      text("--muted-foreground", "--background"),
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("--muted-foreground on --background");
  });

  it("reports the previous light destructive on its hover tint (3.86:1)", () => {
    const weak: Theme = {
      ...themes.light,
      "--destructive": "oklch(0.52 0.245 27.325)",
    };
    const failures = destructiveTintFailures(weak, "light");
    expect(failures.some((f) => f.includes("hover tint (0.2) over --background"))).toBe(true);
  });

  it("reports a weak primary-as-text in dark", () => {
    const weak: Theme = {
      ...themes.dark,
      "--primary": "oklch(0.432 0.095 166)",
    };
    expect(
      findFailures(weak, [text("--primary", "--background")])
    ).toHaveLength(1);
  });

  it("reports a non-text token below 3:1", () => {
    const weak: Theme = { ...themes.dark, "--input": "oklch(1 0 0 / 10%)" };
    expect(
      findFailures(weak, [nonText("--input", "--background")])
    ).toHaveLength(1);
  });

  it("returns no failures when every pair passes", () => {
    expect(findFailures(themes.light, [])).toEqual([]);
  });
});
