"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { EnvOption } from "@/lib/envAutocomplete";
import { cn } from "@/lib/utils";

/** Gap between the input and the floating list, in px. */
const LIST_OFFSET_PX = 4;
/** Cap so a full-width URL bar doesn't stretch names and previews far apart. */
const LIST_MAX_MIN_WIDTH_PX = 320;

type AnchorBox = { top: number; left: number; minWidth: number };

type EnvSuggestionListProps = {
  id: string;
  anchorRef: React.RefObject<HTMLElement | null>;
  options: EnvOption[];
  activeIndex: number;
  onHover: (index: number) => void;
  onPick: (key: string) => void;
};

export function envOptionId(listId: string, index: number): string {
  return `${listId}-option-${index}`;
}

function measure(anchor: HTMLElement): AnchorBox {
  const rect = anchor.getBoundingClientRect();
  return {
    top: rect.bottom + LIST_OFFSET_PX,
    left: rect.left,
    minWidth: Math.min(rect.width, LIST_MAX_MIN_WIDTH_PX),
  };
}

/**
 * Tracks the anchor's viewport box. The list is portalled to `body` with fixed
 * positioning so `overflow: hidden/auto` ancestors (URL bar, params table)
 * can't clip it; capture-phase scroll keeps it glued to the input.
 */
function useAnchorBox(
  anchorRef: React.RefObject<HTMLElement | null>,
): AnchorBox | null {
  const [box, setBox] = useState<AnchorBox | null>(null);
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const update = () => setBox(measure(anchor));
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [anchorRef]);
  return box;
}

export function EnvSuggestionList({
  id,
  anchorRef,
  options,
  activeIndex,
  onHover,
  onPick,
}: EnvSuggestionListProps) {
  const box = useAnchorBox(anchorRef);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const active = listRef.current?.children[activeIndex];
    active?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  if (!box) return null;

  return createPortal(
    <div
      ref={listRef}
      id={id}
      role="listbox"
      data-testid="env-suggestions"
      // Pressing the list's scrollbar must not blur the input (which closes the list).
      onMouseDown={(e) => e.preventDefault()}
      style={{ top: box.top, left: box.left, minWidth: box.minWidth }}
      className="fixed z-50 max-h-56 max-w-sm overflow-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none focus-visible:ring-2 focus-visible:ring-ring duration-150 ease-out animate-in fade-in-0 slide-in-from-top-1 motion-reduce:animate-none"
    >
      {options.map((option, i) => (
        <div
          key={option.key}
          id={envOptionId(id, i)}
          role="option"
          aria-selected={i === activeIndex}
          onMouseMove={() => onHover(i)}
          onMouseDown={(e) => {
            // Keep focus (and the caret) in the input while picking.
            e.preventDefault();
            onPick(option.key);
          }}
          className={cn(
            "flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-xs transition-colors duration-150 active:bg-accent/80",
            i === activeIndex
              ? "bg-accent text-accent-foreground"
              : "text-popover-foreground",
          )}
        >
          <span className="shrink-0 font-mono">
            <span className="text-theme-accent-text opacity-70">{"{{"}</span>
            {option.key}
          </span>
          {option.preview ? (
            <span
              className={cn(
                "ml-auto max-w-[12rem] truncate font-mono text-[11px] text-muted-foreground",
                option.isSecret && "tracking-widest",
              )}
            >
              {option.preview}
            </span>
          ) : null}
        </div>
      ))}
    </div>,
    document.body,
  );
}
