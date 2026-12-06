"use client";

import { useTranslations } from "next-intl";
import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  EnvSuggestionList,
  envOptionId,
} from "@/components/common/EnvSuggestionList";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useEnvVariableOptions } from "@/hooks/useEnvVariableOptions";
import { buildActiveEnvVars } from "@/lib/activeEnvVars";
import {
  applyEnvCompletion,
  type EnvTrigger,
  filterEnvOptions,
  findEnvTrigger,
} from "@/lib/envAutocomplete";
import {
  type EnvSegment,
  type EnvSegmentKind,
  tokenizeEnvText,
} from "@/lib/envHighlight";
import { cn } from "@/lib/utils";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";

type EnvAutocompleteInputProps = React.ComponentProps<typeof Input>;

function caretOf(input: HTMLInputElement): number {
  return input.selectionStart ?? input.value.length;
}

const TOKEN_CLASS: Record<Exclude<EnvSegmentKind, "plain">, string> = {
  valid: "text-emerald-700 dark:text-emerald-400",
  // Dotted/wavy underlines give amber and red a non-colour cue.
  empty:
    "text-warning underline decoration-dotted decoration-1 underline-offset-4",
  missing:
    "text-destructive underline decoration-wavy decoration-1 underline-offset-4",
};

/** The computed box and font of the input, copied so the overlay's glyphs land exactly on the input's. */
const MIRRORED_PROPERTIES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "letterSpacing",
  "lineHeight",
] as const;

function mirrorInputStyle(input: HTMLInputElement, overlay: HTMLElement) {
  const computed = getComputedStyle(input);
  for (const property of MIRRORED_PROPERTIES) {
    overlay.style[property] = computed[property];
  }
  // The input's border is transparent-to-us padding: text starts inside both.
  overlay.style.paddingLeft = `${parseFloat(computed.paddingLeft) + parseFloat(computed.borderLeftWidth)}px`;
  overlay.style.paddingRight = `${parseFloat(computed.paddingRight) + parseFloat(computed.borderRightWidth)}px`;
}

type TokenProps = {
  segment: EnvSegment;
  index: number;
  hovered: number | null;
};

function EnvToken({ segment, index, hovered }: TokenProps) {
  const t = useTranslations("common.envVar");
  if (segment.kind === "plain") return <span>{segment.text}</span>;
  const className = cn(
    "transition-colors duration-200 motion-reduce:transition-none",
    TOKEN_CLASS[segment.kind],
  );
  if (segment.kind === "valid") {
    return (
      <span data-env-token={index} data-kind="valid" className={className}>
        {segment.text}
      </span>
    );
  }
  const name = segment.text.slice(2, -2).trim();
  return (
    <Tooltip open={hovered === index}>
      <TooltipTrigger
        render={
          <span
            data-env-token={index}
            data-kind={segment.kind}
            className={className}
          />
        }
      >
        {segment.text}
      </TooltipTrigger>
      <TooltipContent>{t(segment.kind, { name })}</TooltipContent>
    </Tooltip>
  );
}

/**
 * `<Input>` with `{{VAR}}` completion at the caret: ↑/↓ move, Enter/Tab accept,
 * Esc closes, mouse picks. Shares its core with the CodeMirror editors via
 * `@/lib/envAutocomplete`.
 */
export const EnvAutocompleteInput = forwardRef<
  HTMLInputElement,
  EnvAutocompleteInputProps
>(function EnvAutocompleteInput(
  {
    value,
    onChange,
    className,
    onKeyDown,
    onBlur,
    onSelect,
    onMouseMove,
    onMouseLeave,
    onScroll,
    disabled,
    ...props
  },
  forwardedRef,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(forwardedRef, () => inputRef.current as HTMLInputElement);

  const listId = useId();
  const envOptions = useEnvVariableOptions();
  const [trigger, setTrigger] = useState<EnvTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const overlayRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [hoveredToken, setHoveredToken] = useState<number | null>(null);

  const environments = useEnvironmentsStore((s) => s.environments);
  const activeEnvId = useEnvironmentsStore((s) => s.activeEnvId);
  const text = value === undefined || value === null ? "" : String(value);
  const segments = useMemo(
    () => tokenizeEnvText(text, buildActiveEnvVars(environments, activeEnvId)),
    [text, environments, activeEnvId],
  );
  const highlighted = segments.some((segment) => segment.kind !== "plain");

  // The tooltip is anchored to a token that moves under typing/scroll, so drop it on any of those.
  function dismissTooltip() {
    setHoveredToken(null);
  }

  function syncOverlayScroll() {
    const input = inputRef.current;
    if (!input || !trackRef.current) return;
    trackRef.current.style.transform = `translateX(${-input.scrollLeft}px)`;
  }

  // Runs after every render: the field's font, padding or scroll may have changed.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!highlighted || !input || !overlayRef.current) return;
    mirrorInputStyle(input, overlayRef.current);
    syncOverlayScroll();
  });

  // Breakpoints change the input's font size without re-rendering it.
  useEffect(() => {
    const input = inputRef.current;
    if (!highlighted || !input) return;
    const remirror = () => {
      if (overlayRef.current) mirrorInputStyle(input, overlayRef.current);
    };
    window.addEventListener("resize", remirror);
    return () => window.removeEventListener("resize", remirror);
  }, [highlighted]);

  // The caret moving past the visible edge scrolls the input after the event, so sync a frame later.
  useEffect(() => {
    if (!highlighted) return;
    const frame = requestAnimationFrame(syncOverlayScroll);
    return () => cancelAnimationFrame(frame);
  }, [highlighted, text]);

  // The overlay ignores pointer events, so find the token under the pointer by its box.
  function handlePointerMove(e: React.MouseEvent<HTMLInputElement>) {
    if (!highlighted || !trackRef.current || isOpen)
      return setHoveredToken(null);
    const tokens =
      trackRef.current.querySelectorAll<HTMLElement>("[data-env-token]");
    const hit = Array.from(tokens).find((token) => {
      const box = token.getBoundingClientRect();
      return (
        e.clientX >= box.left &&
        e.clientX <= box.right &&
        e.clientY >= box.top &&
        e.clientY <= box.bottom
      );
    });
    setHoveredToken(hit ? Number(hit.dataset.envToken) : null);
  }

  const suggestions = trigger
    ? filterEnvOptions(envOptions, trigger.prefix)
    : [];
  const isOpen = suggestions.length > 0;

  function syncTrigger(input: HTMLInputElement) {
    const next = findEnvTrigger(input.value, caretOf(input));
    if (next?.prefix !== trigger?.prefix) setActiveIndex(0);
    setTrigger(next);
  }

  function close() {
    setTrigger(null);
  }

  function applySelection(name: string) {
    const input = inputRef.current;
    if (!input || !trigger) return;
    const next = applyEnvCompletion(input.value, trigger, name);
    onChange?.({
      target: { value: next.value },
      currentTarget: { value: next.value },
    } as React.ChangeEvent<HTMLInputElement>);
    close();
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(next.caret, next.caret);
    });
  }

  function handleListKey(e: React.KeyboardEvent<HTMLInputElement>): boolean {
    const count = suggestions.length;
    switch (e.key) {
      case "ArrowDown":
        setActiveIndex((i) => (i + 1) % count);
        break;
      case "ArrowUp":
        setActiveIndex((i) => (i - 1 + count) % count);
        break;
      case "Enter":
      case "Tab":
        applySelection(suggestions[activeIndex]?.key ?? suggestions[0].key);
        break;
      case "Escape":
        // Close only the list, not the panel/dialog hosting the input.
        e.stopPropagation();
        close();
        break;
      default:
        return false;
    }
    e.preventDefault();
    return true;
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    dismissTooltip();
    if (isOpen && handleListKey(e)) return;
    onKeyDown?.(e);
  }

  return (
    <div className="relative flex-1">
      <Input
        ref={inputRef}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={
          isOpen ? envOptionId(listId, activeIndex) : undefined
        }
        onChange={(e) => {
          // Sync before notifying the parent — avoids a batching race.
          syncTrigger(e.target);
          dismissTooltip();
          onChange?.(e);
        }}
        onSelect={(e) => {
          syncTrigger(e.currentTarget);
          requestAnimationFrame(syncOverlayScroll);
          onSelect?.(e);
        }}
        onScroll={(e) => {
          dismissTooltip();
          syncOverlayScroll();
          onScroll?.(e);
        }}
        onMouseMove={(e) => {
          handlePointerMove(e);
          onMouseMove?.(e);
        }}
        onMouseLeave={(e) => {
          setHoveredToken(null);
          onMouseLeave?.(e);
        }}
        disabled={disabled}
        onKeyDown={handleKeyDown}
        onBlur={(e) => {
          close();
          onBlur?.(e);
        }}
        className={cn(
          "h-8 w-full font-mono text-xs focus-visible:border-ring disabled:cursor-not-allowed",
          className,
          highlighted && "text-transparent caret-foreground",
        )}
        {...props}
      />
      {highlighted ? (
        <div
          ref={overlayRef}
          aria-hidden
          data-testid="env-highlight-overlay"
          className={cn(
            "pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre text-foreground",
            disabled && "opacity-50",
          )}
        >
          <div ref={trackRef} className="whitespace-pre will-change-transform">
            {segments.map((segment, index) => (
              <EnvToken
                // Segments are positional and rebuilt from text, so the index is their identity.
                // biome-ignore lint/suspicious/noArrayIndexKey: positional segments
                key={index}
                segment={segment}
                index={index}
                hovered={isOpen ? null : hoveredToken}
              />
            ))}
          </div>
        </div>
      ) : null}
      {isOpen ? (
        <EnvSuggestionList
          id={listId}
          anchorRef={inputRef}
          options={suggestions}
          activeIndex={activeIndex}
          onHover={setActiveIndex}
          onPick={applySelection}
        />
      ) : null}
    </div>
  );
});
