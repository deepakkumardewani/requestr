"use client";

import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete";
import {
  acceptCompletion,
  autocompletion,
  pickedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import { StreamLanguage } from "@codemirror/language";
import { type Diagnostic, linter } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  placeholder as cmPlaceholder,
  EditorView,
  keymap,
} from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useTheme } from "next-themes";
import type { MutableRefObject } from "react";
import { useEffect, useRef } from "react";
import {
  type EnvOption,
  filterEnvOptions,
  findEnvTrigger,
  replaceableTailLength,
} from "@/lib/envAutocomplete";
import {
  buildStructurePathCompletionOptions,
  getStructureCompletionRange,
  type StructureCompletionState,
  shouldSuppressStructureCompletion,
} from "@/lib/structureCompletion";

export type CodeEditorLanguage =
  | "json"
  | "javascript"
  | "text"
  | "python"
  | "go"
  | "java"
  | "php"
  | "ruby"
  | "csharp";

type CodeEditorProps = {
  value: string;
  language?: CodeEditorLanguage;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  className?: string;
  /** `{{VAR}}` completion options; see `useEnvVariableOptions`. */
  envVariables?: EnvOption[];
  placeholder?: string;
  /**
   * Parent-owned ref; update `.current` without passing new props to refresh completions.
   * Gated by `ENABLE_STRUCTURE_COMPLETION` in this file (off until autocomplete ships).
   */
  structureCompletionRef?: MutableRefObject<StructureCompletionState | null>;
  /**
   * When the editor language is `json` and this is `true`, pasting valid JSON replaces the
   * selection (or insert point) with pretty-printed JSON.
   */
  jsonAutoFormatOnPaste?: boolean;
  /** Inline warnings with an optional quick fix. Read once when the editor is created. */
  lintHints?: (doc: string) => EditorLintHint[];
  /** Wraps long lines instead of scrolling horizontally. Can change while mounted. */
  lineWrapping?: boolean;
  /** Extra CodeMirror extensions. Read once when the editor is created, so keep them stable. */
  extensions?: Extension;
};

export type EditorLintHint = {
  from: number;
  to: number;
  message: string;
  fix?: { label: string; insert: string };
};

function toDiagnostic(hint: EditorLintHint): Diagnostic {
  const { fix } = hint;
  return {
    from: hint.from,
    to: hint.to,
    severity: "warning",
    message: hint.message,
    actions: fix
      ? [
          {
            name: fix.label,
            apply: (view, from, to) =>
              view.dispatch({ changes: { from, to, insert: fix.insert } }),
          },
        ]
      : undefined,
  };
}

export type {
  StructureCompletionMode,
  StructureCompletionState,
} from "@/lib/structureCompletion";

/**
 * JSON/Transform structure autocomplete (ref + `structureCompletionSource`) is implemented
 * but turned off until we ship it. Set to `true` to enable without further code changes.
 */
const ENABLE_STRUCTURE_COMPLETION = false;

/** Longest text after the caret that can be a name tail plus `}}`. */
const ENV_TAIL_LOOKAHEAD = 256;

/** Accepts `name}}`, swallowing any auto-closed `}}` / name tail after the caret. */
function applyEnvOption(
  view: EditorView,
  completion: Completion,
  from: number,
  to: number,
): void {
  const after = view.state.doc.sliceString(to, to + ENV_TAIL_LOOKAHEAD);
  const insert = `${completion.label}}}`;
  view.dispatch({
    changes: { from, to: to + replaceableTailLength(after), insert },
    selection: { anchor: from + insert.length },
    annotations: pickedCompletion.of(completion),
  });
}

/** `{{VAR}}` completions from the shared env autocomplete core. */
function envCompletionResult(
  context: CompletionContext,
  options: EnvOption[],
): CompletionResult | null {
  if (options.length === 0) return null;
  const line = context.state.doc.lineAt(context.pos);
  const trigger = findEnvTrigger(line.text, context.pos - line.from);
  if (!trigger) return null;
  const matches = filterEnvOptions(options, trigger.prefix);
  if (matches.length === 0) return null;
  return {
    from: line.from + trigger.from,
    options: matches.map((option) => ({
      label: option.key,
      detail: option.preview,
      apply: applyEnvOption,
    })),
    validFor: /^[\w.]*$/,
  };
}

/** Completion popup styled like the app's popovers (matches `EnvSuggestionList`). */
const completionTooltipTheme = EditorView.theme({
  ".cm-tooltip.cm-tooltip-autocomplete": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "none",
    borderRadius: "var(--radius-lg, 8px)",
    boxShadow:
      "0 0 0 1px color-mix(in oklch, var(--foreground) 10%, transparent), 0 4px 12px rgb(0 0 0 / 0.12)",
    padding: "4px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-geist-mono, monospace)",
    fontSize: "12px",
    maxHeight: "14rem",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    borderRadius: "6px",
    padding: "4px 8px",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  ".cm-completionDetail": {
    marginLeft: "12px",
    fontStyle: "normal",
    color: "var(--muted-foreground)",
  },
  ".cm-completionIcon": { display: "none" },
});

/** Light theme aligned with app `card` / `foreground` tokens */
const lightEditorTheme = EditorView.theme({
  "&": {
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
  },
  ".cm-scroller": { backgroundColor: "var(--card)" },
  ".cm-gutters": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    border: "none",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLineGutter": { backgroundColor: "var(--accent)" },
  ".cm-activeLine": { backgroundColor: "var(--accent)" },
  "&.cm-focused .cm-cursor": {
    borderLeftColor: "var(--foreground)",
  },
  "&.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in oklch, var(--primary) 28%, transparent)",
  },
  ".cm-content": { caretColor: "var(--foreground)" },
});

function themeExtension(isDark: boolean): Extension {
  return isDark ? oneDark : lightEditorTheme;
}

async function loadLanguageExtension(
  lang: CodeEditorLanguage,
): Promise<Extension | readonly Extension[]> {
  switch (lang) {
    case "json": {
      const { json } = await import("@codemirror/lang-json");
      return json();
    }
    case "javascript": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript();
    }
    case "python": {
      const { python } = await import("@codemirror/lang-python");
      return python();
    }
    case "java": {
      const { java } = await import("@codemirror/lang-java");
      return java();
    }
    case "php": {
      const { php } = await import("@codemirror/lang-php");
      return php({ plain: true });
    }
    case "go": {
      const { go } = await import("@codemirror/legacy-modes/mode/go");
      return StreamLanguage.define(go);
    }
    case "ruby": {
      const { ruby } = await import("@codemirror/legacy-modes/mode/ruby");
      return StreamLanguage.define(ruby);
    }
    case "csharp": {
      const { csharp } = await import("@codemirror/legacy-modes/mode/clike");
      return StreamLanguage.define(csharp);
    }
    default:
      return [];
  }
}

export default function CodeEditor({
  value,
  language = "text",
  onChange,
  readOnly = false,
  className,
  envVariables,
  placeholder,
  structureCompletionRef: structureCompletionRefProp,
  jsonAutoFormatOnPaste = false,
  lintHints,
  lineWrapping = false,
  extensions: extraExtensions,
}: CodeEditorProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartmentRef = useRef<Compartment | null>(null);
  if (!themeCompartmentRef.current) {
    themeCompartmentRef.current = new Compartment();
  }

  const placeholderCompartmentRef = useRef<Compartment | null>(null);
  if (!placeholderCompartmentRef.current) {
    placeholderCompartmentRef.current = new Compartment();
  }

  const wrapCompartmentRef = useRef<Compartment | null>(null);
  if (!wrapCompartmentRef.current) {
    wrapCompartmentRef.current = new Compartment();
  }
  const lineWrappingRef = useRef(lineWrapping);
  lineWrappingRef.current = lineWrapping;

  const extraExtensionsRef = useRef(extraExtensions);
  extraExtensionsRef.current = extraExtensions;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const envVariablesRef = useRef(envVariables ?? []);
  envVariablesRef.current = envVariables ?? [];

  const languageRef = useRef(language);
  languageRef.current = language;

  const structureCompletionFallbackRef =
    useRef<StructureCompletionState | null>(null);
  const structureCompletionRef =
    structureCompletionRefProp ?? structureCompletionFallbackRef;

  const jsonAutoFormatOnPasteRef = useRef(jsonAutoFormatOnPaste);
  jsonAutoFormatOnPasteRef.current = jsonAutoFormatOnPaste;

  const lintHintsRef = useRef(lintHints);
  lintHintsRef.current = lintHints;

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    let cancelled = false;
    const themeCompartment = themeCompartmentRef.current;
    const placeholderCompartment = placeholderCompartmentRef.current;
    const wrapCompartment = wrapCompartmentRef.current;

    function envCompletionSource(
      context: CompletionContext,
    ): CompletionResult | null {
      return envCompletionResult(context, envVariablesRef.current);
    }

    function structureCompletionSource(
      context: CompletionContext,
    ): CompletionResult | null {
      if (!ENABLE_STRUCTURE_COMPLETION) return null;

      const completion = structureCompletionRef.current;
      if (!completion || completion.paths.length === 0) return null;

      const line = context.state.doc.lineAt(context.pos);
      const linePrefix = context.state.doc.sliceString(line.from, context.pos);
      if (shouldSuppressStructureCompletion(linePrefix)) return null;

      const range = getStructureCompletionRange(completion.mode, linePrefix);
      if (!range) return null;

      const options = buildStructurePathCompletionOptions(
        completion.paths,
        range.typedPrefix,
      );
      if (options.length === 0) return null;

      return {
        from: line.from + range.fromOffset,
        to: context.pos,
        options,
        validFor: /^[\w.[\]*]*$/,
      };
    }

    (async () => {
      const languageExtension = await loadLanguageExtension(language);
      if (
        cancelled ||
        !containerRef.current ||
        !themeCompartment ||
        !placeholderCompartment ||
        !wrapCompartment
      ) {
        return;
      }

      const initialDark =
        typeof document !== "undefined" &&
        document.documentElement.classList.contains("dark");

      const extensions: Extension[] = [
        basicSetup,
        EditorView.domEventHandlers({
          paste(event, view) {
            if (!jsonAutoFormatOnPasteRef.current) return false;
            if (languageRef.current !== "json") return false;
            const text = event.clipboardData?.getData("text/plain");
            if (text == null) return false;
            const t = text.trim();
            if (!t) return false;
            let parsed: unknown;
            try {
              parsed = JSON.parse(t);
            } catch {
              return false;
            }
            event.preventDefault();
            const formatted = JSON.stringify(parsed, null, 2);
            const { from, to } = view.state.selection.main;
            view.dispatch({
              changes: { from, to, insert: formatted },
            });
            return true;
          },
        }),
        themeCompartment.of(themeExtension(initialDark)),
        ...(Array.isArray(languageExtension)
          ? [...languageExtension]
          : [languageExtension]),
        Prec.highest(
          autocompletion({
            override: [envCompletionSource, structureCompletionSource],
            activateOnTyping: true,
          }),
        ),
        // Tab accepts like Enter; falls through to indentation when nothing is open.
        Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }])),
        completionTooltipTheme,
        lintHintsRef.current
          ? linter((lintView) =>
              (lintHintsRef.current?.(lintView.state.doc.toString()) ?? []).map(
                toDiagnostic,
              ),
            )
          : [],
        EditorView.theme({
          "&": { height: "100%", fontSize: "14px" },
          ".cm-scroller": {
            overflow: "auto",
            fontFamily: "var(--font-geist-mono, monospace)",
          },
        }),
        EditorState.readOnly.of(readOnly),
        wrapCompartment.of(
          lineWrappingRef.current ? EditorView.lineWrapping : [],
        ),
        extraExtensionsRef.current ?? [],
        placeholderCompartment.of(
          placeholder ? cmPlaceholder(placeholder) : [],
        ),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current?.(update.state.doc.toString());
            const cursor = update.state.selection.main.from;
            const before = update.state.doc.sliceString(
              Math.max(0, cursor - 2),
              cursor,
            );
            if (before === "{{") {
              startCompletion(update.view);
            }
          }
        }),
      ];

      const state = EditorState.create({
        doc: value,
        extensions,
      });

      const view = new EditorView({ state, parent: containerRef.current });
      viewRef.current = view;
    })();

    return () => {
      cancelled = true;
      viewRef.current?.destroy();
      viewRef.current = null;
    };
    // value synced separately — including it here would recreate the editor every keystroke
  }, [language, readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    const comp = themeCompartmentRef.current;
    if (!view || !comp) return;
    view.dispatch({
      effects: comp.reconfigure(themeExtension(isDark)),
    });
  }, [isDark]);

  useEffect(() => {
    const view = viewRef.current;
    const comp = wrapCompartmentRef.current;
    if (!view || !comp) return;
    view.dispatch({
      effects: comp.reconfigure(lineWrapping ? EditorView.lineWrapping : []),
    });
  }, [lineWrapping]);

  useEffect(() => {
    const view = viewRef.current;
    const ph = placeholderCompartmentRef.current;
    if (!view || !ph) return;
    view.dispatch({
      effects: ph.reconfigure(placeholder ? cmPlaceholder(placeholder) : []),
    });
  }, [placeholder]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      ref={containerRef}
      data-testid="code-editor"
      className={`h-full w-full overflow-hidden ${className ?? ""}`}
    />
  );
}
