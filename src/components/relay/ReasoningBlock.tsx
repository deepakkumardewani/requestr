"use client";

import { ChevronRightIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { RELAY_COARSE_TOUCH_CLASS } from "@/lib/relay/constants";
import { formatDuration } from "@/lib/relay/duration";
import { RelayMarkdown } from "./RelayMarkdown";

const PULSE_DOT_CLASS =
  "size-1.5 shrink-0 rounded-full bg-muted-foreground motion-safe:animate-pulse";

/** Matches the 150ms fade-out so the body unmounts only once it is invisible. */
const EXIT_MS = 150;
const MS_PER_SECOND = 1000;
const FADE_CLASS =
  "duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0";

type ReasoningBlockProps = {
  text: string;
  /** True while the model is still producing this reasoning. */
  streaming: boolean;
  /** Whole seconds the thought took, once it has ended and been timed. */
  seconds?: number;
};

/**
 * The model's reasoning. Open and muted while it streams; folds to a
 * "Thought for Ns" button when the answer starts. Clicking or pressing Enter
 * reopens it, and a manual choice then wins over the automatic one.
 */
export function ReasoningBlock({
  text,
  streaming,
  seconds,
}: ReasoningBlockProps) {
  const t = useTranslations("relay");
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [measured, setMeasured] = useState<number | undefined>();
  const [exited, setExited] = useState(!streaming);
  const startedAt = useRef<number | null>(streaming ? Date.now() : null);
  const reduced = useReducedMotion();
  const bodyId = useId();
  const open = chosen ?? streaming;

  // Time the thought on the client so the folded line reads "Thought for Ns"
  // the moment it folds, before the server step timing exists.
  useEffect(() => {
    if (streaming) {
      startedAt.current ??= Date.now();
      return;
    }
    if (startedAt.current === null) return;
    const elapsed = (Date.now() - startedAt.current) / MS_PER_SECOND;
    startedAt.current = null;
    setMeasured(Math.round(elapsed));
  }, [streaming]);

  // Keep the body mounted through the fade-out so aria-controls always resolves.
  useEffect(() => {
    if (open) {
      setExited(false);
      return;
    }
    const timer = setTimeout(() => setExited(true), reduced ? 0 : EXIT_MS);
    return () => clearTimeout(timer);
  }, [open, reduced]);

  const known = seconds ?? measured;
  const label = streaming
    ? t("turn.thinking")
    : known === undefined
      ? t("turn.thoughtShort")
      : known < 1
        ? t("turn.thoughtBrief")
        : t("turn.thought", { duration: formatDuration(known) });

  return (
    <div data-testid="relay-reasoning" data-streaming={streaming}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setChosen(!open)}
        className={`flex items-center gap-1 rounded-sm text-xs text-muted-foreground transition-[color,opacity] duration-200 hover:text-foreground active:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${RELAY_COARSE_TOUCH_CLASS}`}
      >
        <ChevronRightIcon
          aria-hidden
          className={`size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
        />
        <span data-testid="relay-reasoning-label">{label}</span>
        {streaming ? (
          <span
            aria-hidden
            data-testid="relay-reasoning-live"
            className={PULSE_DOT_CLASS}
          />
        ) : null}
      </button>
      <div
        id={bodyId}
        data-testid="relay-reasoning-body"
        data-state={open ? "open" : "closed"}
        hidden={!open && exited}
        className={`mt-1 min-w-0 border-l pl-3 text-xs text-muted-foreground [&_*]:text-xs [&_*]:text-muted-foreground ${reduced ? "" : FADE_CLASS}`}
      >
        {open || !exited ? <RelayMarkdown text={text} /> : null}
      </div>
    </div>
  );
}
