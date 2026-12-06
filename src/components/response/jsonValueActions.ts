import type { Extension, Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import {
  buildJsonPath,
  findEntryAtOffset,
  indexJsonValues,
  type JsonPathSegment,
  type JsonValueEntry,
} from "@/lib/jsonValueLookup";

/** A JSON value the user pointed at in the viewer. */
export type JsonValueTarget = {
  path: string;
  segments: JsonPathSegment[];
  /** The value's JSON source text, e.g. `"abc"` or `{"a":1}`; sliced on access. */
  readonly source: string;
};

export type JsonValueActionsOptions = {
  copyLabel: string;
  onCopyValue: (target: JsonValueTarget) => void;
  /** Called on right-click with the value under the pointer, or null. */
  onContextTarget: (target: JsonValueTarget | null) => void;
};

const SVG_NS = "http://www.w3.org/2000/svg";

function createCopyIcon(): SVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const rect = document.createElementNS(SVG_NS, "rect");
  for (const [name, value] of Object.entries({
    x: "8",
    y: "8",
    width: "14",
    height: "14",
    rx: "2",
  })) {
    rect.setAttribute(name, value);
  }
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute(
    "d",
    "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
  );
  svg.append(rect, path);
  return svg;
}

class CopyValueWidget extends WidgetType {
  constructor(
    private readonly target: JsonValueTarget,
    private readonly text: string,
    private readonly options: JsonValueActionsOptions,
  ) {
    super();
  }

  eq(other: CopyValueWidget): boolean {
    return other.text === this.text && other.target.path === this.target.path;
  }

  toDOM(): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-json-copy";
    button.tabIndex = -1;
    button.setAttribute("aria-label", this.options.copyLabel);
    button.title = this.options.copyLabel;
    button.dataset.testid = "json-value-copy";
    button.append(createCopyIcon());
    // Keep the click from moving the editor selection.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      this.options.onCopyValue(this.target);
    });
    return button;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const copyButtonTheme = EditorView.baseTheme({
  ".cm-json-copy": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "20px",
    height: "20px",
    marginLeft: "8px",
    verticalAlign: "middle",
    borderRadius: "4px",
    border: "none",
    background: "transparent",
    color: "var(--muted-foreground)",
    cursor: "pointer",
    opacity: "0",
    transition: "opacity 150ms ease, background-color 150ms ease",
  },
  ".cm-line:hover .cm-json-copy, .cm-json-copy:focus-visible": {
    opacity: "1",
  },
  ".cm-json-copy:hover": {
    backgroundColor: "var(--accent)",
    color: "var(--foreground)",
  },
  ".cm-json-copy:active": { transform: "scale(0.92)" },
  "@media (prefers-reduced-motion: reduce)": {
    ".cm-json-copy": { transition: "none" },
  },
});

function toTarget(text: string, entry: JsonValueEntry): JsonValueTarget {
  return {
    path: buildJsonPath(entry.segments),
    segments: entry.segments,
    get source() {
      return text.slice(entry.valueFrom, entry.to);
    },
  };
}

/** One entry per line: the first value that starts on it. */
function indexByLine(doc: Text, entries: JsonValueEntry[]) {
  const byLine = new Map<number, JsonValueEntry>();
  for (const entry of entries) {
    const line = doc.lineAt(entry.from).number;
    if (!byLine.has(line)) byLine.set(line, entry);
  }
  return byLine;
}

/**
 * Read-only JSON viewer behaviour for CodeMirror: a hover copy button after
 * each value and right-click targeting. Positions are resolved by indexing the
 * document text, so no syntax tree or per-value DOM is needed.
 */
export function jsonValueActions(options: JsonValueActionsOptions): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      text = "";
      entries: JsonValueEntry[] = [];
      byLine = new Map<number, JsonValueEntry>();
      decorations: DecorationSet = Decoration.none;

      constructor(view: EditorView) {
        this.reindex(view);
        this.decorations = this.build(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged) this.reindex(update.view);
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.build(update.view);
        }
      }

      reindex(view: EditorView) {
        this.text = view.state.doc.toString();
        this.entries = indexJsonValues(this.text);
        this.byLine = indexByLine(view.state.doc, this.entries);
      }

      build(view: EditorView): DecorationSet {
        const ranges = [];
        const { doc } = view.state;
        for (const { from, to } of view.visibleRanges) {
          const first = doc.lineAt(from).number;
          const last = doc.lineAt(to).number;
          for (let number = first; number <= last; number++) {
            const entry = this.byLine.get(number);
            if (!entry) continue;
            ranges.push(
              Decoration.widget({
                widget: new CopyValueWidget(
                  toTarget(this.text, entry),
                  this.text,
                  options,
                ),
                side: 1,
              }).range(doc.line(number).to),
            );
          }
        }
        return Decoration.set(ranges, true);
      }
    },
    {
      decorations: (instance) => instance.decorations,
      eventHandlers: {
        contextmenu(event: MouseEvent, view: EditorView) {
          const offset = view.posAtCoords({
            x: event.clientX,
            y: event.clientY,
          });
          const entry =
            offset === null
              ? null
              : findEntryAtOffset(this.text, this.entries, offset);
          options.onContextTarget(entry ? toTarget(this.text, entry) : null);
          return false;
        },
      },
    },
  );
  return [plugin, copyButtonTheme];
}
