"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { formatLogLine, type LogLevel } from "@/lib/consoleFormat";
import { cn } from "@/lib/utils";

type ConsoleViewerProps = {
  logs: string[];
};

const COLLAPSE_AFTER_LINES = 20;

const LEVEL_CLASS: Record<LogLevel, string> = {
  error: "text-destructive",
  warn: "text-amber-700 dark:text-yellow-500",
  log: "text-foreground",
};

const TOKEN_CLASS = {
  key: "text-sky-700 dark:text-sky-400",
  string: "text-emerald-700 dark:text-emerald-400",
  number: "text-amber-700 dark:text-amber-400",
  literal: "text-violet-700 dark:text-violet-400",
  punct: "text-muted-foreground",
} as const;

const JSON_TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],])/g;

function highlightJson(json: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const m of json.matchAll(JSON_TOKEN)) {
    const at = m.index ?? 0;
    if (at > cursor) nodes.push(json.slice(cursor, at));
    const [text, str, colon, num, lit] = m;
    const cls = str
      ? colon
        ? TOKEN_CLASS.key
        : TOKEN_CLASS.string
      : num
        ? TOKEN_CLASS.number
        : lit
          ? TOKEN_CLASS.literal
          : TOKEN_CLASS.punct;
    nodes.push(
      <span key={at} className={cls}>
        {text}
      </span>,
    );
    cursor = at + text.length;
  }
  if (cursor < json.length) nodes.push(json.slice(cursor));
  return nodes;
}

function JsonBlock({ json }: { json: string }) {
  const t = useTranslations("response");
  const lineCount = json.split("\n").length;
  const collapsible = lineCount > COLLAPSE_AFTER_LINES;
  const [expanded, setExpanded] = useState(!collapsible);

  return (
    <div className="mt-1">
      <pre
        data-testid="console-json"
        className={cn(
          "whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-mono text-xs leading-relaxed",
          !expanded &&
            "max-h-[calc(12*1.625em+1rem)] overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]",
        )}
      >
        {highlightJson(json)}
      </pre>
      {collapsible && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          data-testid="console-json-toggle"
          className="mt-1 flex items-center gap-1 rounded-sm text-[11px] text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none"
        >
          <ChevronRight
            className={cn(
              "h-3 w-3 transition-transform duration-150 motion-reduce:transition-none",
              expanded && "rotate-90",
            )}
          />
          {expanded
            ? t("console.collapse")
            : t("console.expand", { count: lineCount })}
        </button>
      )}
    </div>
  );
}

export function ConsoleViewer({ logs }: ConsoleViewerProps) {
  const t = useTranslations("response");

  if (logs.length === 0) {
    return (
      <div
        data-testid="response-console-viewer"
        className="flex h-full items-center justify-center text-xs text-muted-foreground"
      >
        {t("console.empty")}
      </div>
    );
  }

  return (
    <div
      data-testid="response-console-viewer"
      className="h-full overflow-auto px-3 font-mono text-xs"
    >
      {logs.map((line, i) => {
        const { prefix, level, json } = formatLogLine(line);
        return (
          <div
            key={`${i}:${line}`}
            className="border-b border-border/50 py-1.5 last:border-b-0"
          >
            {(prefix || !json) && (
              <div
                className={cn(
                  "whitespace-pre-wrap break-words",
                  LEVEL_CLASS[level],
                )}
              >
                {prefix}
              </div>
            )}
            {json && <JsonBlock json={json} />}
          </div>
        );
      })}
    </div>
  );
}
